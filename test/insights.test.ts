import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { analyze } from '../src/core.ts';
import { jsonl, usage, workspace } from './helpers.ts';

const time = (second: number) => new Date(Date.UTC(2026, 0, 1) + second * 1000).toISOString();
type Step = { name?: string; input?: object; error?: string; noResult?: boolean; id?: string; session?: string; agent?: string; time?: string | null };
const read = (path = 'f', extra: object = {}): Step => ({ name: 'Read', input: { file_path: path, ...extra } });
const edit = (path = 'f'): Step => ({ name: 'Edit', input: { file_path: path } });
const bash = (command: string, error?: string): Step => ({ name: 'Bash', input: { command }, ...(error ? { error } : {}) });

function rows(steps: Step[], prefix = 'x'): string[] {
  return steps.flatMap((step, i) => {
    const id = step.id ?? `${prefix}-tool-${i}`;
    const base = { sessionId: step.session ?? 's', agentId: step.agent, timestamp: step.time === null ? undefined : (step.time ?? time(i)) };
    const call = { type: 'tool_use', id, name: step.name, input: step.input };
    const result = { type: 'tool_result', tool_use_id: id, content: step.error ?? 'ok', ...(step.error ? { is_error: true } : {}) };
    return [
      JSON.stringify({ ...base, type: 'assistant', requestId: `${prefix}-r${i}`, message: { id: `${prefix}-m${i}`, model: 'claude-test', usage: usage(1, 1), content: [call] } }),
      ...(step.noResult ? [] : [JSON.stringify({ ...base, type: 'user', message: { content: [result] } })]),
    ];
  });
}
async function insights(t: TestContext, ...files: string[][]) {
  const w = workspace(t);
  const x = await analyze(files.map((lines, i) => w.write(`${i}.jsonl`, jsonl(...lines))), { insights: true });
  assert.ok(x.insights);
  return x.insights;
}

test('identical successful reads are a signal, other ranges are not', async t => {
  const x = await insights(t, rows([read(), read('f', { offset: 9 }), { name: 'Grep', input: {} }, read()]));
  assert.deepEqual(x.repeatedReads, {
    signals: 1,
    confidence: { moderate: 1, low: 0 },
    reasons: { noKnownChange: 1, possibleExternalChange: 0, missingResult: 0, uncertainOrder: 0 },
  });
});

test('edits reset, also with another path spelling; edits elsewhere do not', async t => {
  assert.equal((await insights(t, rows([read('C:\\a\\F.ts'), edit('c:/a/f.ts'), read('C:\\a\\F.ts')]))).repeatedReads.signals, 0);
  assert.equal((await insights(t, rows([read('a'), edit('b'), read('a')]))).repeatedReads.confidence.moderate, 1);
});

test('external tools lower confidence, a new read restores it', async t => {
  const x = await insights(t, rows([read(), bash('build'), read(), read()]));
  assert.equal(x.repeatedReads.reasons.possibleExternalChange, 1);
  assert.equal(x.repeatedReads.reasons.noKnownChange, 1);
});

test('failed reads are no baseline and missing results are uncertain', async t => {
  const failed = await insights(t, rows([{ ...read(), error: 'missing' }, read()]));
  assert.equal(failed.repeatedReads.signals, 0);
  assert.equal(failed.failures.recoveredRetries, 1);
  const missing = await insights(t, rows([{ ...read(), noResult: true }, read()]));
  assert.equal(missing.missingResults, 1);
  assert.equal(missing.repeatedReads.reasons.missingResult, 1);
  assert.equal(missing.failures.failedResults, 0);
});

test('sessions and subagents do not share reads, failures or colliding tool ids', async t => {
  const steps: Step[] = [
    { ...read(), id: 'same', session: 'a' },
    { ...read(), id: 'same', session: 'b', error: 'x' },
    { ...read(), id: 'same', session: 'a', agent: 'g', error: 'x' },
    { ...read(), id: 'other', session: 'c', error: 'x' },
  ];
  const x = await insights(t, rows(steps));
  assert.equal(x.contexts, 4);
  assert.equal(x.toolCalls, 4);
  assert.equal(x.missingResults, 0);
  assert.equal(x.repeatedReads.signals, 0);
  assert.equal(x.failures.failedResults, 3);
  assert.equal(x.failures.loops, 0);
});

test('three identical failures are one loop, with recovery', async t => {
  const x = await insights(t, rows([bash('t', 'E'), bash('t', 'E'), bash('t', 'E'), bash('t', 'E'), bash('t')]));
  assert.deepEqual(x.failures, {
    window: 20, failedResults: 4, retries: 4, recoveredRetries: 1, loops: 1, recoveredLoops: 1,
    reasons: { sameInput: 1, changedInput: 0 },
  });
});

test('retries, different errors and recovery are not loops', async t => {
  const two = await insights(t, rows([bash('t', 'E'), bash('t', 'E'), bash('t'), bash('t', 'E')]));
  assert.equal(two.failures.loops, 0);
  assert.equal(two.failures.retries, 2);
  const errors = await insights(t, rows([bash('t', '1'), bash('t', '2'), bash('t', '3')]));
  assert.equal(errors.failures.loops, 0);
  const changed = await insights(t, rows([bash('a', 'E'), bash('b', 'E'), bash('c', 'E')]));
  assert.deepEqual(changed.failures.reasons, { sameInput: 0, changedInput: 1 });
  assert.equal(changed.failures.retries, 0);
});

test('failures outside the window are not a loop', async t => {
  const gap = (n: number) => Array.from({ length: n }, (_, i) => bash(`other ${i}`));
  const steps = (n: number) => rows([bash('t', 'E'), bash('t', 'E'), ...gap(n), bash('t', 'E')]);
  assert.equal((await insights(t, steps(17))).failures.loops, 1);
  assert.equal((await insights(t, steps(18))).failures.loops, 0);
});

test('reordered and resumed copies give the same result', async t => {
  const original = rows([read(), bash('t', 'E'), bash('t', 'E'), bash('t', 'E'), read(), read()]);
  const resumed = original.map(line => line.replace('"sessionId":"s"', '"sessionId":"s-new"'));
  const expected = await insights(t, original);
  assert.equal(expected.repeatedReads.signals, 2);
  assert.deepEqual(await insights(t, [...original].reverse()), expected);
  assert.deepEqual(await insights(t, original, resumed), expected);
  assert.deepEqual(await insights(t, [...resumed].reverse(), original), expected);
});

test('unknown order is low confidence', async t => {
  const x = await insights(t, rows([{ ...read(), time: null }, read()]));
  assert.deepEqual(x.repeatedReads.confidence, { moderate: 0, low: 1 });
  assert.equal(x.repeatedReads.reasons.uncertainOrder, 1);
});

test('hostile tool input does not break the report', async t => {
  const deep = '['.repeat(20000) + ']'.repeat(20000);
  const lines = rows([bash('t', 'E')]).map(line => line.replace('"t"', deep).replace('"content":"E"', `"content":${deep}`));
  const x = await insights(t, [...lines, '{"type":"user"}', '{"type":"user","message":{"content":[null,{"type":"tool_result"}]}}']);
  assert.equal(x.toolCalls, 1);
});

test('output has only counts, fixed labels and fixed text', async t => {
  const canary = 'CANARY-77';
  const x = await insights(t, rows([read(canary), read(canary), ...[1, 2, 3].map(() => bash(canary, canary))]));
  assert.equal(x.failures.loops, 1);
  assert.ok(!JSON.stringify(x).includes(canary));
  assert.ok(!/[0-9a-f]{16}/.test(JSON.stringify(x)));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { discover } from '../src/discover.ts';
import { defaultLimits } from '../src/types.ts';
import { jsonl, readCall, record, workspace } from './helpers.ts';

const run = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8' });

test('subagent files belong to their project and copies count once', t => {
  const w = workspace(t);
  w.write('proj-a/s1.jsonl', jsonl(record({ id: 'a', request: '1' })));
  w.write('proj-a/s1/subagents/agent-x.jsonl', jsonl(record({ id: 'b', request: '2', agent: 'x' })));
  w.write('proj-b/copy.jsonl', jsonl(record({ id: 'a', request: '1' }), record({ id: 'c', request: '3' })));
  const x = JSON.parse(run('report', '--path', w.dir, '--json').stdout);
  assert.equal(x.requests, 3);
  assert.equal(x.usage['project/P1'].total, 30);
  assert.equal(x.usage['project/P2'].total, 15);
  assert.equal(x.usage.total.total, 45);
  assert.equal(x.coverage.complete, true);
});

test('canary secrets never reach stdout or stderr', t => {
  const w = workspace(t);
  const canary = 'CANARY-5f1c';
  const row = record({
    id: canary, request: canary, session: canary, agent: canary, model: `${canary} model`,
    content: [{ type: 'text', text: canary }, readCall(`/home/${canary}`, canary)],
  });
  w.write(`${canary}/${canary}.jsonl`, jsonl(row, `{"${canary}`, record({ id: '', content: canary })));
  for (const extra of [[], ['--json']]) {
    const r = run('report', '--path', w.dir, ...extra);
    assert.equal(r.status, 0);
    assert.ok(!(r.stdout + r.stderr).includes(canary));
    assert.ok(!(r.stdout + r.stderr).includes(w.dir));
  }
  const missing = run('report', '--path', join(w.dir, `${canary}-missing`));
  assert.equal(missing.status, 1);
  assert.ok(!(missing.stdout + missing.stderr).includes(canary));
});

test('text output shows incomplete coverage', t => {
  const w = workspace(t);
  const file = w.write('a.jsonl', jsonl(record(), '{'));
  assert.match(run('report', '--path', file.path).stdout, /Coverage: INCOMPLETE \(malformed\)/);
});

test('links are skipped and flagged', async t => {
  const w = workspace(t);
  w.write('real/a.jsonl', jsonl(record()));
  mkdirSync(join(w.dir, 'root'));
  symlinkSync(join(w.dir, 'real'), join(w.dir, 'root', 'link'), 'junction');
  const x = await discover(join(w.dir, 'root'));
  assert.equal(x.files.length, 0);
  assert.equal(x.discovery.skippedLinks, 1);
});

test('unreadable folders and limits are flagged, an unreadable root fails', async t => {
  const w = workspace(t);
  for (const name of ['a/1.jsonl', 'b/2.jsonl', 'c/3.jsonl', 'c/deep/4.jsonl']) w.write(name, '');
  const { readdir } = await import('node:fs/promises');
  const denied = (blocked: string) => async (path: string) => {
    if (path === blocked) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return readdir(path, { withFileTypes: true });
  };
  const x = await discover(w.dir, defaultLimits, denied(join(w.dir, 'b')));
  assert.deepEqual(x.files.map(file => file.project), ['P1', 'P3', 'P3']);
  assert.equal(x.discovery.unreadableDirectories, 1);
  await assert.rejects(discover(w.dir, defaultLimits, denied(w.dir)));
  const y = await discover(w.dir, { ...defaultLimits, maxFiles: 1, maxDepth: 1 });
  assert.equal(y.files.length, 1);
  assert.equal(y.discovery.skippedByFileLimit, 2);
  assert.equal(y.discovery.skippedByDepthLimit, 1);
});

test('invalid arguments fail', () => {
  for (const args of [['report', '--path'], ['report', 'x'], ['demo', '--path', 'x'], ['compact']])
    assert.equal(run(...args).status, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/core.ts';
import { jsonl, usage, workspace } from './helpers.ts';

let next = 0;
function step(name: string, input: object, content?: unknown, session = 's'): string[] {
  const id = `t${next++}`;
  const assistant = { type: 'assistant', sessionId: session, requestId: id, message: { id, usage: usage(1, 1), content: [{ type: 'tool_use', id, name, input }] } };
  const user = { type: 'user', sessionId: session, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } };
  return [JSON.stringify(assistant), ...(content === undefined ? [] : [JSON.stringify(user)])];
}

test('sizes are UTF-8 bytes per safe label, copies count once', async t => {
  const w = workspace(t);
  const rows = [
    ...step('Read', { file_path: 'f' }, [{ type: 'text', text: 'ığ' }, { type: 'image', source: 'x'.repeat(999) }]),
    ...step('Read', { file_path: 'g' }, 'abcdef'),
    ...step('Bash', { command: 'npm test' }, 'x'.repeat(80)),
    ...step('Bash', { command: 'CANARY' }, 'x'.repeat(6)),
    ...step('mcp__CANARY__a', {}, 'xx'),
    ...step('mcp__CANARY__b', {}, 'xx'),
    ...step('CANARY', {}),
  ];
  const copy = rows.map(line => line.replace('"sessionId":"s"', '"sessionId":"resumed"'));
  const a = w.write('a.jsonl', jsonl(...rows));
  const x = await analyze([a, w.write('b.jsonl', jsonl(...copy))], { tools: true });
  assert.ok(x.tools && !x.insights);
  assert.equal(x.tools.totalResultBytes, 100);
  const pick = x.tools.rows.map(row => [row.tool, row.calls, row.resultBytes, row.resultShare, row.largestResult, row.missingResults, row.otherBlocks]);
  assert.deepEqual(pick, [
    ['Bash/test', 1, 80, 80, 80, 0, 0],
    ['Read', 2, 10, 10, 6, 0, 1],
    ['Bash/other', 1, 6, 6, 6, 0, 0],
    ['MCP', 2, 4, 4, 2, 0, 0],
    ['other', 1, 0, 0, 0, 1, 0],
  ]);
  assert.equal(x.tools.rows[1]?.inputBytes, 2 * '{"file_path":"f"}'.length);
  assert.ok(!JSON.stringify(x).includes('CANARY'));
  assert.ok(!('tools' in (await analyze([a]))));
});

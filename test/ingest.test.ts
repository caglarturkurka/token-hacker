import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/core.ts';
import { jsonl, record, usage, workspace } from './helpers.ts';

test('BOM, CRLF, blank and unterminated final lines', async t => {
  const w = workspace(t);
  const file = w.write('a.jsonl', '\uFEFF' + record({ id: 'a' }) + '\r\n\r\n' + record({ id: 'b' }));
  const x = await analyze([file]);
  assert.equal(x.requests, 2);
  assert.deepEqual(x.coverage, { complete: true, incomplete: [], uncertain: ['messageIdOnly'] });
});

test('truncated tail is separate from malformed lines', async t => {
  const w = workspace(t);
  const file = w.write('a.jsonl', jsonl(record(), '{broken', '5', 'null', '[]') + record({ id: 'b' }).slice(0, -9));
  const x = await analyze([file]);
  assert.equal(x.stats.malformed, 4);
  assert.equal(x.stats.truncatedLines, 1);
  assert.equal(x.requests, 1);
  assert.deepEqual(x.coverage.incomplete, ['malformed', 'truncatedLines']);
});

test('invalid UTF-8 cannot merge damaged ids', async t => {
  const w = workspace(t);
  const damaged = (byte: number) => {
    const line = Buffer.from(record({ id: '@' }) + '\n');
    line[line.indexOf('"@"') + 1] = byte;
    return line;
  };
  const x = await analyze([w.write('a.jsonl', Buffer.concat([damaged(0xff), damaged(0xfe)]))]);
  assert.equal(x.stats.malformed, 2);
  assert.equal(x.requests, 0);
});

test('invalid counter types and shapes are rejected', async t => {
  const w = workspace(t);
  const bad = [undefined, null, [], 'x', {}, usage('1', 1), usage(1, null), usage(1.5, 1), usage(1, 1, -1), usage(1, 1, 0, '2')];
  const rows = bad.map((value, i) => record({ id: `m${i}`, usage: value }));
  const x = await analyze([w.write('a.jsonl', jsonl(...rows, '{"type":"assistant"}', '{"type":"assistant","message":7}'))]);
  assert.equal(x.stats.invalidOrMissing, bad.length + 2);
  assert.equal(x.requests, 0);
});

test('non-string ids are missing ids', async t => {
  const w = workspace(t);
  const x = await analyze([w.write('a.jsonl', jsonl(record({ id: 7 }), record({ id: '' }), record({ id: null })))]);
  assert.equal(x.stats.missingId, 3);
});

test('large counters are bounded and one bad record does not stop the report', async t => {
  const w = workspace(t);
  const raw = (id: string, value: string) => record({ id, usage: usage(777, 1) }).replace('777', value);
  const file = w.write(
    'a.jsonl',
    jsonl(raw('a', '1000000000'), raw('b', '1000000001'), raw('c', '9007199254740993'), raw('d', '1e400')),
  );
  const x = await analyze([file]);
  assert.equal(x.stats.outOfRangeCounters, 3);
  assert.equal(x.usage.total?.total, 1_000_000_001);
  assert.equal(x.coverage.complete, false);
});

test('zero and partial usage; cache duration breakdown is not added twice', async t => {
  const w = workspace(t);
  const nested = { ...usage(1, 2, 30, 4), cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 } };
  const file = w.write(
    'a.jsonl',
    jsonl(
      record({ id: 'zero', request: 'r', usage: usage(0, 0) }),
      record({ id: 'partial', request: 'r', usage: { input_tokens: 3, output_tokens: 1 } }),
      record({ id: 'null', request: 'r', usage: usage(3, 1, null, null) }),
      record({ id: 'nested', request: 'r', usage: nested }),
    ),
  );
  const x = await analyze([file]);
  assert.equal(x.requests, 4);
  assert.equal(x.stats.zeroUsage, 1);
  assert.equal(x.stats.missingCacheFields, 2);
  assert.equal(x.usage.total?.total, 4 + 4 + 37);
  assert.deepEqual(x.coverage, { complete: true, incomplete: [], uncertain: ['missingCacheFields'] });
});

test('oversized lines and request limit are reported', async t => {
  const w = workspace(t);
  const rows = [record({ id: 'a' }), record({ id: 'b', content: 'x'.repeat(5000) }), record({ id: 'c' }), record({ id: 'd' })];
  const file = w.write('a.jsonl', jsonl(...rows, record({ id: 'a' })));
  const x = await analyze([file], { limits: { maxLineBytes: 1000, maxRequests: 2 } });
  assert.equal(x.requests, 2);
  assert.equal(x.stats.duplicates, 1);
  assert.deepEqual(x.coverage.incomplete, ['oversizedLines', 'skippedByRequestLimit']);
});

test('unreadable files are counted and the rest is still reported', async t => {
  const w = workspace(t);
  const good = w.write('a.jsonl', jsonl(record()));
  const x = await analyze([{ path: w.dir, project: 'P0' }, { path: good.path + '.gone', project: 'P0' }, good]);
  assert.equal(x.stats.unreadableFiles, 2);
  assert.equal(x.requests, 1);
  assert.deepEqual(x.coverage.incomplete, ['unreadableFiles']);
});

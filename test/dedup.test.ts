import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/core.ts';
import { jsonl, readCall, record, usage, workspace } from './helpers.ts';

test('split assistant blocks and copied files count once', async t => {
  const w = workspace(t);
  const rows = [
    record({ request: 'r1', content: [{ type: 'text', text: 'x' }] }),
    record({ request: 'r1', content: [readCall('f', 't1')] }),
    record({ request: 'r1', content: [readCall('f', 't2')] }),
  ];
  const a = w.write('a.jsonl', jsonl(...rows));
  const b = w.write('b.jsonl', jsonl(...[...rows].reverse()));
  for (const files of [[a], [a, b], [b, a]]) {
    const x = await analyze(files);
    assert.equal(x.requests, 1);
    assert.equal(x.usage.total?.total, 15);
    assert.equal(x.stats.duplicates, files.length * 3 - 1);
  }
  // Without a session id the file is the session, and a copy must not add signals.
  assert.equal((await analyze([a])).repeatReadSignals, 1);
  assert.equal((await analyze([a, b])).repeatReadSignals, 1);
});

test('copies without tool ids do not add read signals', async t => {
  const w = workspace(t);
  const rows = jsonl(record({ id: 'a', content: [readCall('f')] }), record({ id: 'b', content: [readCall('f')] }));
  const x = await analyze([w.write('a.jsonl', rows), w.write('b.jsonl', rows)]);
  assert.equal(x.repeatReadSignals, 1);
});

test('read signals respect range, session and subagent context', async t => {
  const w = workspace(t);
  const row = (id: string, session: string, extra: object = {}, agent?: string) =>
    record({ id, session, content: [readCall('f', id, extra)], ...(agent ? { agent } : {}) });
  const x = await analyze([
    w.write('a.jsonl', jsonl(row('a', 's'), row('b', 's', { offset: 5 }), row('c', 's2'), row('d', 's', {}, 'g'), row('e', 's'))),
  ]);
  assert.equal(x.repeatReadSignals, 1);
});

test('missing request id joins a single known request in any order', async t => {
  const w = workspace(t);
  const rows = [record({ request: 'r1', usage: usage(10, 5) }), record({ usage: usage(10, 9) })];
  for (const order of [rows, [...rows].reverse()]) {
    const x = await analyze([w.write('a.jsonl', jsonl(...order))]);
    assert.equal(x.requests, 1);
    assert.equal(x.usage.total?.total, 19);
    assert.equal(x.stats.duplicates, 1);
    assert.equal(x.stats.monotonicUpdates, 1);
  }
});

test('missing request id never merges distinct requests', async t => {
  const w = workspace(t);
  const rows = [record({ request: 'r1' }), record(), record({ request: 'r2' })];
  for (const order of [rows, [...rows].reverse(), [rows[1]!, rows[0]!, rows[2]!]]) {
    const x = await analyze([w.write('a.jsonl', jsonl(...order))]);
    assert.equal(x.requests, 2);
    assert.equal(x.usage.total?.total, 30);
    assert.equal(x.stats.ambiguousRequestIds, 1);
    assert.deepEqual(x.coverage.incomplete, ['ambiguousRequestIds']);
  }
});

test('growing snapshots are updates in any order', async t => {
  const w = workspace(t);
  const rows = [1, 4, 9].map(n => record({ request: 'r', usage: usage(10, n) }));
  for (const order of [rows, [...rows].reverse()]) {
    const x = await analyze([w.write('a.jsonl', jsonl(...order))]);
    assert.equal(x.usage.total?.total, 19);
    assert.equal(x.stats.monotonicUpdates, 1);
    assert.equal(x.stats.ambiguousSnapshots, 0);
  }
});

test('incomparable snapshots are ambiguous, never mixed, until one covers both', async t => {
  const w = workspace(t);
  const row = (a: number, b: number) => record({ request: 'r', usage: usage(a, b) });
  const x = await analyze([w.write('a.jsonl', jsonl(row(10, 5), row(6, 10)))]);
  assert.equal(x.usage.total?.total, 15);
  assert.equal(x.stats.ambiguousSnapshots, 1);
  assert.equal(x.stats.monotonicUpdates, 0);
  assert.deepEqual(x.coverage.uncertain, ['ambiguousSnapshots']);
  const y = await analyze([w.write('b.jsonl', jsonl(row(10, 5), row(6, 10), row(10, 10)))]);
  assert.equal(y.usage.total?.total, 20);
  assert.equal(y.stats.ambiguousSnapshots, 0);
});

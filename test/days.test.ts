import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/core.ts';
import { jsonl, record, workspace } from './helpers.ts';

const at = (timestamp: unknown, id: string, session = 's') =>
  JSON.stringify({ ...JSON.parse(record({ id, request: 'r', session })), timestamp });

async function byDay(t: Parameters<typeof workspace>[0], timeZone: string, ...files: string[][]) {
  const w = workspace(t);
  const x = await analyze(files.map((rows, i) => w.write(`${i}.jsonl`, jsonl(...rows))), { timeZone });
  assert.ok(x.byDay);
  assert.equal(x.byDay.days.reduce((sum, day) => sum + day.total, 0), x.usage.total?.total);
  assert.equal(x.byDay.sessions.reduce((sum, day) => sum + day.total, 0), x.usage.total?.total);
  return x.byDay;
}
const counts = (rows: { day: string; requests: number }[]) => rows.map(row => [row.day, row.requests]);

test('midnight follows the chosen time zone', async t => {
  const rows = [at('2026-01-01T20:59:59.999Z', 'a'), at('2026-01-01T21:00:00Z', 'b'), at('2026-01-02T00:30:00+03:00', 'c')];
  assert.deepEqual(counts((await byDay(t, 'UTC', rows)).days), [['2026-01-01', 3]]);
  assert.deepEqual(counts((await byDay(t, 'Europe/Istanbul', rows)).days), [['2026-01-01', 1], ['2026-01-02', 2]]);
});

test('daylight saving days are 23 and 25 hours long', async t => {
  const rows = ['2026-03-08T04:59:59Z', '2026-03-08T05:00:00Z', '2026-03-09T03:59:59Z', '2026-03-09T04:00:00Z',
    '2026-11-01T04:00:00Z', '2026-11-02T04:59:59Z', '2026-11-02T05:00:00Z'].map((time, i) => at(time, `m${i}`));
  assert.deepEqual(counts((await byDay(t, 'America/New_York', rows)).days), [
    ['2026-03-07', 1], ['2026-03-08', 2], ['2026-03-09', 1], ['2026-11-01', 2], ['2026-11-02', 1],
  ]);
});

test('missing, local or invalid timestamps stay unknown and come last', async t => {
  const bad = [undefined, null, 5, '', 'yesterday', '2026-01-01T00:00:00', '2026-13-01T00:00:00Z'];
  const x = await byDay(t, 'UTC', [...bad.map((time, i) => at(time, `m${i}`)), at('2026-01-01T00:00:00Z', 'ok')]);
  assert.deepEqual(counts(x.days), [['2026-01-01', 1], ['unknown', bad.length]]);
});

test('copies use the earliest record in any order', async t => {
  const original = [at('2026-01-02T00:00:00Z', 'b', 'first'), at('2026-01-01T23:59:59Z', 'a', 'first'), at('2026-01-02T00:00:01Z', 'a', 'first')];
  const resumed = [at('2026-01-03T00:00:00Z', 'a', 'second'), at('2026-01-03T00:00:00Z', 'c', 'second')];
  const expected = await byDay(t, 'UTC', original, resumed);
  assert.deepEqual(expected.sessions.map(row => [row.session, row.day, row.requests]), [
    ['S1', '2026-01-01', 1], ['S1', '2026-01-02', 1], ['S2', '2026-01-03', 1],
  ]);
  assert.deepEqual(await byDay(t, 'UTC', [...resumed].reverse(), [...original].reverse()), expected);
});

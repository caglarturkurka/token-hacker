import test from 'node:test';
import assert from 'node:assert/strict';
import { readLines } from '../src/lines.ts';

async function split(data: Buffer, chunkSize: number, max = 1000) {
  async function* source() {
    for (let i = 0; i < data.length; i += chunkSize) yield data.subarray(i, i + chunkSize);
  }
  const out: string[] = [];
  for await (const line of readLines(source(), max))
    out.push(line.kind === 'oversized' ? '<oversized>' : line.bytes.toString('utf8') + (line.terminated ? '' : '<open>'));
  return out;
}

test('lines do not depend on chunk boundaries, including split UTF-8', async () => {
  const data = Buffer.from('ığ😀\r\n\nab\nson');
  for (let size = 1; size <= data.length; size++)
    assert.deepEqual(await split(data, size), ['ığ😀\r', '', 'ab', 'son<open>']);
});

test('oversized lines are dropped once and the next line survives', async () => {
  const data = Buffer.from('1234\n12345\nok\n' + 'x'.repeat(50));
  for (let size = 1; size <= data.length; size++)
    assert.deepEqual(await split(data, size, 4), ['1234', '<oversized>', 'ok', '<oversized>']);
});

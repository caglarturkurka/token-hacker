import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { compact, compactBytes, compactStream, maxInputBytes, maxLineBytes } from '../src/compact.ts';
import { workspace } from './helpers.ts';

const run = (input: Buffer | string, ...args: string[]) =>
  spawnSync(process.execPath, ['src/cli.ts', 'compact', ...args], { input, maxBuffer: 64 * 1024 * 1024 });
const same = (input: Buffer, reason: string) => {
  const x = compactBytes(input);
  assert.ok(x.output.equals(input));
  assert.equal(x.unchanged, reason);
};

test('stdin: compact text on stdout, byte counts on stderr', () => {
  const input = 'ünite 😀\n' + '✓ aynı\n'.repeat(5) + 'Tests: 5 passed\n';
  const r = run(input, '--stdin');
  const expected = 'ünite 😀\n✓ aynı\n[repeated 4 more times]\nTests: 5 passed\n';
  assert.equal(r.status, 0);
  assert.equal(r.stdout.toString(), expected);
  assert.equal(r.stderr.toString(), `UTF-8 bytes: ${Buffer.byteLength(input)} -> ${Buffer.byteLength(expected)} | Token savings unknown\n`);
});

test('--raw returns every byte for stdin and files', t => {
  const input = Buffer.concat([Buffer.from('PASS a\n'.repeat(9)), Buffer.from([0xff, 0, 0x0d])]);
  const file = workspace(t).write('x.log', input).path;
  assert.ok(run(input, '--stdin', '--raw').stdout.equals(input));
  assert.ok(run('', file, '--raw').stdout.equals(input));
});

test('BOM, CRLF and colors are preserved', () => {
  const pass = '  \x1b[32m✓\x1b[39m unit\r\n';
  const x = compactBytes(Buffer.from('\uFEFFstart\r\n' + pass.repeat(4) + 'end'));
  assert.equal(x.output.toString(), '\uFEFFstart\r\n' + pass + '[repeated 3 more times]\r\nend');
});

test('diagnostics inside successful blocks survive', () => {
  const passes = 'PASS unit.test.ts\n'.repeat(4);
  const block = passes + 'Error: boom\n    at f (x.ts:1:2)\n    at f (x.ts:1:2)\n    at f (x.ts:1:2)\n' + passes;
  assert.equal(compact(block), block.replaceAll(passes, 'PASS unit.test.ts\n[repeated 3 more times]\n'));
  // A marker longer than the lines it replaces is never written, even next to a useful one.
  assert.equal(compact('✓ a\n'.repeat(3) + passes), '✓ a\n'.repeat(3) + 'PASS unit.test.ts\n[repeated 3 more times]\n');
  for (const line of ['✓ \x1b[31mfailed\x1b[0m\n', 'PASS 1 warning\n', '✓ x\rFATAL\n', '✓ x\x1b[2K\n', 'Tests: 1 passed\n', '\n'])
    assert.equal(compact(line.repeat(9)), line.repeat(9));
});

test('nonconsecutive and distinct successes are kept', () => {
  const input = 'PASS a\nPASS b\n'.repeat(20) + 'PASS c\nPASS c\n';
  same(Buffer.from(input), 'nothing to compact');
});

test('binary, invalid UTF-8, UTF-16 and long lines stay unchanged', () => {
  const pass = 'PASS a\n'.repeat(9);
  same(Buffer.from(pass + '\0'), 'not UTF-8 text');
  same(Buffer.concat([Buffer.from(pass), Buffer.from([0xc3])]), 'not UTF-8 text');
  same(Buffer.from('\uFEFF' + pass, 'utf16le'), 'not UTF-8 text');
  same(Buffer.from(pass + 'x'.repeat(maxLineBytes + 1)), 'line over size limit');
  same(Buffer.alloc(0), 'nothing to compact');
});

test('large input passes through without buffering all of it', async () => {
  const chunk = Buffer.from('PASS a\n'.repeat(9362));
  const count = Math.ceil(maxInputBytes / chunk.length) + 50;
  async function* source() {
    for (let i = 0; i < count; i++) yield chunk;
  }
  let written = 0;
  let writes = 0;
  const x = await compactStream(source(), async part => { writes++; written += part.length; assert.ok(part.equals(chunk)); }, 'repeats');
  assert.equal(written, count * chunk.length);
  assert.equal(writes, count);
  assert.deepEqual(x, { before: written, after: written, unchanged: 'input over size limit' });
  const piped = Buffer.alloc(maxInputBytes + 100_000, 'PASS a\n');
  assert.ok(run(piped, '--stdin').stdout.equals(piped));
});

test('--summarize-passes replaces distinct passes by a count and keeps everything else', t => {
  const input = 'start\r\n✓ alpha (3ms)\r\n  \x1b[32m✔\x1b[0m beta\r\n√ gamma\r\nPASS d.test.ts\r\nFAIL e.test.ts\r\nError: boom\r\n    at f (x.ts:1:2)\r\n✓ one\r\n✓ two\r\nTests: 1 failed, 6 passed\r\n';
  const expected = 'start\r\n[4 passing lines omitted]\r\nFAIL e.test.ts\r\nError: boom\r\n    at f (x.ts:1:2)\r\n✓ one\r\n✓ two\r\nTests: 1 failed, 6 passed\r\n';
  assert.equal(run(input, '--stdin', '--summarize-passes').stdout.toString(), expected);
  assert.equal(run('', workspace(t).write('a.log', input).path, '--summarize-passes').stdout.toString(), expected);
  // Default behavior does not drop names.
  assert.equal(run(input, '--stdin').stdout.toString(), input);
});

test('--summarize-passes never hides suspicious lines and fails open', () => {
  const names = ['a', 'b', 'c', 'd'].map(name => `✓ longer test name ${name}\n`).join('');
  for (const line of ['✓ retries after timeout\n', '✓ x 1 warning\n', '✓ \x1b[31mfailed\x1b[0m\n', '✓ x\x1b[2K\n', 'not ok 3\n'])
    assert.equal(compact(names + line + names, 'passes'), `[4 passing lines omitted]\n${line}[4 passing lines omitted]\n`);
  assert.equal(compact('✓ a\n✓ b\n✓ c\n', 'passes'), '✓ a\n✓ b\n✓ c\n');
  const binary = Buffer.from(names + '\0');
  assert.ok(compactBytes(binary, 'passes').output.equals(binary));
});

test('messages never contain input and bad arguments fail', t => {
  const canary = 'CANARY-31';
  const file = workspace(t).write(`${canary}.log`, `PASS ${canary}\n`.repeat(5)).path;
  assert.ok(!run('', file).stderr.includes(canary));
  assert.ok(!run('', file + 'x').stderr.includes(canary));
  assert.ok(!run('', `--${canary}`).stderr.includes(canary));
  for (const args of [[], [file, '--stdin'], [file, file], ['--unknown'], ['--raw'], [file, '--raw', '--summarize-passes']]) assert.equal(run('', ...args).status, 1);
});

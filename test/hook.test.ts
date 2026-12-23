import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { commandKind } from '../src/commands.ts';
import { handleHook } from '../src/hook.ts';

const passes = Array.from({ length: 40 }, (_, i) => `✔ test number ${i} (1.${i}ms)\n`).join('');
const payload = (command: string, response: object = {}, extra: object = {}) => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'Bash',
  tool_input: { command },
  tool_response: { stdout: `${passes}ℹ pass 40\n`, stderr: '', interrupted: false, isImage: false, ...response },
  ...extra,
});
const run = (input: string) => spawnSync(process.execPath, ['src/hook.ts'], { input, encoding: 'utf8' });

test('only commands made of known test steps are tests', () => {
  for (const command of ['npm test', 'npm.cmd test', 'npm run test:unit', 'npm run --silent test', 'pnpm test -- --run', 'yarn test',
    'npx vitest run', 'npx --yes jest', 'node --test', 'node --experimental-x --test a.ts', 'cd app && CI=1 npm test 2>&1 | tail -50',
    '$env:CI=1; npm.cmd test'])
    assert.equal(commandKind(command), 'test', command);
  for (const command of ['', 'cat notes.md', 'npm test && cat notes.md', 'npm run testify', 'echo npm test', 'npm test; $(cat x)', 'grep "npm test" a',
    'npm test > out.log && cat out.log', 'node test.js'])
    assert.equal(commandKind(command), 'other', command);
  assert.deepEqual(['git status', 'npm ci', 'npx tsc', 'npm run build', 'git add . && npm test'].map(commandKind),
    ['git', 'install', 'build', 'build', 'other']);
});

test('long hostile commands are classified quickly', () => {
  const start = performance.now();
  for (const unit of [' --a', ' -a', ' --a-b', ' run', ' A=1']) assert.equal(commandKind('npm' + unit.repeat(1500) + ' !'), 'other');
  assert.ok(performance.now() - start < 2000);
});

test('process: replies with the same output shape and shorter text', () => {
  const r = run(JSON.stringify(payload('npm test', { noOutputExpected: false })));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.deepEqual(JSON.parse(r.stdout), {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedToolOutput: {
        stdout: '[40 passing lines omitted]\nℹ pass 40\n[token-hacker: passing test lines were omitted. Set TH_RAW=1 in the command for full output]',
        stderr: '', interrupted: false, isImage: false, noOutputExpected: false,
      },
    },
  });
});

test('stderr is shortened and diagnostics stay', () => {
  const reply = JSON.stringify(handleHook(payload('npx jest', { stdout: '', stderr: `${passes}Warning: slow\n${passes}` })));
  assert.match(reply, /omitted\]\\nWarning: slow\\n\[40 passing/);
});

test('everything uncertain is left alone', () => {
  const cases: unknown[] = [
    null, [], {}, payload('cat notes.md'), payload('TH_RAW=1 npm test'), payload('$env:TH_RAW = "1"; npm test'),
    payload('npm test', { stdout: '✔ a\n✔ b\n✔ c\n' }), payload('npm test', { stdout: passes + '\0' }), payload('npm test', { stdout: 5 }),
    payload('npm test', { interrupted: true }), payload('npm test', { isImage: true }), payload('npm test', { backgroundTaskId: 'x' }),
    payload('npm test', { persistedOutputPath: 'x' }), payload('npm test', { structuredContent: [1] }),
    payload('npm test', {}, { hook_event_name: 'PostToolUseFailure' }), payload('npm test', {}, { tool_name: 'Read' }),
    payload('npm test', {}, { tool_response: 'Exit code 1' }),
  ];
  for (const value of cases) assert.equal(handleHook(value), null);
});

test('process: broken input is silent and successful', () => {
  for (const input of ['', '{"CANARY', 'null']) {
    const r = run(input);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  }
});

test('hook-config only prints settings that point to the script', () => {
  const r = spawnSync(process.execPath, ['src/cli.ts', 'hook-config'], { encoding: 'utf8' });
  const [group] = JSON.parse(r.stdout).hooks.PostToolUse;
  assert.equal(group.matcher, 'Bash|PowerShell');
  const [{ command, args }] = group.hooks;
  assert.equal(command, 'node');
  const reply = spawnSync(process.execPath, args, { input: JSON.stringify(payload('npm test')), encoding: 'utf8' });
  assert.ok(reply.stdout.includes('updatedToolOutput'));
});

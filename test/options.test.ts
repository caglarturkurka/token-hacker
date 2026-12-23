import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const run = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8' });

test('optional sections appear only when requested', () => {
  const plain = JSON.parse(run('demo', '--json').stdout);
  assert.ok(!('byDay' in plain) && !('insights' in plain) && !('calls' in plain) && !('summaries' in plain));
  const full = JSON.parse(run('demo', '--json', '--insights', '--by-day', '--timezone', 'UTC').stdout);
  assert.equal(full.byDay.timeZone, 'UTC');
  assert.equal(full.byDay.days[0].day, 'unknown');
  assert.equal(full.insights.repeatedReads.confidence.low, 1);
  const text = run('demo', '--insights', '--by-day', '--timezone', 'Europe/Istanbul').stdout;
  assert.match(text, /time zone: Europe\/Istanbul/);
  assert.match(text, /Insights \| 2 tool calls, 2 without a clear result/);
});

test('time zone must be explicit and valid, options must be known', () => {
  for (const args of [['--by-day'], ['--timezone', 'UTC'], ['--by-day', '--timezone', 'CANARY/Zone'], ['--CANARY'], ['--path', 'a', '--path', 'b']]) {
    const r = run('report', '--path', 'examples', ...args);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.ok(!r.stderr.includes('CANARY'));
  }
});

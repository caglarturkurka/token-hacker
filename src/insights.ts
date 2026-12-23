import type { TimedCall } from './aggregate.ts';
import type { ToolResult } from './types.ts';

/** Tool calls in one context that may lie between the first and third identical failure. */
export const failureWindow = 20;
const loopLength = 3;

type Outcome = { state: 'ok' } | { state: 'failed'; error: string } | { state: 'unknown' };

export function createResultIndex(maxResults: number) {
  // 'conflict': copies disagree, so the outcome is unknown. Sizes keep the largest copy.
  const seen = new Map<string, { error: string | null | 'conflict'; textBytes: number; otherBlocks: number }>();
  let skipped = 0;
  return {
    add(results: ToolResult[]): void {
      for (const { key, error, textBytes, otherBlocks } of results) {
        const old = seen.get(key);
        if (!old) {
          if (seen.size >= maxResults) skipped++;
          else seen.set(key, { error, textBytes, otherBlocks });
          continue;
        }
        if (old.error !== error) old.error = 'conflict';
        old.textBytes = Math.max(old.textBytes, textBytes);
        old.otherBlocks = Math.max(old.otherBlocks, otherBlocks);
      }
    },
    outcome(call: TimedCall): Outcome {
      const found = new Set<string | null>();
      for (const key of call.resultKeys) {
        const result = seen.get(key);
        if (result) found.add(result.error);
      }
      const [value] = found;
      if (found.size !== 1 || value === undefined || value === 'conflict') return { state: 'unknown' };
      return value === null ? { state: 'ok' } : { state: 'failed', error: value };
    },
    /** Largest recorded copy of the result, or null when none was recorded. */
    size(call: TimedCall): { textBytes: number; otherBlocks: number } | null {
      const copies = [...call.resultKeys].flatMap(key => seen.get(key) ?? []);
      if (!copies.length) return null;
      return {
        textBytes: Math.max(...copies.map(copy => copy.textBytes)),
        otherBlocks: Math.max(...copies.map(copy => copy.otherBlocks)),
      };
    },
    skipped: () => skipped,
  };
}

type Baseline = { epoch: number; at: number; file: string | null; unknown: boolean };
type Streak = { recent: { at: number; input: string | null }[]; loop: boolean };

export function findInsights(calls: TimedCall[], results: ReturnType<typeof createResultIndex>) {
  const readReasons = { noKnownChange: 0, possibleExternalChange: 0, missingResult: 0, uncertainOrder: 0 };
  const loopReasons = { sameInput: 0, changedInput: 0 };
  const failures = { failedResults: 0, retries: 0, recoveredRetries: 0, loops: 0, recoveredLoops: 0 };
  let missingResults = 0;

  const contexts = new Map<string, TimedCall[]>();
  for (const call of calls) {
    const list = contexts.get(call.scope);
    if (list) list.push(call);
    else contexts.set(call.scope, [call]);
  }

  for (const list of contexts.values()) {
    const ordered = list.every(call => call.timestamp !== null);
    list.sort((a, b) => (ordered ? (a.timestamp ?? 0) - (b.timestamp ?? 0) : 0) || a.order - b.order);

    const baselines = new Map<string, Baseline>();
    const lastWrite = new Map<string, number>();
    let epoch = 0; // Grows with every call that may have changed files.
    const lastFailure = new Map<string, number>();
    const streaks = new Map<string, Streak>();

    for (const [at, call] of list.entries()) {
      const outcome = results.outcome(call);
      if (outcome.state === 'unknown') missingResults++;

      if (call.kind === 'external') epoch++;
      else if (call.kind === 'write' && call.file) lastWrite.set(call.file, at);
      else if (call.kind === 'read' && call.target) {
        if (outcome.state === 'failed') baselines.delete(call.target);
        else {
          const unknown = outcome.state === 'unknown';
          const before = baselines.get(call.target);
          if (before && before.at > (lastWrite.get(before.file ?? '') ?? -1)) {
            if (!ordered) readReasons.uncertainOrder++;
            else if (before.epoch !== epoch) readReasons.possibleExternalChange++;
            else if (before.unknown || unknown) readReasons.missingResult++;
            else readReasons.noKnownChange++;
          }
          baselines.set(call.target, { epoch, at, file: call.file, unknown });
        }
      }

      const failedAt = call.input === null ? undefined : lastFailure.get(call.input);
      const isRetry = failedAt !== undefined && at - failedAt < failureWindow;
      if (isRetry) failures.retries++;
      if (outcome.state === 'failed') {
        failures.failedResults++;
        if (call.input !== null) lastFailure.set(call.input, at);
        const key = `${call.tool}/${outcome.error}`;
        let streak = streaks.get(key);
        const last = streak?.recent.at(-1);
        if (!streak || !last || at - last.at >= failureWindow) {
          streak = { recent: [], loop: false };
          streaks.set(key, streak);
        }
        streak.recent = [...streak.recent, { at, input: call.input }].slice(-loopLength);
        const [first] = streak.recent;
        if (!streak.loop && first && streak.recent.length === loopLength && at - first.at < failureWindow) {
          streak.loop = true;
          failures.loops++;
          const same = first.input !== null && streak.recent.every(item => item.input === first.input);
          loopReasons[same ? 'sameInput' : 'changedInput']++;
        }
      } else if (outcome.state === 'ok' && call.input !== null && failedAt !== undefined) {
        lastFailure.delete(call.input);
        if (isRetry) failures.recoveredRetries++;
        for (const [key, streak] of streaks) {
          if (!streak.recent.some(item => item.input === call.input)) continue;
          if (streak.loop && isRetry) failures.recoveredLoops++;
          streaks.delete(key);
        }
      }
    }
  }

  const { noKnownChange, ...weaker } = readReasons;
  const low = Object.values(weaker).reduce((sum, count) => sum + count, 0);
  return {
    contexts: contexts.size,
    toolCalls: calls.length,
    missingResults,
    skippedResults: results.skipped(),
    repeatedReads: {
      signals: noKnownChange + low,
      confidence: { moderate: noKnownChange, low },
      reasons: readReasons,
    },
    failures: { window: failureWindow, ...failures, reasons: loopReasons },
    limitations: [
      'Signals are hypotheses, not wasted tokens. Do not add them together.',
      'A file can change outside the recorded tools, and rereading after context compaction can be necessary.',
      'Only exactly identical error results are matched. A declined tool call can look like a failure.',
      'Calls copied into a resumed session count once, in the session where they first appeared.',
    ],
  };
}

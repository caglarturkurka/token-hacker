import type { TimedCall } from './aggregate.ts';
import type { createResultIndex } from './insights.ts';

type Row = {
  tool: string;
  calls: number;
  resultBytes: number;
  resultShare: number;
  largestResult: number;
  inputBytes: number;
  missingResults: number;
  otherBlocks: number;
};

/** Measures text sizes per tool. Provider tokens are never assigned to tools. */
export function measureTools(calls: TimedCall[], results: ReturnType<typeof createResultIndex>) {
  const rows = new Map<string, Row>();
  let total = 0;
  for (const call of calls) {
    const row = rows.get(call.label) ?? {
      tool: call.label, calls: 0, resultBytes: 0, resultShare: 0, largestResult: 0, inputBytes: 0, missingResults: 0, otherBlocks: 0,
    };
    rows.set(call.label, row);
    row.calls++;
    row.inputBytes += call.inputBytes;
    const size = results.size(call);
    if (!size) row.missingResults++;
    else {
      row.resultBytes += size.textBytes;
      row.largestResult = Math.max(row.largestResult, size.textBytes);
      row.otherBlocks += size.otherBlocks;
      total += size.textBytes;
    }
  }
  // Percent of all recorded tool result text, one decimal.
  for (const row of rows.values()) row.resultShare = total ? Math.round((row.resultBytes / total) * 1000) / 10 : 0;
  return {
    unit: 'utf-8 bytes' as const,
    totalResultBytes: total,
    skippedResults: results.skipped(),
    rows: [...rows.values()].sort((a, b) => b.resultBytes - a.resultBytes || (a.tool < b.tool ? -1 : 1)),
    limitations: [
      'resultShare is a percentage of tool result text, not of token usage or cost.',
      'A result stays in the context and is sent again with later requests. That repetition is not included.',
      'Images and other non-text blocks are only counted in otherBlocks.',
    ],
  };
}

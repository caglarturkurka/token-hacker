import { createReadStream } from 'node:fs';
import { parseClaudeLine } from './adapter.ts';
import type { RejectReason } from './adapter.ts';
import { createAggregator } from './aggregate.ts';
import { groupByDay } from './days.ts';
import { createResultIndex, findInsights } from './insights.ts';
import { readLines } from './lines.ts';
import { measureTools } from './tools.ts';
import { defaultLimits, emptyDiscoveryStats } from './types.ts';
import type { DiscoveryStats, Limits, SourceFile } from './types.ts';
export { compact } from './compact.ts';

/** Any of these means some usage may be absent from the totals. */
const incompleteKeys = [
  'malformed',
  'truncatedLines',
  'oversizedLines',
  'invalidOrMissing',
  'outOfRangeCounters',
  'missingId',
  'ambiguousRequestIds',
  'unreadableFiles',
  'unreadableDirectories',
  'skippedLinks',
  'skippedByFileLimit',
  'skippedByDepthLimit',
  'skippedByRequestLimit',
] as const;
/** Counted, but the value rests on an assumption. */
const uncertainKeys = ['ambiguousSnapshots', 'missingCacheFields', 'messageIdOnly'] as const;

export type Report = Awaited<ReturnType<typeof analyze>>;

export async function analyze(
  files: SourceFile[],
  options: { limits?: Partial<Limits>; discovery?: DiscoveryStats; timeZone?: string; insights?: boolean; tools?: boolean } = {},
) {
  const limits = { ...defaultLimits, ...options.limits };
  const aggregator = createAggregator(limits.maxRequests);
  const results = createResultIndex(limits.maxRequests);
  const withTools = options.insights === true || options.tools === true;
  const rejected: Record<RejectReason, number> = {
    malformed: 0,
    invalidOrMissing: 0,
    outOfRangeCounters: 0,
    missingId: 0,
  };
  let truncatedLines = 0;
  let oversizedLines = 0;
  let unreadableFiles = 0;

  async function ingest(file: SourceFile): Promise<void> {
    const stream = createReadStream(file.path);
    for await (const line of readLines(stream, limits.maxLineBytes)) {
      if (line.kind === 'oversized') {
        oversizedLines++;
        continue;
      }
      const result = parseClaudeLine(line.bytes, file.path, withTools);
      if (result?.kind === 'record') aggregator.add(result.record, file.project);
      else if (result?.kind === 'results') results.add(result.results);
      else if (result?.kind === 'rejected') {
        // An unparsable last line without a newline is usually a write in progress.
        if (result.reason === 'malformed' && !line.terminated) truncatedLines++;
        else rejected[result.reason]++;
      }
    }
  }
  for (const file of files) {
    try {
      await ingest(file);
    } catch (error) {
      // Only file system failures are data problems. Anything else is a bug and must surface.
      if (!(error instanceof Error && 'syscall' in error)) throw error;
      unreadableFiles++;
    }
  }

  const { stats: counted, summaries, calls, ...totals } = aggregator.finish();
  const stats = {
    files: files.length,
    unreadableFiles,
    ...rejected,
    truncatedLines,
    oversizedLines,
    ...counted,
    ...(options.discovery ?? emptyDiscoveryStats()),
  };
  const incomplete = incompleteKeys.filter(key => stats[key] > 0);
  return {
    source: 'local-jsonl' as const,
    coverage: {
      complete: incomplete.length === 0,
      incomplete,
      uncertain: uncertainKeys.filter(key => stats[key] > 0),
    },
    stats,
    ...totals,
    ...(options.timeZone === undefined ? {} : { byDay: groupByDay(summaries, options.timeZone) }),
    ...(options.tools ? { tools: measureTools(calls, results) } : {}),
    ...(options.insights ? { insights: findInsights(calls, results) } : {}),
  };
}

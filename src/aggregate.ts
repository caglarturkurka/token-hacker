import { counterFields } from './types.ts';
import type { Counters, ToolCall, UsageRecord } from './types.ts';

export type UsageTotals = Counters & { total: number };
/** One request after deduplication. */
export type RequestSummary = { counters: Counters; timestamp: number | null; sessionKey: string };
export type TimedCall = ToolCall & { timestamp: number | null; order: number; resultKeys: Set<string> };
export type Aggregate = {
  requests: number;
  repeatReadSignals: number;
  usage: Record<string, UsageTotals>;
  summaries: RequestSummary[];
  calls: TimedCall[];
  stats: {
    duplicates: number;
    conflicts: number;
    monotonicUpdates: number;
    ambiguousSnapshots: number;
    ambiguousRequestIds: number;
    zeroUsage: number;
    missingCacheFields: number;
    messageIdOnly: number;
    skippedByRequestLimit: number;
  };
};

type Entry = {
  project: string;
  model: string;
  records: number;
  changed: boolean;
  /** True once more incomparable snapshots appeared than are kept. */
  overflowed: boolean;
  /** Snapshots that no other snapshot dominates, oldest first. */
  maxima: [Counters, ...Counters[]];
  reads: Map<string, string>;
  timestamp: number | null;
  sessionKey: string;
  calls: Map<string, TimedCall>;
};
type Message = { known: Map<string, Entry>; unknown: Entry | null };

const maxMaxima = 8;
const covers = (a: Counters, b: Counters) => counterFields.every(field => a[field] >= b[field]);

function addSnapshot(entry: Entry, next: Counters): void {
  if (entry.maxima.some(kept => covers(kept, next))) {
    if (!entry.maxima.some(kept => covers(next, kept))) entry.changed = true;
    return;
  }
  entry.changed = true;
  const [first, ...rest] = [...entry.maxima.filter(kept => !covers(next, kept)), next];
  if (!first) return;
  if (rest.length >= maxMaxima) entry.overflowed = true;
  else entry.maxima = [first, ...rest];
}

function addReads(entry: Entry, reads: Map<string, string>): void {
  for (const [identity, target] of reads) if (!entry.reads.has(identity)) entry.reads.set(identity, target);
}

/** The earliest copy is the original. Equal times fall back to the key, never to file order. */
function isEarlier(aTime: number | null, aKey: string, bTime: number | null, bKey: string): boolean {
  const a = aTime ?? Infinity;
  const b = bTime ?? Infinity;
  return a === b ? aKey < bKey : a < b;
}

function addOrigin(entry: Entry, timestamp: number | null, sessionKey: string): void {
  if (!isEarlier(timestamp, sessionKey, entry.timestamp, entry.sessionKey)) return;
  entry.timestamp = timestamp;
  entry.sessionKey = sessionKey;
}

function addCall(entry: Entry, call: TimedCall): void {
  const old = entry.calls.get(call.identity);
  if (!old) {
    entry.calls.set(call.identity, call);
    return;
  }
  const [first, copy] = isEarlier(call.timestamp, call.scope, old.timestamp, old.scope) ? [call, old] : [old, call];
  for (const key of copy.resultKeys) first.resultKeys.add(key);
  first.order = Math.min(first.order, copy.order);
  entry.calls.set(call.identity, first);
}

const emptyTotals = (): UsageTotals => ({
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  total: 0,
});
export function addTotals(sums: UsageTotals, counters: Counters): void {
  for (const field of counterFields) {
    sums[field] = safeAdd(sums[field], counters[field]);
    sums.total = safeAdd(sums.total, counters[field]);
  }
}
export function totalsFor(groups: Map<string, UsageTotals>, key: string): UsageTotals {
  const sums = groups.get(key) ?? emptyTotals();
  groups.set(key, sums);
  return sums;
}

function safeAdd(a: number, b: number): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new Error('token total exceeds safe integer range');
  return sum;
}

export function createAggregator(maxRequests: number) {
  const messages = new Map<string, Message>();
  let entries = 0;
  let missingCacheFields = 0;
  let messageIdOnly = 0;
  let skippedByRequestLimit = 0;
  let order = 0;

  function addCalls(entry: Entry, record: UsageRecord): void {
    for (const call of record.calls)
      addCall(entry, {
        ...call,
        timestamp: record.timestamp,
        order: order++,
        resultKeys: new Set(call.resultKey ? [call.resultKey] : []),
      });
  }

  function add(record: UsageRecord, project: string): void {
    const message = messages.get(record.messageKey);
    const entry = record.requestKey === null ? message?.unknown : message?.known.get(record.requestKey);
    if (!entry && entries >= maxRequests) {
      skippedByRequestLimit++;
      return;
    }
    if (record.missingCacheFields) missingCacheFields++;
    if (record.requestKey === null) messageIdOnly++;
    if (entry) {
      entry.records++;
      addSnapshot(entry, record.counters);
      addReads(entry, record.reads);
      addOrigin(entry, record.timestamp, record.sessionKey);
      addCalls(entry, record);
      return;
    }
    entries++;
    const created: Entry = {
      project,
      model: record.model,
      records: 1,
      changed: false,
      overflowed: false,
      maxima: [record.counters],
      reads: new Map(record.reads),
      timestamp: record.timestamp,
      sessionKey: record.sessionKey,
      calls: new Map(),
    };
    addCalls(created, record);
    const target = message ?? { known: new Map<string, Entry>(), unknown: null };
    if (!message) messages.set(record.messageKey, target);
    if (record.requestKey === null) target.unknown = created;
    else target.known.set(record.requestKey, created);
  }

  /** Call once, after the last record. */
  function finish(): Aggregate {
    let ambiguousRequestIds = 0;
    const requests: Entry[] = [];
    for (const { known, unknown } of messages.values()) {
      const candidates = [...known.values()];
      const [only] = candidates;
      if (unknown && !only) candidates.push(unknown);
      else if (unknown && only && candidates.length === 1) {
        only.records += unknown.records;
        only.changed ||= unknown.changed;
        only.overflowed ||= unknown.overflowed;
        for (const snapshot of unknown.maxima) addSnapshot(only, snapshot);
        addReads(only, unknown.reads);
        addOrigin(only, unknown.timestamp, unknown.sessionKey);
        for (const call of unknown.calls.values()) addCall(only, call);
      } else if (unknown) {
        // Could be a copy of any of several requests. Excluding it avoids a double count.
        ambiguousRequestIds += unknown.records;
      }
      requests.push(...candidates);
    }

    const groups = new Map<string, UsageTotals>();
    const seenReads = new Set<string>();
    let repeatReadSignals = 0;
    let duplicates = 0;
    let monotonicUpdates = 0;
    let ambiguousSnapshots = 0;
    let zeroUsage = 0;
    for (const entry of requests) {
      duplicates += entry.records - 1;
      if (entry.overflowed || entry.maxima.length > 1) ambiguousSnapshots++;
      else if (entry.changed) monotonicUpdates++;
      const chosen = entry.maxima[0];
      if (counterFields.every(field => chosen[field] === 0)) zeroUsage++;
      for (const read of entry.reads.values()) {
        if (seenReads.has(read)) repeatReadSignals++;
        seenReads.add(read);
      }
      for (const key of ['total', `project/${entry.project}`, `model/${entry.model}`])
        addTotals(totalsFor(groups, key), chosen);
    }
    return {
      requests: requests.length,
      repeatReadSignals,
      usage: Object.fromEntries(groups),
      summaries: requests.map(entry => ({
        counters: entry.maxima[0],
        timestamp: entry.timestamp,
        sessionKey: entry.sessionKey,
      })),
      calls: requests.flatMap(entry => [...entry.calls.values()]),
      stats: {
        duplicates,
        conflicts: monotonicUpdates + ambiguousSnapshots,
        monotonicUpdates,
        ambiguousSnapshots,
        ambiguousRequestIds,
        zeroUsage,
        missingCacheFields,
        messageIdOnly,
        skippedByRequestLimit,
      },
    };
  }
  return { add, finish };
}

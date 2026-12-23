import { addTotals, totalsFor } from './aggregate.ts';
import type { RequestSummary, UsageTotals } from './aggregate.ts';

const unknownDay = 'unknown';

/** Throws RangeError for an unknown time zone. */
export function dayFormatter(timeZone: string): (timestamp: number) => string {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return timestamp => {
    const parts = Object.fromEntries(format.formatToParts(timestamp).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
}

type Bucket = { day: string; requests: number } & UsageTotals;

export function groupByDay(requests: RequestSummary[], timeZone: string) {
  const dayOf = dayFormatter(timeZone);
  // Numbered by first activity, so copied or reordered files give the same labels.
  const starts = new Map<string, number>();
  for (const { sessionKey, timestamp } of requests)
    starts.set(sessionKey, Math.min(starts.get(sessionKey) ?? Infinity, timestamp ?? Infinity));
  const labels = new Map(
    [...starts]
      .sort(([aKey, a], [bKey, b]) => (a === b ? (aKey < bKey ? -1 : 1) : a < b ? -1 : 1))
      .map(([key], index) => [key, index + 1]),
  );

  const totals = new Map<string, UsageTotals>();
  const counts = new Map<string, number>();
  for (const { counters, sessionKey, timestamp } of requests) {
    const day = timestamp === null ? unknownDay : dayOf(timestamp);
    for (const key of [`${day}/0`, `${day}/${labels.get(sessionKey) ?? 0}`]) {
      addTotals(totalsFor(totals, key), counters);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const days: Bucket[] = [];
  const sessions: ({ session: string } & Bucket)[] = [];
  const rows = [...totals].map(([key, sums]) => {
    const [day = unknownDay, session] = key.split('/');
    return { key, day, session: Number(session), sums };
  });
  // Digits sort before letters, so the unknown bucket comes last.
  rows.sort((a, b) => (a.day === b.day ? a.session - b.session : a.day < b.day ? -1 : 1));
  for (const { key, day, session, sums } of rows) {
    const bucket = { day, requests: counts.get(key) ?? 0, ...sums };
    if (session === 0) days.push(bucket);
    else sessions.push({ session: `S${session}`, ...bucket });
  }
  return { timeZone, days, sessions };
}

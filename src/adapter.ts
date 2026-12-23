import { createHash } from 'node:crypto';
import { commandKind } from './commands.ts';
import { counterFields } from './types.ts';
import type { Counters, ToolCall, ToolResult, UsageRecord } from './types.ts';

/** Far above any single request, low enough that sums stay exact for millions of requests. */
export const maxCounter = 1_000_000_000;

export type RejectReason = 'malformed' | 'invalidOrMissing' | 'outOfRangeCounters' | 'missingId';
export type ParseResult =
  | { kind: 'record'; record: UsageRecord }
  | { kind: 'results'; results: ToolResult[] }
  | { kind: 'ignored' }
  | { kind: 'rejected'; reason: RejectReason };

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const scalar = (value: unknown): string | number | null =>
  typeof value === 'string' || typeof value === 'number' ? value : null;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const rejected = (reason: RejectReason): ParseResult => ({ kind: 'rejected', reason });

// Fatal decoding rejects damaged ids instead of merging them. A leading BOM is removed.
const decoder = new TextDecoder('utf-8', { fatal: true });

function parseCounters(usage: unknown): { counters: Counters; missingCacheFields: boolean } | RejectReason {
  if (!isObject(usage)) return 'invalidOrMissing';
  const counters: Counters = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  let missingCacheFields = false;
  // Only these four fields count. The nested cache_creation duration breakdown repeats one of them.
  for (const field of counterFields) {
    const value = usage[field];
    const optional = field === 'cache_creation_input_tokens' || field === 'cache_read_input_tokens';
    if (optional && (value === undefined || value === null)) missingCacheFields = true;
    else if (typeof value === 'number' && value > maxCounter) return 'outOfRangeCounters';
    else if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return 'invalidOrMissing';
    else counters[field] = value;
  }
  return { counters, missingCacheFields };
}

const sessionOf = (row: JsonObject, fallbackSession: string) => text(row.sessionId) ?? ['file', fallbackSession];
/** Subagents share the session id but have their own context. */
const scopeOf = (row: JsonObject, fallbackSession: string) => [sessionOf(row, fallbackSession), text(row.agentId)];

/** JSON of arbitrary input, or null when it is nested too deeply to serialize. */
function serialize(value: unknown): string | null {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return null;
  }
}

function parseTimestamp(value: unknown): number | null {
  // Without an offset the instant would depend on this machine, so it stays unknown.
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

const writeTools = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Tools that do not change project files. Anything unlisted may have changed them. */
const inertTools = new Set([
  'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'ToolSearch', 'AskUserQuestion',
  'TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList',
]);
const shownTools = new Set([...writeTools, ...inertTools, 'Read', 'Task', 'Agent', 'Skill', 'BashOutput', 'TaskOutput', 'Monitor']);
/** Unknown and MCP tool names can be private, so they share one label each. */
function labelOf(name: string, args: JsonObject): string {
  if (name === 'Bash' || name === 'PowerShell') return `${name}/${commandKind(text(args.command) ?? '')}`;
  if (shownTools.has(name)) return name;
  return name.startsWith('mcp__') ? 'MCP' : 'other';
}
/** Loose on purpose: matching too many spellings only removes signals. */
const fileKey = (path: string) => digest(path.replaceAll('\\', '/').toLowerCase());

function parseCalls(row: JsonObject, content: unknown, fallbackSession: string): ToolCall[] {
  const calls: ToolCall[] = [];
  if (!Array.isArray(content)) return calls;
  const scope = digest(scopeOf(row, fallbackSession));
  const occurrences = new Map<string, number>();
  for (const block of content) {
    if (!isObject(block) || block.type !== 'tool_use') continue;
    const name = text(block.name);
    if (!name) continue;
    const args = isObject(block.input) ? block.input : {};
    const id = text(block.id);
    const serialized = serialize(block.input);
    const input = serialized === null ? null : digest([name, serialized]);
    const key = input ?? digest([name]);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    const path = text(args.file_path) ?? text(args.notebook_path);
    const isRead = name === 'Read' && path !== null;
    calls.push({
      identity: digest(id ? ['id', id] : ['position', key, occurrence]),
      kind: isRead ? 'read' : writeTools.has(name) && path ? 'write' : inertTools.has(name) || name === 'Read' ? 'inert' : 'external',
      target: isRead ? digest([path, scalar(args.offset), scalar(args.limit), scalar(args.pages)]) : null,
      file: path ? fileKey(path) : null,
      tool: digest(name),
      label: labelOf(name, args),
      input,
      inputBytes: serialized === null ? 0 : Buffer.byteLength(serialized),
      scope,
      resultKey: id ? digest([scope, id]) : null,
    });
  }
  return calls;
}

function measure(content: unknown): { textBytes: number; otherBlocks: number } {
  const size = { textBytes: 0, otherBlocks: 0 };
  for (const block of Array.isArray(content) ? content : [content]) {
    const value = isObject(block) && block.type === 'text' ? block.text : block;
    if (typeof value === 'string') size.textBytes += Buffer.byteLength(value);
    else if (value !== undefined && value !== null) size.otherBlocks++;
  }
  return size;
}

function parseResults(row: JsonObject, fallbackSession: string): ToolResult[] {
  const content = isObject(row.message) ? row.message.content : null;
  const results: ToolResult[] = [];
  if (!Array.isArray(content)) return results;
  const scope = digest(scopeOf(row, fallbackSession));
  for (const block of content) {
    if (!isObject(block) || block.type !== 'tool_result') continue;
    const id = text(block.tool_use_id);
    const failed = block.is_error ?? false;
    if (!id || typeof failed !== 'boolean') continue;
    let error: string | null = null;
    if (failed) {
      const serialized = serialize(block.content);
      if (serialized === null) continue;
      error = digest(serialized);
    }
    results.push({ key: digest([scope, id]), error, ...measure(block.content) });
  }
  return results;
}

function parseReads(row: JsonObject, content: unknown, fallbackSession: string): Map<string, string> {
  const reads = new Map<string, string>();
  if (!Array.isArray(content)) return reads;
  const scope = scopeOf(row, fallbackSession);
  const occurrences = new Map<string, number>();
  for (const block of content) {
    if (!isObject(block) || block.type !== 'tool_use' || block.name !== 'Read' || !isObject(block.input)) continue;
    const { file_path, offset, limit, pages } = block.input;
    if (typeof file_path !== 'string') continue;
    const target = [file_path, scalar(offset), scalar(limit), scalar(pages)];
    const id = text(block.id);
    let identity: string;
    if (id) identity = digest(['id', id]);
    else {
      // Without an id, position separates real repeats in one record from copies of the record.
      const key = digest(target);
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      identity = digest(['position', key, occurrence]);
    }
    reads.set(identity, digest([scope, target]));
  }
  return reads;
}

/** Returns null for a blank line. Tool calls and results are only collected on request. */
export function parseClaudeLine(bytes: Uint8Array, fallbackSession: string, withTools = false): ParseResult | null {
  let row: unknown;
  try {
    const line = decoder.decode(bytes);
    if (!line.trim()) return null;
    row = JSON.parse(line);
  } catch {
    return rejected('malformed');
  }
  if (!isObject(row)) return rejected('malformed');
  if (withTools && row.type === 'user') return { kind: 'results', results: parseResults(row, fallbackSession) };
  if (row.type !== 'assistant') return { kind: 'ignored' };
  const message = row.message;
  if (!isObject(message)) return rejected('invalidOrMissing');
  const usage = parseCounters(message.usage);
  if (typeof usage === 'string') return rejected(usage);
  const messageId = text(message.id);
  if (!messageId) return rejected('missingId');
  const requestId = text(row.requestId);
  const model = text(message.model);
  return {
    kind: 'record',
    record: {
      messageKey: digest(messageId),
      requestKey: requestId ? digest(requestId) : null,
      model: model && /^claude-[a-z0-9._-]{1,85}$/i.test(model) ? model : 'other',
      ...usage,
      timestamp: parseTimestamp(row.timestamp),
      sessionKey: digest(sessionOf(row, fallbackSession)),
      calls: withTools ? parseCalls(row, message.content, fallbackSession) : [],
      reads: parseReads(row, message.content, fallbackSession),
    },
  };
}

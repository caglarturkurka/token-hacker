export const counterFields = [
  'input_tokens',
  'output_tokens',
  'cache_creation_input_tokens',
  'cache_read_input_tokens',
] as const;
export type CounterField = (typeof counterFields)[number];
export type Counters = Record<CounterField, number>;

export type SourceFile = { path: string; project: string };

export type Limits = {
  /** Longer lines are skipped without being buffered. */
  maxLineBytes: number;
  /** Unique requests kept in memory. */
  maxRequests: number;
  maxFiles: number;
  maxDepth: number;
};
export const defaultLimits: Limits = {
  maxLineBytes: 32 * 1024 * 1024,
  maxRequests: 2_000_000,
  maxFiles: 100_000,
  maxDepth: 32,
};

export type DiscoveryStats = {
  unreadableDirectories: number;
  skippedLinks: number;
  skippedByFileLimit: number;
  skippedByDepthLimit: number;
};
export const emptyDiscoveryStats = (): DiscoveryStats => ({
  unreadableDirectories: 0,
  skippedLinks: 0,
  skippedByFileLimit: 0,
  skippedByDepthLimit: 0,
});

export type ToolCall = {
  /** Same for every copy of this call inside one message. */
  identity: string;
  kind: 'read' | 'write' | 'inert' | 'external';
  /** Exact file and range of a Read. */
  target: string | null;
  /** Normalized file of a Read or a file write. */
  file: string | null;
  tool: string;
  /** Fixed, safe display name. Never the raw name of an unknown tool. */
  label: string;
  input: string | null;
  inputBytes: number;
  /** Session plus subagent. */
  scope: string;
  resultKey: string | null;
};
export type ToolResult = {
  key: string;
  /** Null for success, otherwise a digest of the error content. */
  error: string | null;
  /** UTF-8 size of the text the tool returned. */
  textBytes: number;
  /** Images and other blocks whose size is not comparable with text. */
  otherBlocks: number;
};

/** One provider usage snapshot. Holds digests only, never raw ids, paths or content. */
export type UsageRecord = {
  messageKey: string;
  requestKey: string | null;
  model: string;
  counters: Counters;
  missingCacheFields: boolean;
  timestamp: number | null;
  sessionKey: string;
  /** Empty unless tool events were requested. */
  calls: ToolCall[];
  /** Tool call identity -> scoped digest of the Read target. */
  reads: Map<string, string>;
};

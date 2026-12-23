import { pathToFileURL } from 'node:url';
import { commandKind } from './commands.ts';
import { compact } from './compact.ts';

export const minSavedBytes = 200;
const maxPayloadBytes = 16 * 1024 * 1024;
const note = '[token-hacker: passing test lines were omitted. Set TH_RAW=1 in the command for full output]';

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Claude Code PostToolUse handler. Returns the reply, or null to leave the result as it is.
 * The command itself is never changed, so its exit code and permissions are unaffected.
 */
export function handleHook(payload: unknown): object | null {
  if (!isObject(payload) || payload.hook_event_name !== 'PostToolUse') return null;
  if (payload.tool_name !== 'Bash' && payload.tool_name !== 'PowerShell') return null;
  const { tool_input: input, tool_response: response } = payload;
  if (!isObject(input) || typeof input.command !== 'string' || !isObject(response)) return null;
  if (/\bTH_RAW\s*=\s*['"]?1/.test(input.command) || commandKind(input.command) !== 'test') return null;
  const { stdout, stderr } = response;
  if (typeof stdout !== 'string' || typeof stderr !== 'string') return null;
  // Partial, background, saved or structured results have meaning beyond their text.
  if (response.interrupted || response.isImage || response.backgroundTaskId || response.persistedOutputPath) return null;
  if (Array.isArray(response.structuredContent) && response.structuredContent.length) return null;
  if ((stdout + stderr).includes('\0')) return null;

  const shorter = { stdout: compact(stdout, 'passes'), stderr: compact(stderr, 'passes') };
  const separator = shorter.stdout === '' || shorter.stdout.endsWith('\n') ? '' : '\n';
  shorter.stdout += separator + note;
  const saved =
    Buffer.byteLength(stdout) + Buffer.byteLength(stderr) -
    Buffer.byteLength(shorter.stdout) - Buffer.byteLength(shorter.stderr);
  if (saved < minSavedBytes) return null;
  return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...response, ...shorter } } };
}

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= maxPayloadBytes) chunks.push(chunk);
  }
  if (size > maxPayloadBytes) return;
  const reply = handleHook(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  if (reply) process.stdout.write(JSON.stringify(reply));
}

// Any problem leaves the original result in place. A filter must never disturb the session.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => {});

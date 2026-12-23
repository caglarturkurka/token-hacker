import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

export function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'th-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    write(name: string, data: string | Buffer) {
      const path = join(dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
      return { path, project: 'P0' };
    },
  };
}

type Options = {
  id?: unknown;
  request?: unknown;
  usage?: unknown;
  content?: unknown;
  session?: string;
  agent?: string;
  model?: string;
};
export function record(options: Options = {}): string {
  return JSON.stringify({
    type: 'assistant',
    sessionId: options.session,
    agentId: options.agent,
    requestId: options.request,
    message: {
      id: 'id' in options ? options.id : 'm1',
      model: options.model ?? 'claude-test',
      content: options.content ?? [],
      usage: 'usage' in options ? options.usage : usage(10, 5),
    },
  });
}
export const usage = (input: unknown, output: unknown, write: unknown = 0, read: unknown = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
});
export const readCall = (path: string, id?: string, extra: object = {}) => ({
  type: 'tool_use',
  id,
  name: 'Read',
  input: { file_path: path, ...extra },
});
export const jsonl = (...rows: string[]) => rows.join('\n') + '\n';

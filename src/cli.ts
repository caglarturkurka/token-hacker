import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { once } from 'node:events';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compactStream } from './compact.ts';
import { analyze } from './core.ts';
import { dayFormatter } from './days.ts';
import { discover } from './discover.ts';
import { printJson, printText } from './present.ts';

const help = `demo    [report options except --path]
report  [--path <jsonl-or-directory>] [--json] [--tools] [--insights] [--by-day --timezone <zone>]
hook-config   print the optional Claude Code hook settings
compact <text-file> | --stdin  [--summarize-passes | --raw]

--tools             show how much text each tool returned
--timezone          IANA name such as UTC or Europe/Istanbul
--summarize-passes  replace runs of passing test lines, including their names, by a count
--raw               write the full input unchanged`;

/** The message is fixed text that never contains user input. */
class UsageError extends Error {}

/** Printed only. Installing it is always the user's own step. */
const hookConfig = (script: string) => ({
  hooks: {
    PostToolUse: [
      { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node', args: [script], timeout: 10 }] },
    ],
  },
});

async function writeOut(bytes: Buffer): Promise<void> {
  if (!process.stdout.write(bytes)) await once(process.stdout, 'drain');
}

async function runCompact(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { stdin: { type: 'boolean' }, raw: { type: 'boolean' }, 'summarize-passes': { type: 'boolean' } },
  });
  const [path] = positionals;
  if (positionals.length !== (values.stdin ? 0 : 1)) throw new UsageError('compact needs one text file or --stdin.');
  if (values.raw && values['summarize-passes']) throw new UsageError('Use either --raw or --summarize-passes.');
  const mode = values.raw ? 'raw' : values['summarize-passes'] ? 'passes' : 'repeats';
  let source: AsyncIterable<Buffer>;
  if (path === undefined) {
    if (process.stdin.isTTY) throw new UsageError('compact --stdin needs piped input.');
    source = process.stdin;
  } else {
    if (!(await lstat(path)).isFile()) throw new Error('unsupported input');
    source = createReadStream(path);
  }
  const { before, after, unchanged } = await compactStream(source, writeOut, mode);
  console.error(
    `UTF-8 bytes: ${before} -> ${after}${unchanged ? ` | Unchanged: ${unchanged}` : ''} | Token savings unknown`,
  );
}

async function runReport(args: string[], synthetic: boolean): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      path: { type: 'string', multiple: true },
      json: { type: 'boolean' },
      insights: { type: 'boolean' },
      tools: { type: 'boolean' },
      'by-day': { type: 'boolean' },
      timezone: { type: 'string' },
    },
  });
  const { path: paths = [], timezone } = values;
  if (paths.length > 1 || paths[0] === '' || (synthetic && paths.length)) throw new UsageError('Invalid --path.');
  if ((values['by-day'] === true) !== (timezone !== undefined))
    throw new UsageError('Use --by-day together with --timezone, for example UTC or Europe/Istanbul.');
  if (timezone !== undefined) {
    try {
      dayFormatter(timezone);
    } catch {
      throw new UsageError('Unknown time zone. Use an IANA name such as UTC or Europe/Istanbul.');
    }
  }
  const root = synthetic
    ? fileURLToPath(new URL('../examples/demo.jsonl', import.meta.url))
    : (paths[0] ?? join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'));

  const { files, discovery } = await discover(root);
  const report = await analyze(files, {
    discovery,
    insights: values.insights === true,
    tools: values.tools === true,
    ...(timezone === undefined ? {} : { timeZone: timezone }),
  });
  if (files.length > 0 && report.stats.unreadableFiles === files.length) throw new Error('no readable file');
  (values.json ? printJson : printText)(report, synthetic);
  if (!report.requests) process.exitCode = 2;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help') console.log(help);
  else if (command === 'compact') await runCompact(args);
  else if (command === 'demo' || command === 'report') await runReport(args, command === 'demo');
  else if (command === 'hook-config' && args.length === 0)
    console.log(JSON.stringify(hookConfig(fileURLToPath(new URL('./hook.ts', import.meta.url))), null, 2));
  else throw new UsageError('Unknown command.');
}

// A reader such as head may close the pipe early. That is not an error worth a stack trace.
process.stdout.on('error', (error: NodeJS.ErrnoException) => process.exit(error.code === 'EPIPE' ? 0 : 1));
// Other error details can contain paths, so only a fixed message is printed.
main().catch((error: unknown) => {
  const reason = error instanceof UsageError ? error.message : 'Check arguments, file access or input.';
  console.error(`${reason} Try npm run th -- --help`);
  process.exitCode = 1;
});

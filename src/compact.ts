// Lossy preview only. Keep warnings, errors, arbitrary output and stack traces intact.
const success = /^\s*(PASS |✓ |✔ |√ )/;
const suspicious = /(error|fail|warn|exception|timeout|timed out|fatal|panic|abort)/i;
// Colors are ignored for recognition only. Output lines keep their exact bytes.
const color = /\x1b\[[0-9;]*m/g;

function isPlainSuccess(line: string): boolean {
  const visible = line.replace(/\r$/, '').replace(color, '');
  // Other control characters can redraw the line, so its visible text is uncertain.
  return success.test(visible) && !suspicious.test(visible) && !/[\x00-\x08\x0b-\x1f\x7f]/.test(visible);
}

/**
 * repeats: collapse runs of three or more identical success lines.
 * passes: replace runs of three or more success lines, even with different names, by a count.
 */
export type Mode = 'repeats' | 'passes';

export function compact(s: string, mode: Mode = 'repeats'): string {
  const lines = s.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? '';
    const passes = mode === 'passes' && isPlainSuccess(line);
    let j = i + 1;
    while (j < lines.length && (passes ? isPlainSuccess(lines[j] ?? '') : lines[j] === line)) j++;
    const run = lines.slice(i, j);
    const ending = line.endsWith('\r') ? '\r' : '';
    const short = passes
      ? [`[${run.length} passing lines omitted]${ending}`]
      : [line, `[repeated ${run.length - 1} more times]${ending}`];
    const saves = Buffer.byteLength(short.join('\n')) < Buffer.byteLength(run.join('\n'));
    for (const kept of run.length >= 3 && saves && isPlainSuccess(line) ? short : run) out.push(kept);
    i = j;
  }
  return out.join('\n');
}

export const maxInputBytes = 8 * 1024 * 1024;
export const maxLineBytes = 1024 * 1024;
export type Unchanged = 'raw' | 'input over size limit' | 'line over size limit' | 'not UTF-8 text' | 'nothing to compact';

function longestLine(input: Buffer): number {
  let longest = 0;
  for (let start = 0; start <= input.length; ) {
    const newline = input.indexOf(0x0a, start);
    const end = newline === -1 ? input.length : newline;
    longest = Math.max(longest, end - start);
    start = end + 1;
  }
  return longest;
}

/** Returns the same bytes whenever the input is not certainly supported text. */
export function compactBytes(input: Buffer, mode: Mode = 'repeats'): { output: Buffer; unchanged: Unchanged | null } {
  const keep = (unchanged: Unchanged) => ({ output: input, unchanged });
  if (input.length > maxInputBytes) return keep('input over size limit');
  if (longestLine(input) > maxLineBytes) return keep('line over size limit');
  if (input.includes(0)) return keep('not UTF-8 text');
  let text: string;
  try {
    // ignoreBOM keeps a leading BOM in the text, so it is written back.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
  } catch {
    return keep('not UTF-8 text');
  }
  const result = compact(text, mode);
  return result === text ? keep('nothing to compact') : { output: Buffer.from(result), unchanged: null };
}

/**
 * Buffers up to the input limit, then compacts. Raw or larger input is passed through as it
 * arrives, so memory stays bounded and no byte is lost.
 */
export async function compactStream(
  source: AsyncIterable<Buffer>,
  write: (bytes: Buffer) => Promise<void>,
  mode: Mode | 'raw',
): Promise<{ before: number; after: number; unchanged: Unchanged | null }> {
  let held: Buffer[] = [];
  let before = 0;
  let passing = mode === 'raw';
  for await (const chunk of source) {
    before += chunk.length;
    if (!passing) {
      held.push(chunk);
      if (before <= maxInputBytes) continue;
      passing = true;
      for (const part of held) await write(part);
      held = [];
    } else await write(chunk);
  }
  if (mode === 'raw') return { before, after: before, unchanged: 'raw' };
  if (passing) return { before, after: before, unchanged: 'input over size limit' };
  const { output, unchanged } = compactBytes(Buffer.concat(held), mode);
  await write(output);
  return { before, after: output.length, unchanged };
}

export type Line =
  | { kind: 'line'; bytes: Buffer; terminated: boolean }
  | { kind: 'oversized' };

/** Splits on LF with bounded memory. A trailing CR is left for the parser (JSON whitespace). */
export async function* readLines(source: AsyncIterable<Buffer>, maxBytes: number): AsyncGenerator<Line> {
  let parts: Buffer[] = [];
  let size = 0;
  let skipping = false;
  for await (const chunk of source) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(0x0a, start);
      const piece = chunk.subarray(start, newline === -1 ? chunk.length : newline);
      start += piece.length + 1;
      if (!skipping) {
        size += piece.length;
        if (size > maxBytes) {
          yield { kind: 'oversized' };
          parts = [];
          skipping = true;
        } else parts.push(piece);
      }
      if (newline === -1) break;
      if (!skipping) yield { kind: 'line', bytes: Buffer.concat(parts, size), terminated: true };
      parts = [];
      size = 0;
      skipping = false;
    }
  }
  if (!skipping && size > 0) yield { kind: 'line', bytes: Buffer.concat(parts, size), terminated: false };
}

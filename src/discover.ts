import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultLimits, emptyDiscoveryStats } from './types.ts';
import type { DiscoveryStats, Limits, SourceFile } from './types.ts';

type ListDirectory = (path: string) => Promise<Dirent[]>;
const listDirectory: ListDirectory = path => readdir(path, { withFileTypes: true });
const isJsonl = (name: string) => name.toLowerCase().endsWith('.jsonl');

/**
 * Finds JSONL files below an explicit root. A bad root throws. Problems below the root are
 * counted so that one inaccessible folder does not hide the rest. Links are never followed.
 */
export async function discover(
  root: string,
  limits: Limits = defaultLimits,
  list: ListDirectory = listDirectory,
): Promise<{ files: SourceFile[]; discovery: DiscoveryStats }> {
  const files: SourceFile[] = [];
  const discovery = emptyDiscoveryStats();
  const info = await lstat(root);
  if (info.isFile() && isJsonl(root)) return { files: [{ path: root, project: 'P0' }], discovery };
  if (!info.isDirectory()) throw new Error('unsupported root');

  async function walk(directory: string, project: string, depth: number): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await list(directory);
    } catch (error) {
      if (depth === 0) throw error;
      discovery.unreadableDirectories++;
      return;
    }
    // Code unit order keeps project numbers independent of the machine locale.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    let index = 0;
    for (const entry of entries) {
      const child = join(directory, entry.name);
      if (entry.isSymbolicLink()) discovery.skippedLinks++;
      else if (entry.isDirectory()) {
        const label = depth === 0 ? `P${++index}` : project;
        if (depth >= limits.maxDepth) discovery.skippedByDepthLimit++;
        else await walk(child, label, depth + 1);
      } else if (entry.isFile() && isJsonl(entry.name)) {
        if (files.length >= limits.maxFiles) discovery.skippedByFileLimit++;
        else files.push({ path: child, project });
      }
    }
  }
  await walk(root, 'P0', 0);
  return { files, discovery };
}

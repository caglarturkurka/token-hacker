export type CommandKind = 'test' | 'git' | 'install' | 'build' | 'other';

const manager = String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd)?`;
const flags = String.raw`(?:\s+-[\w-]+)*`;
const launcher = String.raw`(?:(?:npx|bunx|${manager}\s+exec|yarn|pnpm)(?:\.cmd)?${flags}\s+)?`;
const kinds: [CommandKind, RegExp][] = [
  ['test', new RegExp(String.raw`^${manager}${flags}(?:\s+run)?${flags}\s+(?:test|t)(?::[\w:-]+)?(?=\s|$)`)],
  ['test', new RegExp(String.raw`^${launcher}(?:vitest|jest|mocha|ava|playwright\s+test)(?=\s|$)`)],
  ['test', /^(?:node|tsx)(?:\s+--[\w-]+)*\s+--test(?=\s|$)/],
  ['git', /^git(?=\s|$)/],
  ['install', new RegExp(String.raw`^${manager}\s+(?:install|i|ci|add)(?=\s|$)`)],
  ['build', new RegExp(String.raw`^${manager}(?:\s+run)?${flags}\s+(?:build|lint|typecheck)(?::[\w:-]+)?(?=\s|$)`)],
  ['build', new RegExp(String.raw`^${launcher}(?:tsc|eslint|vite\s+build)(?=\s|$)`)],
];
/** Steps that add no meaningful output of their own. */
const neutral = /^(?:cd|export|set|tail|head)(?=\s|$)|^\$env:\w+\s*=\s*\S+$|^\w+=\S*$/;

/**
 * Classifies a shell command without running it. Every step must be known and of one kind,
 * otherwise the answer is "other". Quoted separators also end up there, which is the safe side.
 */
export function commandKind(command: string): CommandKind {
  if (command.length > 10_000 || /[`]|\$\(|<</.test(command)) return 'other';
  const found = new Set<CommandKind>();
  for (const part of command.replace(/\d?>&\d/g, '').split(/&&|\|\||[;|\n&]/)) {
    const step = part.trim();
    if (!step || neutral.test(step)) continue;
    const bare = step.replace(/^(?:\w+=\S*\s+)+/, '');
    found.add(kinds.find(([, pattern]) => pattern.test(bare))?.[0] ?? 'other');
  }
  const [kind] = found;
  return found.size === 1 && kind ? kind : 'other';
}

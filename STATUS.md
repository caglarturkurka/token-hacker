# Status
00 | Done. Local prototype: JSONL reports, repeated Read signals, demo and file-based output preview.
01 | Done 2026-12-23 on Windows 11, Node 24.18.1, TypeScript 7.1.2. Synthetic inputs only.
   | Passed: npm test (30), npm run typecheck, npm run demo (640 tokens), npm run --silent th -- report --path examples --json.
   | Failure found and fixed: typecheck flagged a possibly undefined total in test.ts.
   | Open: real account comparison with /usage, Linux and macOS runs. Unreadable folders are tested with an injected error, not real ACLs.
02 | Done 2026-12-23. report --by-day --timezone <zone> and --insights (repeated reads with reasons, failure loops, retries).
   | Open: context compaction and edits made outside recorded tools are not detected. Real log shapes for tool results are unverified.
03 | Done 2026-12-23. compact --stdin and --raw, fail-open on uncertain input, exact bytes kept.
   | Passed: npm test (56), npm run typecheck, demo with all options, report --path examples --json, pipes and exit codes in PowerShell 7.7.1 and Git Bash.
   | Failure found and fixed: one test used lines shorter than the marker. The filter now decides per run, so a marker never adds bytes.
   | Changed: compact on a file over 8 MiB now passes it through instead of failing.
   | Added at user request: compact --summarize-passes. Own test output 4068 -> 1228 bytes, default mode 0 bytes saved. npm test (58) and typecheck passed.
   | Not run: Windows PowerShell 5.1, Linux, macOS.
   | Added at user request 2026-12-23: report --tools (result bytes per tool) and an opt-in PostToolUse hook (src/hook.ts, hook-config).
   | Passed: npm test (66), npm run typecheck, demo --tools. Failure found and fixed: exponential regex backtracking in command detection.
   | Open: hook not verified in a live Claude Code session. Failing test runs cannot be shortened by a PostToolUse hook.
04 | Next. prompts/04-watch.md
Not available: API, pricing, token savings.

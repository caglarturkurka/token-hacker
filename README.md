# AI Token Hacker

[Türkçe](README.tr.md)

A local command line tool that shows where Claude Code tokens go, points out work that may have been repeated, and shortens test output before you hand it to an AI assistant.

It runs entirely on your machine: no network access, no API key, no telemetry and no runtime dependencies. Reports never contain prompts, file paths or command text.

> Early prototype, not affiliated with Anthropic. Developed and tested on Windows 11 with synthetic data only. Linux, macOS and real transcripts have not been verified yet.

## Quick start

Requires Node.js 24.12 or newer. No `npm install` is needed to run it.

```sh
git clone https://github.com/caglarturkurka/token-hacker.git
cd token-hacker
npm run demo
```

In Windows PowerShell, use `npm.cmd` if script execution is blocked.

## Measure usage

```sh
npm run report
npm run th -- report --path path/to/session.jsonl
npm run th -- report --by-day --timezone Europe/Istanbul
npm run --silent th -- report --json
```

Without `--path`, the report reads the `projects` folder in `CLAUDE_CONFIG_DIR` or `~/.claude`. Copied and split records are counted once. `Coverage` tells you whether any data had to be skipped, and why.

Totals include cache reads and writes. They are not a bill, a quota or a context size.

## See which tools return the most text

```sh
npm run th -- report --tools
```

Shows calls and result sizes per tool, with shell commands split into test, git, install, build and other. Sizes are bytes of text, not tokens. Unknown and MCP tool names are grouped so they are never shown.

## Find repeated work

```sh
npm run th -- report --insights
```

- **Repeated reads:** the same file range read again in the same session, with a reason and a confidence level. Edits in between reset the count.
- **Failure loops:** the same tool returning the same error three times within 20 calls. Retries and recoveries are counted separately.

These are hints to look into, not a number of wasted tokens.

## Shorten test output

```sh
npm test | npm run --silent th -- compact --stdin --summarize-passes
npm run --silent th -- compact test.log
npm run --silent th -- compact test.log --raw
```

| Mode | Effect |
| --- | --- |
| default | Collapses three or more identical, consecutive passing lines |
| `--summarize-passes` | Replaces three or more consecutive passing lines by a count, dropping their names |
| `--raw` | Writes the full input unchanged |

Errors, warnings, stack traces, summaries and unrecognized lines are kept. Binary data, invalid UTF-8 and very large input pass through unchanged. Passing lines are recognized by `PASS`, `✓`, `✔` or `√`.

On this project's own test output, `--summarize-passes` went from 4068 to 1228 bytes, while the default mode saved nothing because every test name is unique. Bytes are not tokens, and your results will differ.

`compact` exits with 0 even when the tests failed. To keep the test exit code in Bash, run `set -o pipefail` first. In PowerShell 7.4+:

```powershell
npm.cmd test > test.log; $code = $LASTEXITCODE
npm.cmd run --silent th -- compact test.log --summarize-passes
exit $code
```

## Optional Claude Code hook

The hook shortens passing test lines automatically before Claude sees them. Nothing is installed for you. Print the settings, then merge them into `~/.claude/settings.json` (all projects) or a project's `.claude/settings.local.json`:

```sh
npm run --silent th -- hook-config
```

- It only acts on recognized test commands such as `npm test`, `vitest`, `jest` or `node --test`, and only when at least 200 bytes are saved.
- It never changes the command, its exit code or its permissions. If anything is unclear, Claude gets the original output.
- For the full output, use `TH_RAW=1 npm test` in Bash or `$env:TH_RAW=1; npm test` in PowerShell.
- **It does not shorten failing test runs.** Claude Code only lets hooks replace the output of successful commands.
- It starts Node after every shell command, which took about 0.3 seconds on the development machine.
- It follows the [documented hook format](https://code.claude.com/docs/en/hooks) and is tested with synthetic payloads. It has not been verified in a live session yet.

To remove it, delete the entry from your settings.

## Exit codes

`0` success, `1` invalid arguments or file error, `2` no usable requests found.

## Development

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

Use synthetic fixtures only. Never commit real transcripts. The transcript format is not an official contract and may change. See [SPEC.md](SPEC.md) for the product principles and [STATUS.md](STATUS.md) for progress and open issues.

## License

[MIT](LICENSE)

# İlk mesaj
Read CLAUDE.md, README.md, SPEC.md, STATUS.md and prompts/01-audit.md. Act as principal engineer for AI Token Hacker. Inspect the starter and run npm test and npm run demo. Implement Phase 01 now, verify it and update STATUS.md. Use synthetic inputs only. Do not open my real Claude history or modify other projects. Report in Turkish.

# Sonraki aşamalar
Her satırı ayrı bir oturumda kullan. Önce önceki aşamanın testlerini incele.

- Read CLAUDE.md, SPEC.md, STATUS.md and prompts/02-insights.md. Implement phase 02 only and verify.
- Read CLAUDE.md, SPEC.md, STATUS.md and prompts/03-filter.md. Implement phase 03 only and verify.
- Read CLAUDE.md, SPEC.md, STATUS.md and prompts/04-watch.md. Implement phase 04 only and verify.
- Read CLAUDE.md, SPEC.md, STATUS.md and prompts/05-evaluate.md. Implement phase 05 only and verify.

# Bağımsız inceleme
Review only the latest implementation against SPEC.md and its phase prompt. Do not edit files. Use synthetic fixtures. Reproduce duplicate counting, privacy leaks, hidden errors, misleading claims and Windows issues where possible. Rank findings by severity with file, line and smallest fix. Report in Turkish.

# Devam
Read CLAUDE.md, SPEC.md and STATUS.md. Resume the incomplete phase only. Reproduce confirmed defects with failing tests. Fix and rerun the suite, update STATUS.md and list remaining gaps in Turkish.

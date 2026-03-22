# Convention Adapters

This project now ships a lightweight convention layer for `memory.pack_context`. It scans common repo instruction files and turns them into `convention` candidates that can be mixed with memory, session, and graph context.

## When it applies

- Convention candidates are included for `project` and `session` scope requests.
- Convention candidates are not injected for `global` scope requests.
- The MCP server uses its current working directory as the default project root.

## Recognized files

- `CLAUDE.md`
- `AGENTS.md`
- `CODEX.md`
- `PROJECT_CONTEXT.md`
- `SESSION_CONTEXT.md`
- `AGENT.md`
- `memory.md`
- `.github/copilot-instructions.md`
- `.cursorrules`
- `.clinerules`
- `.windsurfrules`
- `.cursor/rules/*.mdc`

## Parsing behavior

- Markdown files are split by heading section using the shared markdown parser.
- Plaintext rule files are split by blank lines and bullet-list entries.
- Identical instructions across multiple files are deduplicated and keep merged provenance.
- High-signal constraints and policy rules are allowed into the pack even when the query match is weak.

## Classification

Convention chunks are tagged into lightweight kinds:

- `constraint`
- `policy`
- `workflow`
- `preference`
- `context`
- `reference`

Priority is derived from rule language:

- `high`: strong directives such as `must`, `never`, `always`, `required`
- `medium`: workflows and explicit preferences
- `low`: background or reference context

## Practical usage

Use `memory.pack_context` with `project` or `session` scope so repo instructions can be injected automatically:

```json
{
  "query": "what are the auth testing rules for this repo?",
  "taskType": "bug_fix",
  "tokenBudget": 1200,
  "scope": {
    "level": "project",
    "projectId": "my-repo"
  }
}
```

Look for `sourceType: "convention"` in the packed items and `sourceBreakdown.convention` in the metadata.

## Current limits

- The adapter layer is intentionally lightweight and does not yet parse JSON settings files such as `.claude/settings.json`.
- It focuses on common agent/rules files instead of arbitrary repo docs.
- There is not yet a dedicated `memory.inspect` convention view; use `memory.pack_context` and `memory.stats` for now.

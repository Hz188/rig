# agy-conv-rotate

A zero-dependency CLI for rotating reused conversations (`--reuse-conversation`) in Antigravity scheduled automations on a configurable cadence.

## Why

Antigravity scheduled automations with `--reuse-conversation` keep appending to the latest **unarchived** conversation forever. Removing `--reuse-conversation` spawns a brand-new conversation every single run (too noisy for daily jobs).

`agy-conv-rotate` bridges the gap: each automation calls `agy-conv-rotate run --task <task-id>` at the end of its run. When the configured period completes (`weekly`, `monthly`, or `<N>d` such as `10d`), it archives the current conversation via the local `ConversationService/UpdateConversation` API so the next scheduled run automatically starts a fresh conversation.

## Layout

```text
tools/agy-conv-rotate/
├── agy-conv-rotate           # Executable Python 3 CLI (stdlib only)
├── conv-rotate.example.json  # Sanitized config template
└── README.md
```

## Install

```bash
chmod +x agy-conv-rotate
mkdir -p ~/.local/bin ~/.gemini/config
ln -sf "$(pwd)/agy-conv-rotate" ~/.local/bin/agy-conv-rotate
cp -n conv-rotate.example.json ~/.gemini/config/conv-rotate.json
```

## Supported Cadences

| Cadence | Behavior | Auto-Title Format (when `title_prefix` is set) |
| :--- | :--- | :--- |
| `weekly` | One conversation per ISO week; archives on the final run of the week (or after a missed-week rollover) | `<Prefix> · 2026-12-28~01-03 (W53)` |
| `monthly` | One conversation per calendar month; supports `--run-interval-days 7` for weekly jobs so the final Friday archives cleanly | `<Prefix> · 2026-12` |
| `<N>d` (e.g. `3d`, `7d`, `10d`, `14d`, `30d`) | Fixed N-day rolling window based on conversation creation date | `<Prefix> · 2026-12-28~01-06 (10d)` |
| `off` | Pause auto-archiving without editing any `sidecar.json` | `<Prefix> · 2026-12-28` |

## Usage

```bash
# View configured tasks and cadences
agy-conv-rotate status

# Change a task's cadence at any time (no sidecar.json edit needed)
agy-conv-rotate set daily-radar 10d --title-prefix "Daily Radar"
agy-conv-rotate set weekly-review monthly --run-interval-days 7

# Dry-run evaluation against the active conversation
agy-conv-rotate run --task daily-radar --dry-run --json

# Force-archive the active conversation now so the next run opens a fresh one
agy-conv-rotate run --task daily-radar --force

# Remove a task from config
agy-conv-rotate remove daily-radar
```

## Wiring into an Antigravity Scheduled Automation

1. Keep `"--reuse-conversation"` in the automation's `sidecar.json`.
2. Add least-privilege permission for the installed binary:
   ```json
   "command(/Users/<you>/.local/bin/agy-conv-rotate)"
   ```
3. Add a final step in the automation prompt:
   ```text
   Run `/Users/<you>/.local/bin/agy-conv-rotate run --task <task-id>` to apply period-based conversation rotation.
   ```

## Environment Variables

Provided automatically by Antigravity inside agent shell sessions:

- `ANTIGRAVITY_CONVERSATION_ID` — active conversation ID
- `ANTIGRAVITY_CSRF_TOKEN` — local Language Server CSRF token
- `ANTIGRAVITY_LS_ADDRESS` — local Language Server address (default `localhost:5387`)
- `AGY_CONV_ROTATE_CONFIG` — optional override for `~/.gemini/config/conv-rotate.json`

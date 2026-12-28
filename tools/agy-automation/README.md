# agy-automation

A zero-dependency CLI toolkit for inspecting and managing Antigravity scheduled automations (`~/.gemini/config/sidecars/`).

## Features

1. **`agy-automation ls`** — List scheduled automations with their cron schedule, `--reuse-conversation` flag, configured rotation policy, and live enabled/running state (via local Language Server `GetSidecars` RPC when available).
2. **`agy-automation status / set / remove / run`** — Period-based conversation rotation & auto-titling for automations running with `--reuse-conversation`. Archives the active thread via `ConversationService/UpdateConversation` when a period finishes so the next scheduled run opens a fresh conversation automatically.

## Layout

```text
tools/agy-automation/
├── agy-automation               # Executable Python 3 CLI (stdlib only)
├── agy-automation.example.json  # Sanitized rotation config template
└── README.md
```

## Install

```bash
chmod +x agy-automation
mkdir -p ~/.local/bin ~/.gemini/config
ln -sf "$(pwd)/agy-automation" ~/.local/bin/agy-automation
cp -n agy-automation.example.json ~/.gemini/config/agy-automation.json
```

## Usage

### List Automations

```bash
agy-automation ls          # Scheduled automations table
agy-automation ls --all    # Include non-scheduled/plugin sidecars
agy-automation ls --json   # Machine-readable JSON
```

### Manage Conversation Rotation

| Cadence | Behavior | Auto-Title Format (when `title_prefix` is set) |
| :--- | :--- | :--- |
| `weekly` | One conversation per ISO week; archives on the final run of the week (or after a missed-week rollover) | `<Prefix> · 2026-12-28~01-03 (W53)` |
| `monthly` | One conversation per calendar month; supports `--run-interval-days 7` for weekly jobs so the final Friday archives cleanly | `<Prefix> · 2026-12` |
| `<N>d` (e.g. `3d`, `7d`, `10d`, `14d`, `30d`) | Fixed N-day rolling window based on conversation creation date | `<Prefix> · 2026-12-28~01-06 (10d)` |
| `off` | Pause auto-archiving without editing any `sidecar.json` | `<Prefix> · 2026-12-28` |

```bash
# View configured rotation policies (with stable #0, #1, ... indices)
agy-automation status

# Change a task's cadence using its index, unique substring, or full ID
agy-automation set 1 10d                                 # by index from `ls` / `status`
agy-automation set radar 10d --title-prefix "Daily Radar" # by unique substring
agy-automation set weekly-review monthly --run-interval-days 7

# Dry-run evaluation against the active conversation
agy-automation run 1 --dry-run --json

# Force-archive the active conversation now so the next run opens a fresh one
agy-automation run 1 --force

# Remove a task from config
agy-automation remove 1
```

## Wiring into an Antigravity Scheduled Automation

1. Keep `"--reuse-conversation"` in the automation's `sidecar.json`.
2. Add least-privilege permission for the installed binary:
   ```json
   "command(/Users/<you>/.local/bin/agy-automation)"
   ```
3. Add a final step in the automation prompt:
   ```text
   Run `/Users/<you>/.local/bin/agy-automation run --task <task-id>` to apply period-based conversation rotation.
   ```

## Environment Variables

Provided automatically by Antigravity inside agent shell sessions:

- `ANTIGRAVITY_CONVERSATION_ID` — active conversation ID
- `ANTIGRAVITY_CSRF_TOKEN` — local Language Server CSRF token
- `ANTIGRAVITY_LS_ADDRESS` — local Language Server address (default `localhost:5387`)
- `AGY_AUTOMATION_CONFIG` — optional override for `~/.gemini/config/agy-automation.json`
- `AGY_SIDECARS_DIR` — optional override for `~/.gemini/config/sidecars`

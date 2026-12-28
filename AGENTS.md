# AGENTS.md — Repository Conventions for `rig`

This repository (`rig`) is a public personal workbench for developer configs and self-contained mini productivity tools. Follow these rules whenever adding or editing files here.

## 1. Directory Boundaries (`config/` vs Top-Level `<tool-name>/`)

- **`config/<app>/` — Configurations & Glue Only**
  - Store configs, themes, keymaps, layouts, launchd templates, and lifecycle hooks for **existing third-party applications** (e.g., `nvim`, `starship`, `herdr`, `hammerspoon`, `antigravity/hooks`).
  - Do **not** place standalone self-developed CLI tools inside `config/`.

- **`<tool-name>/` — Flat Top-Level Self-Contained Mini Tools**
  - Keep standalone utilities and productivity CLIs developed in-house flat at the repository root (no extra `tools/` wrapper directory), e.g., `agy-automation/`.
  - Every `<tool-name>/` directory **must be self-contained**:
    1. Its own `README.md` (purpose, install command such as symlinking into `~/.local/bin/`, usage, and env/config notes).
    2. Executable entrypoint(s) and source files with minimal or zero external dependencies where practical.
    3. A sanitized `*.example.json` / template config when the tool reads machine-local state (never commit personal runtime configs or state files).
    4. Use `$HOME` / `Path.home()` instead of hardcoded usernames or local home paths.

## 2. Public Repo Hygiene & Security

- This repository is **public**. Never commit corporate domains, internal IPs, private hostnames, personal usernames/paths, API keys, OAuth/JWT tokens, or private task lists.
- Before committing or pushing, run the leak guard:
  ```bash
  python3 ~/.gemini/config/hooks/rig_leak_guard.py --check ~/Desktop/rig
  ```

## 3. Commit Message Format

Follow `[folder/subfolder] concise summary`:
- `[config/herdr] refine pane keybindings`
- `[agy-automation] add scheduled automation CLI (ls + conversation rotation)`

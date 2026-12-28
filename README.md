# rig

My personal dev rig — tooling, configs, hooks, and small utilities crafted to keep daily work smooth and fast.

## Why "rig"?

A *rig* is a tuned set of gear built to fit the person using it. This repository started as `experiments` (inspired by [bigwhite/experiments](https://github.com/bigwhite/experiments)), briefly became `workflows`, and settled on **`rig`** to reflect what it actually is: an evolving personal workbench of sharp, reusable tools.

## Repository Layout

- **`config/<app>/`** — Sanitized configurations, themes, keymaps, and lifecycle hooks for existing tools (`nvim`, `starship`, `herdr`, `hammerspoon`, `antigravity`, `heptabase-bridge`).
- **`<tool-name>/`** — Flat top-level directories for self-contained mini utilities and productivity CLIs developed here (e.g., `agy-automation/`). Each directory includes its own `README.md`, source, and sanitized example config, ready to symlink/install into `~/.local/bin/`.

See [AGENTS.md](AGENTS.md) for contribution and hygiene rules followed by coding agents.

## Repo SOP

format commit message

- [folder/subfolder] things you do here.
  - eg: [algorithms/leetcode] finish problem No.1 tow-sum.

- clone cmd:
  - `git clone this repo`
  - `git submodule update --init --recursive`

## Thanks

Inspired by [bigwhite/experiments](https://github.com/bigwhite/experiments), thanks!

# AGENTS.md — `rig` 仓库协作规范

本仓库（`rig`）是**公开仓库**，用于统一管理个人开发配置与自研轻量效率工具。任何 Coding Agent 在本仓库新增、修改或重组文件时，必须遵守以下约定。

## 1. 一阶可达平铺原则（禁止多层嵌套）

- **全部一级平铺**：无论是外部工具配置（如 `herdr/`、`hammerspoon/`、`antigravity/`、`nvim/`、`starship/`、`heptabase-bridge/`），还是自研独立 mini 工具（如 `agy-automation/`），**一律直接作为仓库根目录的一级子目录**，禁止再套 `config/`、`tools/` 等多余中间目录。
- **自研 mini 工具必须自包含**：每个 `<tool-name>/` 目录应尽量零第三方依赖，且内部自带：
  1. 中文 `README.md`（定位、安装/软链到 `~/.local/bin/` 的命令、常用示例、环境变量说明）；
  2. 可执行入口与源码；
  3. 脱敏示例配置（如 `*.example.json`，严禁提交含个人任务名/路径的本机运行态配置）。
- **路径可移植**：代码与脚本中一律用 `$HOME` / `Path.home()`，禁止硬编码本机用户名或绝对家目录路径。

## 2. 文档与 README 强制规范

- **每个一级目录必带 `README.md`**：无论是外部工具配置目录还是自研小工具目录，**仓库根目录下的每一个一级子目录都必须自带一份独立 `README.md`**，清晰说明：目录定位（干什么用的）、核心文件清单、安装/部署方式及占位符或环境变量说明。
- **统一中文表达**：仓库内所有 `README.md` 与规范文档一律使用**简洁、结构化的简体中文**，专业术语（如 CLI、Hook、Cron、RPC、LaunchAgent、SSH `RemoteForward`）保留英文，拒绝空洞套话。

## 3. 公网防泄漏红线

- 本仓库为公开仓库，**严禁提交**公司内部域名、私网 IP、内部机器名、个人用户名/本机路径、API Key、OAuth/JWT Token、私钥或个人隐私清单。
- 每次 `git commit` / `git push` 前，必须运行防泄漏守卫自检：
  ```bash
  python3 ~/.gemini/config/hooks/rig_leak_guard.py --check ~/Desktop/rig
  ```

## 4. Commit 规范

统一采用 `[目录名] 简明变更说明` 格式：

- `[agy-automation] 新增 ls 子命令与编号选择器`
- `[herdr] 调整远程文件树快捷键`
- `[repo] 铺平仓库一级目录并统一中文文档`

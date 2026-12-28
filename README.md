# rig

个人开发工作台仓库 —— 集中存放日常打磨的**环境配置、生命周期 Hook 与自研轻量效率工具**。

## 为什么叫 `rig`？

*Rig* 指一套按个人顺手习惯调校好的装备。这个仓库最初叫 `experiments`（受 [bigwhite/experiments](https://github.com/bigwhite/experiments) 启发），后来短暂叫过 `workflows`，最终定名 **`rig`**，回归它的本质：持续演进的个人趁手工具与配置集合。

## 目录结构（一阶可达，拒绝深嵌套）

遵循**一阶可达性原则**，所有外部工具配置与自研小工具全部直接平铺在仓库根目录，零多余中间层（不套 `config/` 或 `tools/`）：

| 目录 | 类型 | 说明 |
| :--- | :--- | :--- |
| [agy-automation/](agy-automation/) | 自研工具 | Antigravity 定时自动化 CLI：任务列表巡检（`ls`）、会话周期自动归档与日期窗口标题 |
| [antigravity/](antigravity/) | 生命周期 Hook | `validate_svg.py`（SVG 语法守卫）与 `rig_leak_guard.py`（公网仓库防泄漏守卫） |
| [herdr/](herdr/) | 工具配置 | Herdr 远程开发终端 Mods、布局、快捷键与主题（含 macOS 环境恢复指引） |
| [hammerspoon/](hammerspoon/) | 工具配置 | macOS 输入法自动切换（按 App 与终端 Agent 状态）及远程路径 IDE 直达脚本 |
| [heptabase-bridge/](heptabase-bridge/) | 工具配置 | macOS 本地 Heptabase HTTP 桥接守护进程与 SSH `RemoteForward` 远程客户端 |
| [nvim/](nvim/) | 工具配置 | Neovim 配置（`init.lua`、`lua/`、`lazy-lock.json`） |
| [starship/](starship/) | 工具配置 | Starship 终端提示符配置 |

仓库规范与 Agent 协作约束见 [AGENTS.md](AGENTS.md)。

## Commit 规范

使用 `[目录名] 变更摘要` 格式：

- `[agy-automation] 支持按编号和唯一子串选择任务`
- `[herdr] 优化远程文件树右键菜单`

## 致谢

灵感来自 [bigwhite/experiments](https://github.com/bigwhite/experiments)，感谢！

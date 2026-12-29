# agy-automation

面向 Antigravity 定时自动化（`~/.gemini/config/sidecars/`）的零依赖 CLI 工具集。

## 核心能力

双路线协同（**CLI 给 Agent 定时调用，主界面左侧导航栏独立页面给人工巡检与一键运维**，共享 `~/.gemini/config/agy-automation.json` 配置与 `~/.gemini/config/agy-automation-state.json` 运行账本）：

1. **`agy-automation ls` / `agy-automation model`**：一眼列出所有定时自动化任务，展示编号 `#`、启用状态、实时运行状态、**执行模型（`MODEL`）**、Cron 调度、`--reuse-conversation` 状态及会话轮换策略；支持用 `agy-automation model <task> <model|default>` 快捷查看或切换 `sidecar.json` 中的 `--model` 参数。
2. **`agy-automation status / set / remove / run`**：为开启 `--reuse-conversation` 的定时任务提供**按周期自动归档 + 自动打日期窗口标题 + 自动记账**能力。每次运行自动将时间戳、活跃会话 ID/标题、存活天数与最近 10 次记录写入 `agy-automation-state.json`；当命中归档条件且目标为正在运行中的当前会话时，自动通过脱离会话组的后台守护进程轮询 `GetConversation` 等待本轮回复完全结束（`RUN_STATE_IDLE` 稳定后）再执行归档，避免半路中断当前 Agent 执行（如需强行立刻同步归档可加 `--immediate`）。
3. **Antigravity 主界面独立插件页（`mcp-app/`，`global` 一阶入口，Master-Detail 双栏工作台）**：
   - 左侧清爽任务列表（状态点 + 模型短标签 + 调度摘要 + 2px 周期进度条，支持 `↑/↓` 切换）；顶部极简概览与「全局设置」弹窗；
   - 右侧 Inspector 三段式分层：**「轮换策略」**（**执行模型快捷切换** + 归档周期 + 实时标题预览 + 高级选项 + 统一显式保存与 `⌘S`）、**「运行账本」**（最近 10 次记录 + 原因码中文语义化 + 点击复制会话 ID）、**「配置与权限」**（健康检查告警 + 一键复制 `dry-run` / `--force` 命令 + 权限白名单 + 右侧分栏高亮查看 `sidecar.json`）。

## 目录结构

```text
agy-automation/
├── agy-automation               # Python 3 可执行 CLI（仅标准库，零外部依赖）
├── agy-automation.example.json  # 脱敏轮换配置模板
├── mcp-app/                     # Antigravity MCP App 插件（主界面左侧导航栏 global 独立页面）
│   ├── plugin.json              # 插件清单
│   ├── mcp_config.json          # MCP Server 注册配置
│   ├── assets/logo.svg          # 侧边栏与插件图标
│   ├── bin/mcp-server.py        # 零依赖 Python 3 stdio MCP Server
│   ├── ui-src/                  # 前端源码（@modelcontextprotocol/ext-apps）
│   ├── build.sh                 # 打包单文件 dist/app.html（供 MCP 资源加载）
│   └── install.sh               # 自动打包并软链安装到 ~/.gemini/config/plugins/agy-automation/
└── README.md
```

## 安装

### 1. 安装 CLI

```bash
chmod +x agy-automation
mkdir -p ~/.local/bin ~/.gemini/config
ln -sf "$(pwd)/agy-automation" ~/.local/bin/agy-automation
cp -n agy-automation.example.json ~/.gemini/config/agy-automation.json
```

### 2. 安装 Antigravity 主界面可视化 UI 插件（`global`）

```bash
chmod +x mcp-app/install.sh mcp-app/build.sh mcp-app/bin/mcp-server.py
bash mcp-app/install.sh
```

安装后 Antigravity 会自动发现 `agy-automation` 插件，在主界面左侧导航栏直接展示 **「Automations 轮换」** 一阶入口（点击即全屏打开，无需先进入会话再开右侧栏，和 CLI 共享同一份 `~/.gemini/config/agy-automation.json`，点击即实时写盘保存）。如需修改前端源码，编辑 `mcp-app/ui-src/` 后执行 `bash mcp-app/build.sh` 重新打包即可。

## 支持的轮换周期

| 周期配置 | 行为说明 | 自动标题格式（配置 `title_prefix` 时） |
| :--- | :--- | :--- |
| `weekly` | 按 ISO 自然周轮换：周期最后一次运行（或跨周休眠补跑）自动归档 | `<前缀> · 2026-12-28~01-03 (W53)` |
| `monthly` | 按自然月轮换；配合 `--run-interval-days 7` 适配每周任务，在当月最后一个周五自动归档 | `<前缀> · 2026-12` |
| `<N>d`（如 `3d`、`7d`、`10d`、`14d`、`30d`） | 按会话创建日期起算的固定 N 天窗口轮换 | `<前缀> · 2026-12-28~01-06 (10d)` |
| `off` | 暂停自动归档（无需修改任何 `sidecar.json`） | `<前缀> · 2026-12-28` |

## 常用命令

### 1. 查看自动化任务与轮换策略

```bash
agy-automation ls          # 列出所有定时自动化（带 0, 1, 2... 稳定编号）
agy-automation ls --all    # 包含非定时/内置 sidecar
agy-automation ls --json   # 输出 JSON
agy-automation status      # 查看已配置的轮换策略
```

### 2. 修改周期或手动触发（支持编号、唯一子串或完整 ID）

`set` / `remove` / `run` 均支持用 `ls` 显示的编号（`0`、`#1`、`@1`）、唯一子串（如 `radar`、`inbox`）或完整任务 ID 指定目标：

```bash
# 一键修改周期（无需编辑 sidecar.json 或重新审批权限）
agy-automation set 1 10d                                  # 按编号
agy-automation set radar 10d --title-prefix "Daily Radar" # 按唯一子串
agy-automation set weekly-review monthly --run-interval-days 7

# 试跑检查（不实际调用 UpdateConversation）
agy-automation run 1 --dry-run --json

# 立即强制归档当前会话，使下一次定时触发新开会话
agy-automation run 1 --force

# 查看或切换某条定时任务的执行模型（写回 sidecar.json 的 --model 参数）
agy-automation model 0                          # 查看当前模型
agy-automation model radar gemini-4-neon-high   # 切换到指定模型 ID
agy-automation model inbox default              # 清空 --model，恢复默认 flash

# 移除某条任务的轮换策略
agy-automation remove 1
```

## 接入 Antigravity 定时自动化

1. 在 `sidecar.json` 中保留 `"--reuse-conversation"`。
2. 放行这一条最小权限终端命令（UI 与 JSON 二选一，两者读写同一份配置）：
   - **UI 操作（推荐）**：打开该自动化详情 → **终端命令** → 点击**添加** → 选择**允许** → 填入 `/Users/<you>/.local/bin/agy-automation`。
   - **或手改 `sidecar.json`**：在 `agent_permissions.access_grants` 中加入：
     ```json
     "command(/Users/<you>/.local/bin/agy-automation)"
     ```
3. 在自动化 Prompt 末尾加入一步（自动化脚本内建议使用完整 `<task-id>`，避免新增任务时编号顺移）：
   ```text
   执行 `/Users/<you>/.local/bin/agy-automation run --task <task-id>` 按配置周期维护会话标题并在周期结束时自动归档。
   ```

## 环境变量

在 Antigravity Agent 会话中自动注入：

- `ANTIGRAVITY_CONVERSATION_ID`：当前会话 ID
- `ANTIGRAVITY_CSRF_TOKEN`：本地 Language Server CSRF Token
- `ANTIGRAVITY_LS_ADDRESS`：本地 Language Server 地址（默认 `localhost:5387`）
- `AGY_AUTOMATION_CONFIG`：可选，覆盖默认配置文件路径 `~/.gemini/config/agy-automation.json`
- `AGY_SIDECARS_DIR`：可选，覆盖默认 sidecar 目录 `~/.gemini/config/sidecars`

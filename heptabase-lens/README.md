# heptabase-lens（卡片库透视）

面向 Heptabase 本地 CLI（`heptabase`）的**严格只读** Antigravity MCP App 插件，提供可视化个人知识驾驶舱与按 PKM 体系分桶的「以新带旧」检索能力。

## 核心能力

- **零写副作用**：对 Heptabase 空间 100% 只读（绝不执行删除、移动、打标或修改），仅维护插件自身的本机规则配置与元数据快照缓存。
- **双入口自适应 UI**：同时注册 `aux_pane`（会话右侧栏）与 `global`（主界面左侧导航全屏页）：
  - 在**会话右侧栏**支持多选卡片后一键「附为对话上下文（`updateModelContext`）」或「发给 Agent 处理（`sendMessage`）」；
  - 在**全屏页**自动切换为宽屏巡检与一键复制卡片清单 / `@mention`。
- **五大定制视角（每日雷达优先）**：
  1. **📡 每日雷达（默认首页）**：自动解析近期 Journal 中的雷达小节（支持通过 `radar_section_headings` 自定义标题），按日期倒序聚合所有论文/工程博客条目；点开抽屉可本地拉取 arXiv API 摘要或 `firecrawl-local` 原文速览、自动匹配/深搜卡片库关联旧卡，并一键装配 `deep-learn-workflow` 指令发起深度带学；学习状态（未读 / 带学中 / 已沉淀 / 跳过）仅存本机 `~/.config/heptabase-lens/radar_state.json`，绝不改写 Journal；
  2. **脉搏与待办**：Inbox 积压与超期 GC 预警（默认 30 天）、待办卡片聚合、近 N 天活跃柱状图、近期笔记与 Journal 速览；
  3. **资产巡检**：Tag-First 分组分布条形图（自动区分归档区与公开区）、专题聚集与白板升格信号（≥5 张）、未打标笔记、按需反链孤岛抽检（0 大模型 Token）；
  4. **以新带旧检索**：支持混合（Keyword + Semantic）/ 关键词 / 语义检索，按个人配置的 `recall_buckets` 自动分桶展示，点击任意卡片下钻正文、Highlights 与 Backlinks；
  5. **定制视图（Saved Views）**：读取 `~/.config/heptabase-lens/config.json` 中的筛选规则，面板内可直接编辑并即时生效。
- **轻量元数据快照**：元数据缓存于 `~/.cache/heptabase-lens/snapshot.json`，面板秒开并支持手动刷新；Heptabase 桌面端关闭时优雅降级显示上次快照。

## 对外暴露的 MCP 工具

仅注册 6 个对模型可见的只读工具（不注入常驻 Skill/Rules，面板内部浏览与原文速览全部走 `visibility: ["app"]` 私有工具，消耗 0 Token）：

| 工具名 | 作用 |
| :--- | :--- |
| `open_lens` | 打开「卡片库透视」可视化面板（默认打开 `radar` 每日雷达页，支持传入 `tab` / `query` / `refresh`） |
| `lens_radar` | 解析近期 Journal 中的每日雷达情报，返回 URL、亮点、本机学习状态与关联旧卡 |
| `lens_pulse` | 返回今日脉搏、Inbox 超期预警与待办摘要 |
| `lens_audit` | 返回 Tag 分组分布、未打标笔记、专题聚集与可选反链抽检 |
| `lens_recall` | 按个人 PKM 分桶执行关键词/语义/混合「以新带旧」检索 |
| `lens_saved_view` | 运行本机 `config.json` 中定义的定制 Saved View |

## 目录结构

```text
heptabase-lens/
├── plugin.json          # Antigravity 插件清单
├── mcp_config.json      # MCP Server 注册配置
├── config.example.json  # 脱敏规则与 Saved Views 模板
├── assets/logo.svg      # 插件矢量图标
├── bin/
│   ├── lens_engine.py   # 零依赖 Python 3 只读采集、缓存与分析引擎
│   └── mcp-server.py    # 零依赖 Python 3 stdio MCP App Server
├── ui-src/              # 前端源码（@modelcontextprotocol/ext-apps）
├── dist/app.html        # 单文件打包产物
├── build.sh             # 前端打包脚本
├── install.sh           # 一键打包、初始化本机配置并软链安装到插件目录
└── README.md
```

## 安装与使用

前置要求：已安装并开启 Heptabase Desktop CLI（`/usr/local/bin/heptabase`），本机已安装 Python 3 与 Node.js（首次构建前端依赖用）。

```bash
cd ~/Desktop/rig/heptabase-lens
bash install.sh
```

安装完成后：
1. Antigravity 会自动发现 `heptabase-lens` 插件，在左侧主导航栏或对话右侧栏 `+` 菜单点击 **「卡片库透视」** 即可打开；
2. 点击右上角 **「⚙ 规则」** 或编辑 `~/.config/heptabase-lens/config.json` 可定制过期天数、待办关键词、分桶标签和 Saved Views；
3. 若修改了 `ui-src/`，执行 `bash build.sh` 重新打包即可。

## 环境变量

- `HEPTABASE_BIN`：覆盖 `heptabase` CLI 路径（默认自动查找 `PATH`、`/usr/local/bin/heptabase`、`/opt/homebrew/bin/heptabase`）
- `HEPTABASE_LENS_CONFIG`：覆盖规则配置路径（默认 `~/.config/heptabase-lens/config.json`）
- `HEPTABASE_LENS_RADAR_STATE`：覆盖雷达本机学习状态路径（默认 `~/.config/heptabase-lens/radar_state.json`）
- `HEPTABASE_LENS_CACHE`：覆盖快照缓存路径（默认 `~/.cache/heptabase-lens/snapshot.json`）
- `FIRECRAWL_LOCAL_BIN`：覆盖本地 `firecrawl-local` 路径（默认 `~/.local/bin/firecrawl-local`）
- `HEPTABASE_LENS_APP_HTML`：调试用，覆盖前端单文件 HTML 路径

# Herdr + Hammerspoon + Heptabase Bridge 脱敏备份

macOS 终端与远程开发工作流配置的脱敏备份。

> 所有个人用户名（`<YOUR_USER>`）、SSH 主机别名（`remote-dev` / `remote-dev-ide`）、内部链接及共享存储路径（`/data/shared`）均已替换为占位符；在新机器部署前请替换为你的实际环境值。

## 目录结构

- `herdr/`
  - `mods/files-remote/`：支持 Submodule 的远程文件树、内联图片预览（缓存置于 `mods/` 外避免触发热重载）、`@` 快速向当前终端/Agent 插入路径，以及跟随鼠标位置的 `>_` 弹出菜单（支持右分屏、下分屏或新开 Tab 打开终端）。
  - `mods/changes-remote/`：递归支持 Submodule 与嵌套仓库的 Git Diff 面板，带可折叠紧凑目录树、Commit 历史选择器与 All-Dirty 多仓库汇总。
  - `mods/jobs-remote/`：GPU 队列（`aq`）侧边栏，支持按 Job ID / Date / Flat 分组、预约与时间线展示、实时 GPU 指标（`util` / `mem` / `power`）、`--borrow` 提交以及 `@` / `Files` / IDE 日志直达操作。
  - `mods/traffic-remote/`：按需刷新的远程 AGY CLI 每日代理流量面板，结合精确 `mihomo` `/proc/<pid>/io` 日志与历史 transcript Token 估算，展示 7d/14d 日柱状图与单日 Top 会话明细。
  - `mods/sheet-tabs-custom/`：自定义标签栏，集成低频远程宿主机负载胶囊、Agent 会话标题自动同步、`Jobs` 面板开关与关标签确认 Hook。
  - `mods/sheet-pane-space/`：分屏顶部标题栏，展示 `[machine · Space]` 徽章、Agent 会话标题、实时工作时长，以及未命名 Shell 分屏的末级目录名。
  - `mods/confirm-close-tab/`：`Cmd+W` 与标签关闭按钮的二次确认弹窗。
  - `mods/tmux-leader/`：左下角 `Ctrl+B` tmux 风格 Leader 浮层（支持 `hjkl`/方向键、`Tab` 切 Pane、`w` choose-tree、`%/v`、`"/s`、`z`、`x`、`c`、`n/p/1-9`、`,`、`&`、`{/}` 与 `Ctrl+B` 透传）。
  - `mods/tmux-tree/`：`Ctrl+B w` tmux `choose-tree` 风格全局 Space / Tab / Pane 切换器（默认展开所有 Space，展示 Agent 会话标题与末级目录名）。
  - `mods/term-open-menu/`：跟随指针位置的终端打开菜单（右分屏 / 下分屏 / 新 Tab）。
  - `mods/im-sync/`：同步当前活跃终端/Agent 焦点状态，供 Hammerspoon 自动切输入法。
  - `layouts/main-remote-files.json`、`keys.json`、`settings.json`、`themes/*.json`（6 套自定义主题）。
- `hammerspoon/`
  - `init.lua`：按 App 与终端 Agent 状态自动切换中英文输入法，及 `Option+O` 远程路径快捷打开。
  - `open_in_idev.py`：直接在 IDE 中打开本地或远程 SSH 路径的辅助脚本。
- `heptabase-bridge/`
  - `heptabase-bridge-server.py`：macOS 本地 HTTP 桥接守护进程（监听 `127.0.0.1:21219`，Token 鉴权）。
  - `com.example.heptabase-bridge.plist`：LaunchAgent 模板。
  - `heptabase-remote-client.py`：通过 SSH `RemoteForward` 转发调用的远程客户端 CLI。

## 新 Mac 快速恢复

1. 将 `herdr/{mods,layouts,themes,keys.json,settings.json}` 复制到 `~/.config/herdr-app/`。
2. 将 `<YOUR_USER>`、`remote-dev`、`remote-dev-ide`、`/data/shared` 及 `https://your-queue-dashboard.example.com/` 替换为你的实际环境值。
3. 使用 `herdr-app check ~/.config/herdr-app/mods/<mod>` 校验各 Mod，并将布局切换到 `main-remote-files`。
4. 将 `hammerspoon/*` 复制到 `~/.hammerspoon/` 并重载 Hammerspoon。
5. 如需启用 Heptabase 远程桥接，在 `~/.config/heptabase-bridge/token` 生成随机 256-bit Token（`chmod 600`）并加载 LaunchAgent。

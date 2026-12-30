# Herdr 配置与远程开发 Mods

Herdr 终端的脱敏配置与自定义 Mod 集合，主打远程开发文件浏览、多 Submodule Git Diff、GPU 队列监控与 tmux 风格键盘流。

> 所有个人用户名（`<YOUR_USER>`）、SSH 主机别名（`remote-dev` / `remote-dev-ide`）、内部链接及共享存储路径（`/data/shared`）均已替换为占位符；在新机器部署前请替换为你的实际环境值。
> 配套的输入法联动与 Heptabase 远程桥接见同级目录 [../hammerspoon/README.md](../hammerspoon/README.md) 与 [../heptabase-bridge/README.md](../heptabase-bridge/README.md)。

## 文件清单

- `mods/files-remote/`：支持 Submodule 的远程文件树、常用目录 Pin 快速跳转（按 Space 持久化）、内联图片预览（缓存置于 `mods/` 外避免触发热重载）、一键复制路径、`@` 快速向当前终端/Agent 插入路径，以及跟随指针位置的 `>_` 弹出菜单（右分屏 / 下分屏 / 新 Tab 打开终端）。
- `mods/changes-remote/`：递归支持 Submodule 与嵌套仓库的 Git Diff 面板，带可折叠紧凑目录树、Commit 历史选择器与 All-Dirty 多仓库汇总。
- `mods/jobs-remote/`：GPU 队列（`aq`）侧边栏，支持按 Job ID / Date / Flat 分组、预约与时间线展示、实时 GPU 指标（`util` / `mem` / `power`）、`--borrow` 提交、类 `tail -f` 增量日志跟随预览（自动滚底 + 向上翻阅自动暂停），以及 `@` / `Vim` / IDE 日志直达操作。
- `mods/traffic-remote/`：按需刷新的远程 AGY CLI 每日代理流量面板，结合精确 `mihomo` `/proc/<pid>/io` 日志与历史 transcript Token 估算，展示 7d/14d 日柱状图与单日 Top 会话明细。
- `mods/sheet-tabs-custom/`：自定义标签栏，集成低频远程宿主机负载胶囊、Agent 会话标题自动同步、`Jobs` 面板开关与关标签确认 Hook。
- `mods/sheet-pane-space/`：分屏顶部标题栏，展示 `[machine · Space]` 徽章、Agent 会话标题、实时工作时长，以及未命名 Shell 分屏的末级目录名。
- `mods/confirm-close-tab/`：`Cmd+W` 与标签关闭按钮的二次确认弹窗。
- `mods/tmux-leader/`：左下角 `Ctrl+B` tmux 风格 Leader 浮层（支持 `hjkl`/方向键、`Tab` 切 Pane、`w` choose-tree、`%/v`、`"/s`、`z`、`x`、`c`、`n/p/1-9`、`,`、`&`、`{/}` 与 `Ctrl+B` 透传）。
- `mods/tmux-tree/`：`Ctrl+B w` tmux `choose-tree` 风格全局 Space / Tab / Pane 切换器（默认展开所有 Space，展示 Agent 会话标题与末级目录名）。
- `mods/term-open-menu/`：跟随指针位置的终端打开菜单（右分屏 / 下分屏 / 新 Tab）。
- `mods/im-sync/`：同步当前活跃终端/Agent 焦点状态，供 Hammerspoon 自动切输入法。
- `layouts/main-remote-files.json`、`keys.json`、`settings.json`、`themes/*.json`（6 套自定义主题）。

## 新 Mac 快速恢复

1. 将 `mods/`、`layouts/`、`themes/`、`keys.json`、`settings.json` 复制到 `~/.config/herdr-app/`。
2. 将 `<YOUR_USER>`、`remote-dev`、`remote-dev-ide`、`/data/shared` 及 `https://your-queue-dashboard.example.com/` 替换为你的实际环境值。
3. 使用 `herdr-app check ~/.config/herdr-app/mods/<mod>` 校验各 Mod，并将布局切换到 `main-remote-files`。

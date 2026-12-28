# Hammerspoon 配置

macOS 窗口与输入法效率自动化脚本，主要覆盖 4 个高频痛点：

1. **跨屏光标跟随**：在不同物理显示器间切换聚焦窗口时，自动把鼠标瞬移到新窗口正中心。
2. **终端智能输入法切换**：通过 `macism`（原生 TSM 通道，避免底层切换导致搜狗丢中文标点）区分纯 Shell 与 AI Agent 会话：
   - 纯命令行终端（Herdr shell tab / Terminal / iTerm2）自动切英文 `ABC`；
   - Herdr 内的 `agy` / `claude` / `codex` 对话 tab（由 `herdr/mods/im-sync` 实时同步）自动切中文；
   - 从纯 Shell 切回 Antigravity / 微信 / Heptabase 等 App 时自动还原进入前的输入法，不把英文带出终端。
3. **`Option + O` 路径直达 IDE**：选中或复制任意本机/远端 SSH 文件路径（支持带行号）后按 `Option + O`，自动定位并在 IDE 中打开跳行，且不破坏原剪贴板。
4. **自动热重载**：保存 `~/.hammerspoon/*.lua` 后自动触发 `hs.reload()`。

## 文件清单

- `init.lua`：主入口（IPC、窗口光标跟随、输入法状态机、`Option+O` 热键与文件监听）。
- `open_in_idev.py`：解析本机/远端路径并调用 IDE 打开的辅助脚本。

## 部署方式

1. 将本目录文件复制到 `~/.hammerspoon/`。
2. 替换 `init.lua` 中的占位符 `<YOUR_USER>`（指向本机 `herdr-app` 与 `macism` 路径）及按需调整 `PREFER_CN_APPS` / IDE Bundle ID。
3. 重载 Hammerspoon 生效。

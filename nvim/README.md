# Neovim 配置

基于 `lazy.nvim` 的轻量 Neovim 配置，主打快速启动、清晰视觉反馈与顺手的基础编辑体验。

## 文件清单

- `init.lua`：核心编辑器选项（UTF-8、相对行号、4 空格缩进、大小写智能搜索、无 swap/backup、`scrolloff=8`、`colorcolumn=160`）。
- `lua/keybinding.lua`：快捷键映射（`Leader` 为空格、`jk` 快速退出 Insert 模式、Insert 下 `<C-h>`/`<C-l>` 跳行首/行尾、Visual 连续缩进、`<F2>` 开关 `NvimTree`）。
- `lua/plugin.lua`：`lazy.nvim` 自动引导与插件列表（`catppuccin` 主题、`nvim-tree` 文件树、`bufferline`、`lualine` + LSP 进度条、`nvim-web-devicons`）。
- `lazy-lock.json`：插件版本锁文件。
- `lua/basic.lua`、`lua/theme.lua`：模块化拆分预留文件。

## 部署方式

```bash
mkdir -p ~/.config/nvim
cp -R init.lua lazy-lock.json lua ~/.config/nvim/
# 首次打开 nvim 时 lazy.nvim 会自动拉取插件
```

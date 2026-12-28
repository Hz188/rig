# Vim 配置（零插件通用版）

面向终端快速查看与编辑小文件的**零插件原生 Vim 配置**，开箱即用，兼容 macOS 本地与 Linux SSH 远程服务器。

## 文件清单

- `vimrc`：单文件自包含配置，涵盖混合行号、高亮当前行、`scrolloff=8`、`nowrap`、4 空格缩进、智能大小写高亮搜索、持久化撤销（`~/.vim/undo`）、系统剪贴板自动适配、上次光标位置恢复、原生状态栏及常用快捷键。

## 核心快捷键

`Leader` 键为空格（`<Space>`）：

| 模式 | 快捷键 | 功能 |
| :--- | :--- | :--- |
| Insert | `jk` | 退出插入模式（`<Esc>`） |
| Insert | `<C-h>` / `<C-l>` | 跳到行首 / 行尾 |
| Normal | `<Esc><Esc>` | 清除搜索高亮 |
| Normal / Visual | `H` / `L` | 跳到行首非空字符 / 行尾 |
| Normal | `Y` | 复制到行尾（与 `D` / `C` 对齐） |
| Visual | `<` / `>` | 连续缩进且保持选中 |
| Visual | `<leader>p` | 覆盖粘贴且不污染剪贴板 |
| Normal | `<C-h/j/k/l>` | 窗口间直接切换 |
| Normal | `<leader>w` / `<leader>q` | 快速保存 / 退出 |
| Normal | `<leader>z` | 临时开关自动折行（`wrap`） |
| Normal | `<leader><leader>`（双击空格） | 切回上一个文件 / 在最近两个文件间来回切换（如 `gf` 后跳回） |
| Normal | `<leader>f` | 在新 Tab 中打开光标下的文件（`<C-w>gF`，自动支持 `file:line`） |
| Normal | `<leader>v` / `<leader>s` | 左右竖向分屏 / 上下横向分屏 |

## 部署方式

本机安装：

```bash
cp vimrc ~/.vimrc
```

同步到远程 Linux 服务器（替换 `<remote-host>`）：

```bash
scp vimrc <remote-host>:~/.vimrc
```

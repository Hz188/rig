# Starship 配置

针对 **GPFS / 共享文件系统及大型多 Submodule 仓库** 深度调优的极速 Starship 提示符配置：

- **<10ms 极速渲染**：关闭 `git_status`、`git_metrics` 及 `package / nodejs / rust / golang / java / docker_context` 等慢速目录扫描，避免在共享存储大仓库里每次回车卡顿。
- **零 Nerd Font 依赖**：纯 ASCII / 通用符号，任意终端开箱即用不乱码。
- **精简两行布局**：仅保留路径（截断 4 级）、Git 分支/状态、活跃 Python venv / Conda 环境、超过 2s 的命令耗时与非零退出码。

## 文件清单

- `starship.toml`：Starship 主配置文件。

## 部署方式

```bash
mkdir -p ~/.config
cp starship.toml ~/.config/starship.toml
```

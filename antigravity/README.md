# Antigravity 生命周期 Hook

供 `~/.gemini/config/hooks.json` 调用的确定性守卫脚本：

1. **`hooks/validate_svg.py`（`PostToolUse`）**
   - 写入或编辑任意 `.svg` 文件后自动触发。
   - 检查 XML 注释中是否混入非法双连字符（`--`）或尾部 `--->`，并用 `xml.etree.ElementTree.parse` 校验完整 XML 语法。
   - 校验失败时：向 `stderr` 输出具体行号与错误详情，向 `stdout` 输出 `{"overwriteResult": "..."}`（退出码 `0`，因为 Antigravity 的 user/workspace Hook 对非零退出码按 fail-open 处理）。
   - 独立 CLI 用法：`python3 hooks/validate_svg.py path/to/file.svg`（失败时退出码 `2`）。

2. **`hooks/rig_leak_guard.py`（`PreToolUse`）**
   - 在 `~/Desktop/rig` 内执行 `git commit` 或 `git push` 前自动拦截扫描（可通过环境变量 `RIG_REPO_DIR` 覆盖，兼容旧变量 `WORKFLOWS_REPO_DIR` / `EXPERIMENTS_REPO_DIR`）。
   - 扫描暂存区文件（以及同一条命令中链式 `git add` 的工作区文件、`git push` 时未推送的 `@{u}..HEAD` 提交），拦截私网 IPv4、公司/内部域名、已知 API/OAuth/JWT Token、PEM 私钥与硬编码凭据。
   - 可选本机扩展正则（绝不入库）：`~/.gemini/config/hooks/local_deny_patterns.txt`（每行一条正则，`#` 开头为注释）。
   - 命中时：向 `stderr` 输出精确 `file:line`，向 `stdout` 输出 `{"decision": "deny", "reason": "..."}`（退出码 `0`）。
   - 独立 CLI 用法：`python3 hooks/rig_leak_guard.py --check [repo_dir]`（命中时退出码 `2`）。

## 安装

```bash
mkdir -p ~/.gemini/config/hooks
cp hooks/validate_svg.py hooks/rig_leak_guard.py ~/.gemini/config/hooks/
chmod +x ~/.gemini/config/hooks/*.py
# 将 hooks.json 中的条目合并到 ~/.gemini/config/hooks.json
```

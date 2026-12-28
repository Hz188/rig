# Heptabase Bridge

macOS 本地 Heptabase CLI 的鉴权 HTTP 桥接服务与远端客户端，解决**远端 Linux 开发机无法直接调用本机 macOS Heptabase 桌面端 CLI** 的问题。

## 工作方式

- **本机服务端**仅监听 `127.0.0.1:21219`，通过 `X-Bridge-Token` 校验随机 256-bit Token，代理执行 `/usr/local/bin/heptabase`，支持 `stdin` 转发、输入文件暂存以及输出图片/截图自动回传（例如 `heptabase whiteboard screenshot -o ...`）。
- **远端客户端**通过 SSH `RemoteForward` 隧道访问该端口，在远端开发机上获得与本机一致的 `heptabase` CLI 体验。

## 文件清单

- `heptabase-bridge-server.py`：macOS 本地 HTTP 桥接守护进程（监听 `127.0.0.1:21219`，首次启动自动在 `~/.config/heptabase-bridge/token` 生成 `0600` 权限 Token）。
- `heptabase-remote-client.py`：部署在远端开发机的客户端 CLI，负责将参数、标准输入与文件封装转发到桥接服务。
- `com.example.heptabase-bridge.plist`：macOS `LaunchAgent` 后台常驻模板。

## 部署方式

1. **本机安装**：将 `heptabase-bridge-server.py` 放到 `~/.local/bin/` 并赋予可执行权限；在 `~/.config/heptabase-bridge/token` 准备 256-bit Token（`chmod 600`）。
2. **后台常驻**：复制 `com.example.heptabase-bridge.plist` 到 `~/Library/LaunchAgents/`，替换 `<YOUR_USER>` 占位符后执行 `launchctl load`。
3. **远端接入**：在 `~/.ssh/config` 中为远端主机配置 `RemoteForward 21219 127.0.0.1:21219`，并将 `heptabase-remote-client.py` 与相同 Token 部署到远端机器。

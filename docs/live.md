# 服务商自带的 GPT Live 中继

26.1218 的 ChatGPT Desktop 可以用当前模型服务商提供的凭据和地址预约 TURN、创建 WebRTC 通话，并把已有 call ID 交给原生 app-server 绑定。Codex 本地会话和 Work 本地会话共用这条语音启动链；界面、音频、字幕、上下文交接、工具委派、审批和停止流程仍由官方实现处理。

在 Windows x64 26.1218.14179.0 的隔离副本中已确认桌面显示语音入口、Live 桥接可用，且实际 app-server 收到了 WSS 覆盖参数。中继预约和 JSON 建连已分别返回 HTTP 200 和 201。无麦克风握手测试确认数据通道已打开，真实双向通话待验证。

## WSS 媒体隧道

两端需要同步升级。Live provider 省略 `realtime_media_tunnel` 时自动协商，优先 WSS，仅在只提供 TURN 时直连。设为 `true` 仅允许 WSS，设为 `false` 仅允许 TURN。协商字段缺失或已选隧道失败时结束本次连接，不会自动改走公网 UDP。

桌面主进程使用临时回环 UDP 端口，每个本地来源对应一个流编号，向服务端传递二进制报文。原生 WebRTC 继续处理音频与数据。WSS 模式不隐藏 TURN 中继地址。公网传输受 TCP 重传延迟影响。

Windows 桌面版在自动协商或指定 WSS 时，启动阶段为整个测试进程设置 WebRTC 默认路由策略 `default_public_interface_only`，让启用麦克风后的中继请求可以到达本机回环端口。已有的显式启动策略优先。禁用 Live 或指定 TURN 时不添加此参数。更改模式后请完全退出并重新启动。

## 配置

在当前 `CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`）选中的服务商表中显式启用并填写地址：

```toml
model_provider = "codex-lb"

[model_providers.codex-lb]
base_url = "https://example.com/backend-api/codex"
wire_api = "responses"
experimental_bearer_token = "<codex-lb 代理 Key>"

realtime_enabled = true
realtime_call_base_url = "https://example.com/backend-api/codex"
realtime_ws_base_url = "wss://example.com/v1"
```

- 必须同时设置 `realtime_enabled = true` 和两个地址，缺一项即关闭。根级 `experimental_realtime_*` 不会启用该能力，也不会覆盖服务商地址。
- `realtime_call_base_url` 下使用 `realtime/relay` 和 `realtime/calls`；`realtime_ws_base_url` 用于 app-server 控制连接及独立的 /live-media 媒体隧道。
- 桌面端和第二次 POST 使用 `experimental_bearer_token`；没有该值时桌面端可读取 `env_key` 指向的环境变量。不会读取 `auth.json`、ChatGPT Cookie 或官方账户令牌。
- 地址必须是 HTTPS/WSS，不能带用户名、密码、查询串或片段。请求禁止重定向和缓存。
- 主进程和独立 app-server 宿主启动内置本地 CLI 时，通过 `-c experimental_realtime_ws_base_url=...` 传入 WSS 地址，不写回用户 TOML。远程主机和自定义 CLI 命令不追加此参数。

修改服务商配置后应重启应用，确保既有 app-server 也使用同一地址和凭据。静态补丁只保证新进程的启动参数来自当前服务商。

## 运行边界

- 主进程持有代理 Key 和一次性 lease。renderer 仅收到预约句柄与 WebRTC 必需的临时 TURN 配置，不能指定请求地址或携带认证头。
- 同一 Key 同时只允许一个未提交预约。提交、取消、超时、页面销毁和配置变化都会使句柄失效；失败的 lease 不会重放，也不会回退官方 `/wham/realtime/calls`、Voice Backend 或直连 ICE。
- 取得麦克风后、创建 PeerConnection 前预约，只使用返回的单个 IPv4 TURN 地址并强制 `relay`。两份 WebRTC 实现都在每个启用的媒体段（音频、数据通道）取得 UDP 中继候选后立即使用当前 SDP，无需等待其他网卡结束收集。最多等待 10 秒，候选取自 `peer.localDescription.sdp`。主进程检查所有候选均为 UDP relay、地址与预约一致，且端口在监听口之后的九个端口内。
- 主进程将原始 SDP 和最小会话配置（`gpt-live-1.1-codex`、客户端委派和新生成的语音会话 ID）作为 JSON 提交到 `/realtime/calls?intent=quicksilver&architecture=avas`，校验 `Location` 中的 `rtc_…` 或 UUID，再把 Answer 和 call ID 返回原生启动流程。控制 WSS 仍由拥有当前线程的 app-server 建立，renderer 不另开连接。
- Work 本地和 Codex 本地可使用该入口。依赖 OpenAI 云端账户的 Work 状态、Remote 项目、麦克风权限、浏览器能力和忙状态保持原生限制。

## 音色和登录

启用 Live 后，主进程从通话地址同级的 `settings/voices` 读取音色，使用当前服务商的凭据。原生设置选择器和首次语音选择器共用目录。目录在内存保留 5 分钟，可信的 HTTPS 试听文件按需读取，试听不会带服务商密钥。选择仅以音色标识保存到 `CODEX_HOME/voice-preferences/<摘要>.json`，摘要由服务商 ID 和通话地址生成。切换服务商不会覆盖旧选择。

建呼时提交 `session.voice`。若最新目录已不包含所选音色，则省略该字段。上游明确拒绝该音色时，配套服务端可以在同一预约内用默认音色重试一次。

左下角菜单提供 ChatGPT 登录入口。登录与切换来源是两个独立操作。切换新对话来源会更新当前配置层的 `model_provider` 并重启本地 app-server，请先结束进行中的请求和语音。再次切换可恢复之前的自定义服务商。保留所有服务商表和旧会话记录，恢复会话由原生客户端处理。Live 连接参数按当前进程选择。

`requires_openai_auth` 是服务商的认证配置，无法单独决定是否出现登录页。已有的本地认证状态及离线版启动逻辑也会影响界面。桌面层识别四个 Live 配置项并过滤已正确解析的本地警告，命令行客户端仍可能提示不认识这些扩展项。

Windows 离线版使用单独的托盘 GUID、应用 ID 和 Electron 数据目录（默认 `%APPDATA%/ChatGPT Offline`）。显式指定的 `CODEX_ELECTRON_USER_DATA_PATH` 优先。原有 `CODEX_HOME` 不变。

## 验证范围

运行下列无网络测试会检查服务商配置、凭据范围、一次性预约、SDP/响应校验、日志脱敏接口、补丁唯一匹配和幂等；当前解包存在时，还会核对 26.1218 bundle 的文件哈希并只在内存中应用补丁。

```powershell
node --test scripts/test/live-*.test.cjs scripts/test/voice-picker-patch.test.cjs scripts/test/provider-menu-patch.test.cjs scripts/test/offline-*.test.cjs
```

真实 TURN 分配、双向音频、工具调用、打断、挂断和与原版官方登录的交互等价性仍需在运行环境中验证。

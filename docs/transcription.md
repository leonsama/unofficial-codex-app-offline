# Codex 输入框语音转录

26.1218.6710.0 的听写权限和录音模块分别为 `o5cw` 和 `hwDM`，共用 `tIwb.P` 账户状态及 `gQCZ.u` 本地配置。升级时应同时核对两处引用和上传、流式连接补丁计数。未识别的结构会中止打包。

原生 codex.exe 可能提示不识别转录字段。桌面应用会独立读取这些字段，CLI 仍可加载其余配置。

在 `$CODEX_HOME/config.toml` 的当前服务商配置表里添加完整的转录地址。未设置 `CODEX_HOME` 时默认使用 `~/.codex`。修改后重启应用。

桌面补丁直接读取这些字段。26.1215 自带的 CLI 会提示它忽略了用户 `config.toml` 中的扩展字段。

```toml
model_provider = "lb"

[model_providers.lb]
name = "codex-lb"
base_url = "https://example.com/backend-api/codex"
wire_api = "responses"
env_key = "CODEX_LB_API_KEY"
transcription_url = "https://example.com/backend-api/transcribe"

# 仅在服务支持桌面原生实时听写协议时填写
# transcription_ws_url = "wss://example.com/backend-api/dictation/stream?client_type=desktop"
# transcription_api_key = "替换为独立密钥"
```

| 有效地址 | 输入框行为 |
| --- | --- |
| 都没有 | 隐藏听写按钮 |
| 仅 HTTP | 停止录音后提交 |
| 仅 WS | 实时听写，失败时不向其他地址上传 |
| HTTP 和 WS | 优先 WS，失败时通过 HTTP 恢复未完成的转录 |

HTTP 服务需接受 multipart 的 `file` 并返回 `{"text":"文字"}`。WS 使用 ChatGPT 桌面听写的子协议、PCM 音频帧和转录事件。这里的 WS 不适用于普通 Responses WebSocket、OpenAI Realtime API 或 GPT Live。仅有 codex-lb HTTP 转录服务时只填第一项地址。

填写 `transcription_api_key` 后两个地址共用这份密钥。它以明文保存在文件内，不要提交配置、上传日志或把长期凭据封装进安装器。省略时仅允许同源目标复用服务商密钥。协议按 HTTPS/WSS、HTTP/WS 配对，主机与有效端口必须一致。支持 `env_key`、`experimental_bearer_token`，以及启用 `requires_openai_auth` 时 auth.json 的 OPENAI_API_KEY。明文 HTTP/WS 仅支持回环地址。地址无效、凭据不可用或显式填写空密钥时关闭适配。转录请求不跟随重定向。

切换服务商后，旧录音不能交给新服务。取消录音不触发 HTTP 恢复。此补丁不改变 ChatGPT 官方登录和全局桌面 API 基址。

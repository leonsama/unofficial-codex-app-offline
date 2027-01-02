# ChatGPT 安装助手（Lite）

Windows x64 需要 .NET Framework 4.8。Release 提供 LZMA2 固实压缩的完整安装器 `*-setup.exe` 和未配置的轻量母版 `*-lite.exe`。需要离线安装时直接使用完整包。轻量安装器仅在安装或重装时联网。

## 制作专用 EXE

复制一份母版，在末尾按顺序追加 UTF-8 JSON（无 BOM，至多 1 MiB）、4 字节小端无符号 JSON 字节数、8 字节 ASCII 标记 `CDXCFG01`。从原母版重新生成，不重复追加。示例中的地址须替换为完整 EXE 的 HTTPS 反代地址。

```json
{
  "version": 1,
  "package": { "url": "https://downloads.example.org/codex-setup.exe" },
  "offlineConfig": { "model_reasoning_effort": "medium" }
}
```

`offlineConfig` 必须是 JSON 对象，嵌套对象表示 TOML 表。新版母版仍接受版本 1 的双配置封装，只读取 `offlineConfig`，忽略 `officialConfig`。已有专用 EXE 的行为由原母版决定，要使用新流程，请用新版母版重新封装。使用字符串、数字、布尔值及数组，避免 null。追加内容和写入磁盘的配置为明文，请勿放入长期密钥。复用 Provider 名称前核对原有凭据与新地址。此下载流程依赖反代提供可信文件，无独立签名或哈希校验。

## 使用

- 安装助手只检查当前用户的离线版安装记录、程序和资源文件。没有有效离线版时直接选择安装目录，已装官方版也一样。
- 检测到离线版时，默认仅更新离线版配置。确认页显示目标文件，取消不写入。也可以选择在原目录重装。两版并存时行为相同。
- 配置目录依次取环境变量 `CODEX_HOME`、离线安装目录的 `skill-installer.env` 中指定的目录、`~/.codex`。安装助手把 `offlineConfig` 递归合并到该目录的 `config.toml`，覆盖同名项并整体替换数组，保留其他项。空配置只补建缺失文件。已有 TOML 无效时停止写入。使用同一目录的官方版和 CLI 也会读到这些变化。
- 旧 custom.config.toml 保留在磁盘上，安装、启动、[听写](transcription.md)均忽略它，无自动迁移。需要保留的设置请手动移入主文件，重启应用后生效。
- 首次安装选择父目录，例如选 D:\Apps 将安装至 D:\Apps\ChatGPT。末级已经是 ChatGPT 时直接使用该目录。重装固定沿用原目录。默认同步离线技能，注册 codex://，修复 Computer Use 插件缓存。Chrome 本机桥接、PowerShell shim 和扩展引导按需选择。静默安装不显示第二个向导。
- 桌面、开始菜单、安装完成页及已注册的 `codex://` 链接通过 `CodexLauncher.exe` 启动应用，不调用 CMD。旧快捷方式需重新安装更新，或手动改指向新启动器。`Codex.cmd` 保留为命令行入口。
- 最多八路并发下载，无法分片时退回单连接。正式构建验证通过后更新同版本 Release 的同名文件。反代需要同步刷新缓存。

## 验证

用 PowerShell 7 运行 `./scripts/build-lite.ps1 -OutputPath ./build/lite.exe` 和 `./scripts/test-lite.ps1 -Lite ./build/lite.exe`。构建脚本使用系统 C# 编译器并嵌入 Tomlyn 0.18.0。完整验包流程会从安装器提取文件，运行实际 app-server 配置读取测试和桌面启动检查。

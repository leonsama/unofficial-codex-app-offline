# Codex 轻量安装器

Windows x64 需要 .NET Framework 4.8。Release 提供 LZMA2 固实压缩的完整安装器 `*-setup.exe` 和未配置的轻量母版 `*-lite.exe`。需要离线安装时直接使用完整包。轻量安装器仅在安装或重装时联网。

## 制作专用 EXE

复制一份母版，在末尾按顺序追加 UTF-8 JSON（无 BOM，至多 1 MiB）、4 字节小端无符号 JSON 字节数、8 字节 ASCII 标记 `CDXCFG01`。从原母版重新生成，不重复追加。示例中的地址须替换为完整 EXE 的 HTTPS 反代地址。

```json
{
  "version": 1,
  "package": { "url": "https://downloads.example.org/codex-setup.exe" },
  "officialConfig": { "model_reasoning_effort": "high" },
  "offlineConfig": { "model_reasoning_effort": "medium" }
}
```

两个配置均使用 JSON 对象，嵌套对象表示 TOML 表。使用字符串、数字、布尔值及数组，避免 null。离线版键名不能包含点或等号。追加内容可直接读取，覆盖值会出现在 app-server 进程参数中，请勿放入长期密钥。复用 Provider 名称前核对原有凭据与新地址。此下载流程依赖反代提供可信文件，无独立签名或哈希校验。

## 使用

- 检测到官方版或本项目安装的离线版时，默认只更新已有应用的配置。确认页会显示路径。取消不写入，两版同时存在时优先离线版。
- 官方版递归合并到用户目录的 `.codex/config.toml`，新值优先。数组整体替换。文件通过 TOML 解析后重新输出，排版可能变化。
- 离线版整份替换 `.codex/custom.config.toml`。重启时桌面主进程为本地 Codex app-server 追加 `-c key=value` 覆盖项，其他配置沿用 Codex 原有加载规则。删除专用文件可停止覆盖。卸载保留用户配置。
- 新装默认使用用户目录下的 Codex 文件夹，重装使用原位置。默认同步离线技能，注册 codex://，修复 Computer Use 插件缓存。Chrome 本机桥接、PowerShell shim 和扩展引导按需选择。静默安装不显示第二个向导。
- 最多八路并发下载，无法分片时退回单连接。正式构建验证通过后更新同版本 Release 的同名文件。反代需要同步刷新缓存。

## 验证

用 PowerShell 7 运行 `./scripts/build-lite.ps1 -OutputPath ./build/lite.exe` 和 `./scripts/test-lite.ps1 -Lite ./build/lite.exe`。构建脚本使用系统 C# 编译器并嵌入 Tomlyn 0.18.0。完整验包流程会从安装器提取文件，运行实际 app-server 覆盖测试和桌面启动检查。

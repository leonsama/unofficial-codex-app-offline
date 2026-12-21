# Work 原生 IAB 兼容（26.1215.2850.0）

## 根因

在 Windows 离线版 `26.1215.2850.0` 中，Work 新对话已经注册 `iab` 后端并发出 `prepareIab` 请求，但桌面主进程的 `readLocalWorkBrowserAccess` 会把线程执行器解析为本地 API Key 执行器。该路径的本地判断要求 `!isWork && principal == null`，因此 Work 模式直接返回 `false`，不会调用 `prepareNativeBrowserSession`，也不会委托给独立 Work 执行器。

浏览器服务收到签名后的 `allowed=false` 响应后，抛出 `Local browser access is unavailable for this chat`。

## 修补方式

`scripts/desktop-patches/work-iab-compat.cjs` 通过 `init.cjs` 在主进程注册 Node 模块加载钩子，只处理：

- 文件：`app.asar/.vite/build/early-bootstrap-134-97e327d8de95d3cf.js`
- 函数：`async readLocalWorkBrowserAccess`
- 版本：函数 SHA256 `db815fc6cc686e5a4265dd113c5cc56e7cc1cf139b2d6a679adb781ce39b493e`

修改只包含两处：

1. 本地 API Key 执行器保留 `principal == null` 条件，去掉 `!isWork`，使无账号主体的本地 API Key 执行器在 Work 模式继续。
2. 当 `prepareIab` 为真且有效模式为 `STEPS_PROSE` 时，先调用 `prepareNativeBrowserSession` 准备会话路由和 native pipe，再检查 `getBrowserSessionPipeKey`；拿不到 pipe key 就返回 `false`。

账号执行器、独立 Work 执行器、签名校验、会话绑定和 `app.asar` 均不修改。函数摘要、锚点或替换位置不匹配时返回原始模块，不进行宽泛替换。

## 回滚

兼容模块位于外部 `patches/`，不写入 `app.asar`。移除 `init.cjs` 中的 `require('./work-iab-compat.cjs')` 和 `_workIabCompat.install(...)` 后重新打包即可。直接安装包环境可删除 `work-iab-compat.cjs` 并恢复原 `init.cjs` 后重启应用。

## 验证

- `node --test ./scripts/test/work-iab-compat.test.cjs`
- 完整测试矩阵和离线包验证器会检查模块已打包、`init.cjs` 已加载、关键标记存在。
- 真实验收需在 Work 新对话中通过原生 IAB 打开测试页并完成读取、点击、输入和读回。

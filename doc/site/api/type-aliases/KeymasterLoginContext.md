[keymaster-connect](../index.md) / KeymasterLoginContext

# Type Alias: KeymasterLoginContext

> **KeymasterLoginContext** = \{ `kind`: `"manual"`; \} \| \{ `kind`: `"walletLaunch"`; `mode`: `"iframe"` \| `"appView"`; `origin`: `string`; \} \| \{ `kind`: `"invalid"`; `reason`: `string`; \}

SDK 自动识别的登录上下文（不含令牌）：
- `manual`：普通网页打开，`login()` 时按配置打开钱包；
- `walletLaunch`：钱包已通过启动参数打开本页，`login()` 直接与启动窗口通信；
- `invalid`：启动标记存在但不完整，登录终止，须从钱包重新打开。

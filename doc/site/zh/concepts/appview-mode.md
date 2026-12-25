# appView 模式

Keymaster 主动启动 App 时，在完整入口 URL 上写入 `mode`、`sessionWindowOrigin` 和一次性 `launchToken`，保留原路径、查询和片段。App 不再手动传 `mode` 或令牌：SDK 构造时自动识别启动上下文，统一调用 `login()`；钱包启动分支由 SDK 注入令牌并与启动窗口通信。

```ts
const keymaster = new KeymasterConnectClient({
  targetOrigin: keymasterDeploymentOrigin
});

if (keymaster.loginContext.kind === "walletLaunch") {
  const session = await keymaster.login({ text: "登录应用", loginChallenge });
}
```

`loginContext` 只暴露三态（`manual`、`walletLaunch`、`invalid`），不含令牌。钱包启动时 iframe 的通信对象是实际父窗口，appView 是 `window.opener`；登录成功后 SDK 从 URL 移除一次性令牌。启动标记残缺或重复时登录直接终止，提示从钱包重新打开，不弹窗、不降级普通登录。

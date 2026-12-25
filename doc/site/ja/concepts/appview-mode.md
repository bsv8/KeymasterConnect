# appView モード

Keymaster がアプリを自ら起動する場合、完全な入口 URL に `mode`、`sessionWindowOrigin`、ワンタイム `launchToken` を書き込みます（パス・クエリ・フラグメントは保持）。アプリが `mode` やトークンを手動で渡すことはもうありません。SDK が構築時に起動コンテキストを自動検出し、アプリは常に `login()` を呼びます。ウォレット起動ブランチでは SDK がトークンを注入し、起動ウィンドウと通信します。

```ts
const keymaster = new KeymasterConnectClient({
  targetOrigin: keymasterDeploymentOrigin
});

if (keymaster.loginContext.kind === "walletLaunch") {
  const session = await keymaster.login({ text: "アプリにログイン", loginChallenge });
}
```

`loginContext` は三態（`manual`、`walletLaunch`、`invalid`）のみを公開し、トークンは含みません。ウォレット起動時、iframe の通信先は実際の親ウィンドウ、appView の通信先は `window.opener` です。ログイン成功後、SDK は URL からワンタイムトークンを除去します。起動マーカーが不完全または重複する場合はログインを直ちに終了し、ウォレットから再び開くよう促します。ポップアップへの降格は行いません。

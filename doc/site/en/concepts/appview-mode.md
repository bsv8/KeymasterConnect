# appView mode

When Keymaster launches the app itself, it writes `mode`, `sessionWindowOrigin` and a one-time `launchToken` onto the full entry URL, preserving path, query and fragment. The app no longer passes `mode` or the token by hand: the SDK detects the launch context at construction and the app always calls `login()`; in the wallet-launch branch the SDK injects the token and talks to the launching window.

```ts
const keymaster = new KeymasterConnectClient({
  targetOrigin: keymasterDeploymentOrigin
});

if (keymaster.loginContext.kind === "walletLaunch") {
  const session = await keymaster.login({ text: "Sign in to the app", loginChallenge });
}
```

`loginContext` exposes only three states (`manual`, `walletLaunch`, `invalid`) and never the token. For a wallet launch, iframe communication targets the actual parent window and appView targets `window.opener`; after a successful login the SDK removes the one-time token from the URL. Incomplete or duplicated launch markers terminate the login immediately with a prompt to reopen from Keymaster — no popup, no downgrade to a normal login.

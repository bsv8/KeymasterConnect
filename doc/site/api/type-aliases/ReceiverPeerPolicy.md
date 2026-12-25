[keymaster-connect](../index.md) / ReceiverPeerPolicy

# Type Alias: ReceiverPeerPolicy

> **ReceiverPeerPolicy** = \{ `mode`: `"popup"`; `source`: [`ConnectPeer`](../interfaces/ConnectPeer.md) \| `null`; \} \| \{ `mode`: `"appView"`; `origin`: `string`; `source?`: [`ConnectPeer`](../interfaces/ConnectPeer.md) \| `null`; \} \| \{ `mode`: `"sandbox"`; `source`: [`ConnectPeer`](../interfaces/ConnectPeer.md); `aud`: `string`; \}

来源由宿主装配；appView 的 origin 来自已验证的启动上下文。

## Union Members

### Type Literal

\{ `mode`: `"popup"`; `source`: [`ConnectPeer`](../interfaces/ConnectPeer.md) \| `null`; \}

***

### Type Literal

\{ `mode`: `"appView"`; `origin`: `string`; `source?`: [`ConnectPeer`](../interfaces/ConnectPeer.md) \| `null`; \}

***

### Type Literal

\{ `mode`: `"sandbox"`; `source`: [`ConnectPeer`](../interfaces/ConnectPeer.md); `aud`: `string`; \}

Files 沙箱实例：不透明来源（event.origin === "null"）只在此模式合法，
普通网站 Receiver 仍拒绝 opaque origin。`aud` 为逻辑受众
`keymaster-app:<appPublicKeyHex>`，由可信宿主按已验证应用单绑定，
只用于 identity/intent 信封受众，不代替真实浏览器来源或授权。

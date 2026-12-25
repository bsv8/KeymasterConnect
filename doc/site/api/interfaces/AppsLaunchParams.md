[keymaster-connect](../index.md) / AppsLaunchParams

# Interface: AppsLaunchParams

apps.launch 参数：内容与哈希两种模式严格二选一。
- `manifest`：SDK 将已验签应用单原始 CBOR 字节放入封包 payloads；钱包不再 GET 应用单。
- `manifestSeedHashHex`：应用单的规范 Seed Hash（64 位小写十六进制）；钱包先 GET 应用单并校验完整引用。
两者皆空、同时给出、额外字段或 URL 输入一律拒绝；调用者不能指定目标授权、窗口或公钥。

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`manifest?`](#manifest) | [`BinaryField`](BinaryField.md) | No | — |
| [`manifestSeedHashHex?`](#manifestseedhashhex) | `string` | No | — |
| [`userActivation?`](#useractivation) | `object` | No | 调用文档在发起本请求瞬间的用户激活快照（SDK 从 `navigator.userActivation` 读取）。 |

## Properties

### manifest?

> `optional` **manifest?**: [`BinaryField`](BinaryField.md)

***

### manifestSeedHashHex?

> `optional` **manifestSeedHashHex?**: `string`

***

### userActivation?

> `optional` **userActivation?**: `object`

调用文档在发起本请求瞬间的用户激活快照（SDK 从 `navigator.userActivation`
读取）。这是调用方文档的自报值，不单独构成可信证明：宿主还须以自身
观察的 MessageEvent.userActivation 核对（浏览器提供时必须为激活态），
并与本次连接绑定、一次性消费。无激活一律拒绝。

#### isActive

> **isActive**: `boolean`

#### hasBeenActive

> **hasBeenActive**: `boolean`

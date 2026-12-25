[keymaster-connect](../index.md) / ReceiverRequest

# Interface: ReceiverRequest\<M\>

只由接收端签发的已验证请求；业务代码不能凭同形对象获得回复/执行权。

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`source`](#source) | [`ConnectPeer`](ConnectPeer.md) | Yes | — |
| [`origin`](#origin) | `string` | Yes | 实际浏览器来源；沙箱实例为不透明来源的序列化形式 "null"，不得冒充网站 origin。 |
| [`aud`](#aud) | `string` | Yes | 本次请求可信受众：网站为真实 origin，沙箱实例为 `keymaster-app:<appPublicKeyHex>`。 |
| [`id`](#id) | `string` | Yes | — |
| [`method`](#method) | `M` | Yes | — |
| [`params`](#params) | [`MethodParams`](../type-aliases/MethodParams.md)\<`M`\> | Yes | — |
| [`networkIdentity`](#networkidentity) | [`NetworkIdentity`](NetworkIdentity.md) | Yes | — |
| [`walletGeneration`](#walletgeneration) | `string` | Yes | — |
| [`runGeneration`](#rungeneration) | `string` | Yes | — |
| [`bindingId?`](#bindingid) | `string` | No | — |
| [`userActivation?`](#useractivation) | \{ `isActive`: `boolean`; \} \| `null` | No | 宿主观察到的本次投递激活结论；浏览器未提供证明时为 null（见 ReceiverMessage）。 |
| [`signal`](#signal) | `AbortSignal` | Yes | — |
| [`messageSnapshot`](#messagesnapshot) | `Readonly`\<`Record`\<`string`, `unknown`\>\> | Yes | 已验证业务报文的封包快照（JSON 可往返，不含 payloads 正文），供宿主活动记录。 |

## Type Parameters

### M

`M` *extends* [`ProtocolMethod`](../type-aliases/ProtocolMethod.md) = [`ProtocolMethod`](../type-aliases/ProtocolMethod.md)

## Properties

### source

> `readonly` **source**: [`ConnectPeer`](ConnectPeer.md)

***

### origin

> `readonly` **origin**: `string`

实际浏览器来源；沙箱实例为不透明来源的序列化形式 "null"，不得冒充网站 origin。

***

### aud

> `readonly` **aud**: `string`

本次请求可信受众：网站为真实 origin，沙箱实例为 `keymaster-app:<appPublicKeyHex>`。

***

### id

> `readonly` **id**: `string`

***

### method

> `readonly` **method**: `M`

***

### params

> `readonly` **params**: [`MethodParams`](../type-aliases/MethodParams.md)\<`M`\>

***

### networkIdentity

> `readonly` **networkIdentity**: [`NetworkIdentity`](NetworkIdentity.md)

***

### walletGeneration

> `readonly` **walletGeneration**: `string`

***

### runGeneration

> `readonly` **runGeneration**: `string`

***

### bindingId?

> `readonly` `optional` **bindingId?**: `string`

***

### userActivation?

> `readonly` `optional` **userActivation?**: \{ `isActive`: `boolean`; \} \| `null`

宿主观察到的本次投递激活结论；浏览器未提供证明时为 null（见 ReceiverMessage）。

***

### signal

> `readonly` **signal**: `AbortSignal`

***

### messageSnapshot

> `readonly` **messageSnapshot**: `Readonly`\<`Record`\<`string`, `unknown`\>\>

已验证业务报文的封包快照（JSON 可往返，不含 payloads 正文），供宿主活动记录。

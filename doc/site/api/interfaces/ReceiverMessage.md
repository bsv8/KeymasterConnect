[keymaster-connect](../index.md) / ReceiverMessage

# Interface: ReceiverMessage

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`source`](#source) | `unknown` | Yes | — |
| [`origin`](#origin) | `string` | Yes | — |
| [`data`](#data) | `unknown` | Yes | — |
| [`userActivation?`](#useractivation) | \{ `isActive`: `boolean`; \} \| `null` | No | 宿主在转发前从真实 MessageEvent 读取的用户激活结论（浏览器提供 MessageEvent.userActivation 时的 isActive；不提供时为 null）。 |

## Properties

### source

> **source**: `unknown`

***

### origin

> **origin**: `string`

***

### data

> **data**: `unknown`

***

### userActivation?

> `optional` **userActivation?**: \{ `isActive`: `boolean`; \} \| `null`

宿主在转发前从真实 MessageEvent 读取的用户激活结论（浏览器提供
MessageEvent.userActivation 时的 isActive；不提供时为 null）。
接收端原样带入请求上下文，供宿主在 apps.launch 等手势门禁中核对，
应用自报值不能写入此字段。

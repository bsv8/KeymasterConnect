[keymaster-connect](../index.md) / PaymentPayParams

# Interface: PaymentPayParams

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`clientRequestId`](#clientrequestid) | `string` | Yes | 稳定幂等身份，1–128 ASCII 字符。 |
| [`outputs`](#outputs) | \[[`MapPublicationOutput`](MapPublicationOutput.md)\] \| [`ScriptOutput`](ScriptOutput.md)[] | Yes | 业务输出；单个 MAP 协议输出或非空脚本输出数组，顺序即链上顺序，找零由钱包追加。 |

## Properties

### clientRequestId

> **clientRequestId**: `string`

稳定幂等身份，1–128 ASCII 字符。

***

### outputs

> **outputs**: \[[`MapPublicationOutput`](MapPublicationOutput.md)\] \| [`ScriptOutput`](ScriptOutput.md)[]

业务输出；单个 MAP 协议输出或非空脚本输出数组，顺序即链上顺序，找零由钱包追加。

[keymaster-connect](../index.md) / PaymentPayParams

# Interface: PaymentPayParams

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`clientRequestId`](#clientrequestid) | `string` | Yes | 稳定幂等身份，1–128 ASCII 字符。 |
| [`outputs`](#outputs) | [`PaymentPayOutput`](../type-aliases/PaymentPayOutput.md)[] | Yes | 业务输出（非空有序数组，顺序即链上顺序，找零由钱包追加）。 |

## Properties

### clientRequestId

> **clientRequestId**: `string`

稳定幂等身份，1–128 ASCII 字符。

***

### outputs

> **outputs**: [`PaymentPayOutput`](../type-aliases/PaymentPayOutput.md)[]

业务输出（非空有序数组，顺序即链上顺序，找零由钱包追加）。组合规则：
无数据时为任意个收款输出；bmap 数据输出必须单独出现；
域名报价固定 [p2pkh 付款, data]，域名订单固定 [收款, data]。不接受脚本输出。

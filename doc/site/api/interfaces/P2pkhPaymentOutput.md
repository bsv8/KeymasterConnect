[keymaster-connect](../index.md) / P2pkhPaymentOutput

# Interface: P2pkhPaymentOutput

类型化收款输出：钱包按类型构造标准脚本，App 不提交脚本。金额为非负安全整数（sat）。

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`type`](#type) | `"p2pkh"` | Yes | — |
| [`amount`](#amount) | `number` | Yes | — |
| [`address`](#address) | `string` | Yes | 当前网络的 P2PKH 地址（Base58Check）。 |

## Properties

### type

> **type**: `"p2pkh"`

***

### amount

> **amount**: `number`

***

### address

> **address**: `string`

当前网络的 P2PKH 地址（Base58Check）。

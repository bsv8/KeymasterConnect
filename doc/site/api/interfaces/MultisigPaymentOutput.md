[keymaster-connect](../index.md) / MultisigPaymentOutput

# Interface: MultisigPaymentOutput

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`type`](#type) | `"multisig"` | Yes | — |
| [`amount`](#amount) | `number` | Yes | — |
| [`threshold`](#threshold) | `number` | Yes | 所需签名数，1 ≤ threshold ≤ publicKeys 数量。 |
| [`publicKeys`](#publickeys) | `string`[] | Yes | 公钥顺序即多签脚本顺序；每项为 66 位小写 hex 压缩公钥。 |

## Properties

### type

> **type**: `"multisig"`

***

### amount

> **amount**: `number`

***

### threshold

> **threshold**: `number`

所需签名数，1 ≤ threshold ≤ publicKeys 数量。

***

### publicKeys

> **publicKeys**: `string`[]

公钥顺序即多签脚本顺序；每项为 66 位小写 hex 压缩公钥。

[keymaster-connect](../index.md) / DomainRegistrationQuoteData

# Interface: DomainRegistrationQuoteData

域名注册报价业务字段；钱包按规范字节重建报价脚本并以发布者公钥验签，App 不传脚本。

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`name`](#name) | `string` | Yes | 规范域名（单段名称）。 |
| [`amount`](#amount) | `number` | Yes | 报价金额（sat，正安全整数）；输出 0 的实际付款金额必须与此一致。 |
| [`stopHeight`](#stopheight) | `number` | Yes | 报价截止区块高度（正安全整数）。 |
| [`years`](#years) | `number` | Yes | 注册年限，1–100。 |
| [`buyerPublicKeyHex`](#buyerpublickeyhex) | `string` | Yes | 买方压缩公钥，66 位小写 hex。 |
| [`signature`](#signature) | `string` | Yes | 发布者签名：128 位小写 hex（64 字节 compact 签名）。 |

## Properties

### name

> **name**: `string`

规范域名（单段名称）。

***

### amount

> **amount**: `number`

报价金额（sat，正安全整数）；输出 0 的实际付款金额必须与此一致。

***

### stopHeight

> **stopHeight**: `number`

报价截止区块高度（正安全整数）。

***

### years

> **years**: `number`

注册年限，1–100。

***

### buyerPublicKeyHex

> **buyerPublicKeyHex**: `string`

买方压缩公钥，66 位小写 hex。

***

### signature

> **signature**: `string`

发布者签名：128 位小写 hex（64 字节 compact 签名）。

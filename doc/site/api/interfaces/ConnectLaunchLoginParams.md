[keymaster-connect](../index.md) / ConnectLaunchLoginParams

# Interface: ConnectLaunchLoginParams

钱包启动登录的线上报文：SDK 注入启动 URL 的一次性令牌。
与普通登录报文互斥，不得携带 `text`/`claims`；应用不可自报，通用
`request("connect.login", …)` 同样不能注入。

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`loginChallenge?`](#loginchallenge) | `string` | No | One-time challenge issued by the application backend (32 bytes, lowercase hex). |
| [`launchToken`](#launchtoken) | `string` | Yes | 钱包 launcher 写入启动 URL 的一次性令牌，由 SDK 注入。 |
| [`publicationProof?`](#publicationproof) | `string` | No | 发布来源证明记录字符串；语义与普通登录相同，可选。 |

## Properties

### loginChallenge?

> `optional` **loginChallenge?**: `string`

One-time challenge issued by the application backend (32 bytes, lowercase hex).

***

### launchToken

> **launchToken**: `string`

钱包 launcher 写入启动 URL 的一次性令牌，由 SDK 注入。

***

### publicationProof?

> `optional` **publicationProof?**: `string`

发布来源证明记录字符串；语义与普通登录相同，可选。

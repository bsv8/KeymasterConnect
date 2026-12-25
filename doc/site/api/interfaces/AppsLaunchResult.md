[keymaster-connect](../index.md) / AppsLaunchResult

# Interface: AppsLaunchResult

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`status`](#status) | `"launched"` \| `"focused"` | Yes | launched：新建沙箱实例；focused：已运行实例仅聚焦，不重放业务。 |
| [`appPublicKeyHex`](#apppublickeyhex) | `string` | Yes | — |
| [`manifestSeedHashHex`](#manifestseedhashhex) | `string` | Yes | — |

## Properties

### status

> **status**: `"launched"` \| `"focused"`

launched：新建沙箱实例；focused：已运行实例仅聚焦，不重放业务。

***

### appPublicKeyHex

> **appPublicKeyHex**: `string`

***

### manifestSeedHashHex

> **manifestSeedHashHex**: `string`

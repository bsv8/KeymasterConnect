[keymaster-connect](../index.md) / ConnectEnvelope

# Interface: ConnectEnvelope

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`purpose`](#purpose) | `"identity"` \| `"login-proof"` \| `"intent"` | Yes | — |
| [`appPublicKeyHex`](#apppublickeyhex) | `string` | Yes | — |
| [`origin`](#origin) | `string` | Yes | — |
| [`walletPublicKeyHex`](#walletpublickeyhex) | `string` | Yes | — |
| [`network`](#network) | `"main"` \| `"test"` | Yes | — |
| [`requestId`](#requestid) | `string` | Yes | — |
| [`nonceHex`](#noncehex) | `string` | Yes | — |
| [`iat`](#iat) | `number` | Yes | — |
| [`exp`](#exp) | `number` | Yes | — |
| [`fields`](#fields) | `unknown`[] | Yes | — |

## Properties

### purpose

> **purpose**: `"identity"` \| `"login-proof"` \| `"intent"`

***

### appPublicKeyHex

> **appPublicKeyHex**: `string`

***

### origin

> **origin**: `string`

***

### walletPublicKeyHex

> **walletPublicKeyHex**: `string`

***

### network

> **network**: `"main"` \| `"test"`

***

### requestId

> **requestId**: `string`

***

### nonceHex

> **nonceHex**: `string`

***

### iat

> **iat**: `number`

***

### exp

> **exp**: `number`

***

### fields

> **fields**: `unknown`[]

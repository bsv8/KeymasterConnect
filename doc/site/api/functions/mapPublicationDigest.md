[keymaster-connect](../index.md) / mapPublicationDigest

# Function: mapPublicationDigest()

> **mapPublicationDigest**(`template`, `network`): `Uint8Array`

域隔离摘要：SHA256(tag || tag || networkByte || T)，tag = SHA256(协议域UTF-8)。

## Parameters

### template

`Uint8Array`

### network

`"main"` \| `"test"`

## Returns

`Uint8Array`

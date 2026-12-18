[keymaster-connect](../index.md) / buildMapPublicationScript

# Function: buildMapPublicationScript()

> **buildMapPublicationScript**(`data`, `authorPublicKeyHex`, `signatureHex`): `Uint8Array`

按 MAP v1 规范布局构造完整脚本（签名值由调用方钱包在批准后填入，App 不得指定）。

## Parameters

### data

[`MapPublicationData`](../type-aliases/MapPublicationData.md)

### authorPublicKeyHex

`string`

### signatureHex

`string`

## Returns

`Uint8Array`

[keymaster-connect](../index.md) / verifyMapPublication

# Function: verifyMapPublication()

> **verifyMapPublication**(`tx`, `network`): `boolean`

完整验签：严格解析、恢复模板、摘要并以 author 公钥 low-S 验签；只允许可选标准 P2PKH 找零形状。

## Parameters

### tx

[`MapTemplateTx`](../interfaces/MapTemplateTx.md)

### network

`"main"` \| `"test"`

## Returns

`boolean`

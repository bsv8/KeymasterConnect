[keymaster-connect](../index.md) / MapPublicationData

# Type Alias: MapPublicationData

> **MapPublicationData** = \{ `type`: `"post"`; `format`: [`MapPublicationFormat`](MapPublicationFormat.md) \| `"application/cbor"`; `content`: `string`; `father?`: `never`; \} \| \{ `type`: `"reply"`; `format`: [`MapPublicationFormat`](MapPublicationFormat.md); `content`: `string`; `father`: `string`; \}

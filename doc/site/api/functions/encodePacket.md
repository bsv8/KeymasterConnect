[keymaster-connect](../index.md) / encodePacket

# Function: encodePacket()

> **encodePacket**(`message`, `method`, `direction`): [`ConnectPacket`](../interfaces/ConnectPacket.md)

将业务报文按方法/方向字段表封包；无负载时 payloads 为空数组。

## Parameters

### message

`Record`\<`string`, `unknown`\>

### method

`string`

### direction

[`ConnectPacketDirection`](../type-aliases/ConnectPacketDirection.md)

## Returns

[`ConnectPacket`](../interfaces/ConnectPacket.md)

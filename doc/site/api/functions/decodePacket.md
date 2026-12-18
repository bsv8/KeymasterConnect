[keymaster-connect](../index.md) / decodePacket

# Function: decodePacket()

> **decodePacket**(`packet`, `method`, `direction`): `Record`\<`string`, `unknown`\>

解包并还原业务报文；引用/长度/摘要/未引用附件任一不符即拒绝。

## Parameters

### packet

`unknown`

### method

`string` \| `undefined`

### direction

[`ConnectPacketDirection`](../type-aliases/ConnectPacketDirection.md)

## Returns

`Record`\<`string`, `unknown`\>

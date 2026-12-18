[keymaster-connect](../index.md) / ConnectReceiverOptions

# Interface: ConnectReceiverOptions

## Methods

### peer()

> **peer**(): [`ReceiverPeerPolicy`](../type-aliases/ReceiverPeerPolicy.md)

#### Returns

[`ReceiverPeerPolicy`](../type-aliases/ReceiverPeerPolicy.md)

***

### lifecycle()

> **lifecycle**(): [`ReceiverLifecycle`](ReceiverLifecycle.md)

#### Returns

[`ReceiverLifecycle`](ReceiverLifecycle.md)

***

### identity()

> **identity**(): `Promise`\<[`NetworkIdentity`](NetworkIdentity.md)\>

首次建立连接时读取真实钱包身份；不得从请求参数取值。

#### Returns

`Promise`\<[`NetworkIdentity`](NetworkIdentity.md)\>

***

### send()?

> `optional` **send**(`target`, `origin`, `message`): `void`

接收已封包的业务结果包（{ message, payloads }）；控制帧不走此回调。

#### Parameters

##### target

[`ConnectPeer`](ConnectPeer.md)

##### origin

`string`

##### message

`unknown`

#### Returns

`void`

***

### onMessageSent()?

> `optional` **onMessageSent**(`info`): `void`

观察实际发出的已验证报文快照（不含负载正文）；观察者失败不影响发送。

#### Parameters

##### info

###### kind

`"result"` \| `"event"`

###### context

[`ReceiverRequest`](ReceiverRequest.md)\<`"identity.get"` \| `"intent.sign"` \| `"cipher.encrypt"` \| `"cipher.decrypt"` \| `"payment.pay"` \| `"payment.status"` \| `"chain.get_height"` \| `"chain.list_script_history"` \| `"chain.get_transaction"` \| `"chain.get_transactions"` \| `"chain.list_script_unspent"` \| `"chain.broadcast"` \| `"application.key"` \| `"application.sign_message"` \| `"application.sign_payment"` \| `"bitfs.seller.status"` \| `"msfile.import"` \| `"msfile.content.read"` \| `"bitfs.purchase"` \| `"bitfs.purchase.status"` \| `"bitfs.purchase.open"` \| `"bitfs.purchase.price"` \| `"bitfs.purchase.range"` \| `"bitfs.streamseed.follow"` \| `"bitfs.streamseed.read"` \| `"domain.profiles"` \| `"domain.get_public_key"` \| `"connect.login"` \| `"connect.logout"` \| `"connect.launch"` \| `"channel.publish"` \| `"channel.subscription_set"` \| `"msfile.stat"` \| `"msfile.seed.read"` \| `"msfile.block.read"`\> \| `null`

###### target

[`ConnectPeer`](ConnectPeer.md)

###### origin

`string`

###### message

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### control()?

> `optional` **control**(`target`, `message`): `void`

#### Parameters

##### target

[`ConnectPeer`](ConnectPeer.md)

##### message

[`ProtocolReadyMessage`](ProtocolReadyMessage.md) \| [`ProtocolClosingMessage`](ProtocolClosingMessage.md)

#### Returns

`void`

***

### randomUUID()?

> `optional` **randomUUID**(): `string`

#### Returns

`string`

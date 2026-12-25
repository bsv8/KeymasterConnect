[keymaster-connect](../index.md) / KeymasterBrowserEnvironment

# Interface: KeymasterBrowserEnvironment

Injectable browser primitives used by tests and embedded runtimes.

## Methods

### open()

> **open**(`url`, `target`, `features`): `Window` \| `null`

#### Parameters

##### url

`string`

##### target

`string`

##### features

`string`

#### Returns

`Window` \| `null`

***

### opener()

> **opener**(): `Window` \| `null`

#### Returns

`Window` \| `null`

***

### parent()

> **parent**(): `Window` \| `null`

#### Returns

`Window` \| `null`

***

### addMessageListener()

> **addMessageListener**(`listener`): `void`

#### Parameters

##### listener

(`event`) => `void`

#### Returns

`void`

***

### removeMessageListener()

> **removeMessageListener**(`listener`): `void`

#### Parameters

##### listener

(`event`) => `void`

#### Returns

`void`

***

### setTimeout()

> **setTimeout**(`handler`, `timeoutMs`): `number`

#### Parameters

##### handler

() => `void`

##### timeoutMs

`number`

#### Returns

`number`

***

### clearTimeout()

> **clearTimeout**(`timer`): `void`

#### Parameters

##### timer

`number`

#### Returns

`void`

***

### setInterval()

> **setInterval**(`handler`, `intervalMs`): `number`

#### Parameters

##### handler

() => `void`

##### intervalMs

`number`

#### Returns

`number`

***

### clearInterval()

> **clearInterval**(`timer`): `void`

#### Parameters

##### timer

`number`

#### Returns

`void`

***

### randomUUID()

> **randomUUID**(): `string`

#### Returns

`string`

***

### addPageHideListener()?

> `optional` **addPageHideListener**(`listener`): `void`

页面离开时清理本地资源，不等待远端。

#### Parameters

##### listener

() => `void`

#### Returns

`void`

***

### removePageHideListener()?

> `optional` **removePageHideListener**(`listener`): `void`

#### Parameters

##### listener

() => `void`

#### Returns

`void`

***

### locationHref()?

> `optional` **locationHref**(): `string`

当前文档完整 URL；缺省读 `window.location.href`，用于识别钱包启动参数。

#### Returns

`string`

***

### replaceLocationHref()?

> `optional` **replaceLocationHref**(`href`): `void`

以 replaceState 替换当前 URL（保留 `history.state`）；缺省走真实 history。

#### Parameters

##### href

`string`

#### Returns

`void`

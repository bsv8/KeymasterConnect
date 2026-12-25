[keymaster-connect](../index.md) / MsFileStatAvailableEntry

# Interface: MsFileStatAvailableEntry

## Properties overview

| Property | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| [`status`](#status) | `"available"` | Yes | — |
| [`recommendedFilename`](#recommendedfilename) | `string` | Yes | — |
| [`fileSizeBytes`](#filesizebytes) | `string` | Yes | 十进制字符串形式的 uint64 字节数。 |
| [`mediaType`](#mediatype) | `string` | Yes | — |
| [`description`](#description) | `string` | Yes | 文件当前备注；未填写或已清空时为空字符串。 |

## Properties

### status

> **status**: `"available"`

***

### recommendedFilename

> **recommendedFilename**: `string`

***

### fileSizeBytes

> **fileSizeBytes**: `string`

十进制字符串形式的 uint64 字节数。

***

### mediaType

> **mediaType**: `string`

***

### description

> **description**: `string`

文件当前备注；未填写或已清空时为空字符串。

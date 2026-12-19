import { decode as decodeCbor, encode as encodeCbor, rfc8949EncodeOptions } from "cborg";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import type { MapPublicationData } from "./protocol.js";

const utf8 = new TextEncoder();
const compactSize = 64;

function head(major: number, size: number): Uint8Array {
  const prefix = major << 5;
  if (size < 24) return Uint8Array.of(prefix | size);
  if (size <= 0xff) return Uint8Array.of(prefix | 24, size);
  if (size <= 0xffff) return Uint8Array.of(prefix | 25, size >>> 8, size);
  const bytes = new Uint8Array(5);
  bytes[0] = prefix | 26;
  new DataView(bytes.buffer).setUint32(1, size);
  return bytes;
}

export function validateApplicationPurpose(purpose: string): string {
  const bytes = utf8.encode(purpose);
  if (!bytes.length || bytes.length > 255 || new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== purpose) {
    throw new Error("Invalid application purpose");
  }
  return purpose;
}

export function applicationKeyTweak(purpose: string, publicKeyHex: string): bigint {
  const label = utf8.encode(validateApplicationPurpose(purpose));
  const publicKey = hexToBytes(publicKeyHex);
  if (publicKey.length !== 33) throw new Error("Expected a compressed wallet public key");
  secp256k1.Point.fromBytes(publicKey);
  const hash = sha256(concatBytes(Uint8Array.of(0x82), head(3, label.length), label, head(2, publicKey.length), publicKey));
  const tweak = BigInt("0x" + bytesToHex(hash)) % secp256k1.Point.Fn.ORDER;
  if (tweak === 0n) throw new Error("Application key derivation failed");
  return tweak;
}

export function applicationPublicKey(purpose: string, publicKeyHex: string): string {
  const point = secp256k1.Point.fromHex(publicKeyHex).add(secp256k1.Point.BASE.multiply(applicationKeyTweak(purpose, publicKeyHex)));
  if (point.is0()) throw new Error("Application key derivation failed");
  return point.toHex(true);
}

export function applicationMessageDigest(purpose: string, message: Uint8Array): Uint8Array {
  const label = utf8.encode(validateApplicationPurpose(purpose));
  return sha256(concatBytes(utf8.encode("keymaster.application-message.v1"), head(3, label.length), label, sha256(message)));
}

/* ============== MAP publication v1（协议原生附签） ============== */

/** SDK 请求侧协议标识；链上签名域标签仍为 keymaster.map.publication.v1，禁止混用。 */
export const MAP_PUBLICATION_PROTOCOL = "bmap";
export const MAP_PUBLICATION_VERSION = 1;
/** 未签名 MAP 脚本的签名占位：128 个 ASCII 字符 0。 */
export const MAP_SIGNATURE_PLACEHOLDER = "0".repeat(128);
const MAP_PREFIX = "1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5";
const MAP_HASH64 = /^[0-9a-f]{64}$/u;
const MAP_PUBKEY = /^(02|03)[0-9a-f]{64}$/u;
const MAP_SIGNATURE = /^[0-9a-f]{128}$/u;

function mapPush(value: string): Uint8Array {
  const bytes = utf8.encode(value);
  if (bytes.length === 0 || bytes.length > 255) throw new Error("Invalid MAP field length");
  return bytes.length <= 75 ? concatBytes(Uint8Array.of(bytes.length), bytes) : concatBytes(Uint8Array.of(0x4c, bytes.length), bytes);
}

function assertMapData(data: MapPublicationData): void {
  if (!MAP_HASH64.test(data.content)) throw new Error("Invalid MAP content digest");
  if (data.type === "post") {
    if (data.father !== undefined) throw new Error("MAP post must not carry father");
    if (data.format !== "application/cbor" && data.format !== "text/plain" && data.format !== "text/markdown" && data.format !== "application/json") throw new Error("Invalid MAP format");
    return;
  }
  if (data.type === "reply") {
    const format: string = data.format;
    if (format === "application/cbor") throw new Error("MAP reply must not use CBOR");
    if (data.format !== "text/plain" && data.format !== "text/markdown" && data.format !== "application/json") throw new Error("Invalid MAP format");
    if (!MAP_HASH64.test(data.father)) throw new Error("Invalid MAP father");
    return;
  }
  throw new Error("Invalid MAP type");
}

/** 按 MAP v1 规范布局构造完整脚本（签名值由调用方钱包在批准后填入，App 不得指定）。 */
export function buildMapPublicationScript(data: MapPublicationData, authorPublicKeyHex: string, signatureHex: string): Uint8Array {
  assertMapData(data);
  if (!MAP_PUBKEY.test(authorPublicKeyHex)) throw new Error("Invalid MAP author public key");
  if (!MAP_SIGNATURE.test(signatureHex)) throw new Error("Invalid MAP signature encoding");
  const fields = [
    MAP_PREFIX, "SET", "app", "keymaster", "version", "1",
    "author", authorPublicKeyHex.toLowerCase(), "type", data.type, "format", data.format, "content", data.content,
    ...(data.type === "reply" ? ["father", data.father] : []),
    "signature", signatureHex.toLowerCase(),
  ];
  return concatBytes(Uint8Array.of(0, 0x6a), ...fields.map(mapPush));
}

export interface ParsedMapPublication {
  data: MapPublicationData;
  authorPublicKeyHex: string;
  signatureHex: string;
}

/** 严格解析：最短 push、UTF-8、字段顺序/集合与重编码逐字节一致，任一不符返回 null。 */
export function parseMapPublicationScript(script: Uint8Array): ParsedMapPublication | null {
  if (script.length < 2 || script[0] !== 0 || script[1] !== 0x6a) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const fields: string[] = [];
  let offset = 2;
  while (offset < script.length) {
    const opcode = script[offset++]!;
    let length: number;
    if (opcode <= 75) {
      length = opcode;
    } else if (opcode === 0x4c) {
      if (offset >= script.length) return null;
      length = script[offset++]!;
      if (length <= 75) return null;
    } else {
      return null;
    }
    if (length === 0 || offset + length > script.length) return null;
    try {
      fields.push(decoder.decode(script.subarray(offset, offset + length)));
    } catch {
      return null;
    }
    offset += length;
  }
  if (fields.length !== 16 && fields.length !== 18) return null;
  if (fields[0] !== MAP_PREFIX || fields[1] !== "SET" || fields[2] !== "app" || fields[3] !== "keymaster" ||
    fields[4] !== "version" || fields[5] !== "1" || fields[6] !== "author" || fields[8] !== "type" ||
    fields[10] !== "format" || fields[12] !== "content") return null;
  const author = fields[7]!;
  const type = fields[9]!;
  const format = fields[11]!;
  const content = fields[13]!;
  let cursor = 14;
  let father: string | undefined;
  if (type === "reply") {
    if (fields[cursor] !== "father") return null;
    father = fields[15]!;
    cursor = 16;
  } else if (type !== "post") {
    return null;
  }
  if (fields[cursor] !== "signature" || cursor + 1 !== fields.length - 1) return null;
  const signatureHex = fields[cursor + 1]!;
  if (!MAP_PUBKEY.test(author) || !MAP_SIGNATURE.test(signatureHex)) return null;
  const data: MapPublicationData = type === "post"
    ? { type: "post", format: format as "text/plain" | "text/markdown" | "application/json" | "application/cbor", content }
    : { type: "reply", format: format as "text/plain" | "text/markdown" | "application/json", content, father: father! };
  try {
    assertMapData(data);
  } catch {
    return null;
  }
  const rebuilt = buildMapPublicationScript(data, author, signatureHex);
  if (rebuilt.length !== script.length || rebuilt.some((byte, index) => byte !== script[index])) return null;
  return { data, authorPublicKeyHex: author, signatureHex };
}

export interface MapTemplateInput { txid: string; vout: number; sequence: number; }
export interface MapTemplateOutput { amountSats: bigint; script: Uint8Array; }
export interface MapTemplateTx {
  version: number;
  inputs: MapTemplateInput[];
  outputs: MapTemplateOutput[];
  lockTime: number;
}

function compactSizeBytes(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid compact size");
  if (value < 253) return Uint8Array.of(value);
  if (value <= 0xffff) return Uint8Array.of(0xfd, value & 0xff, (value >>> 8) & 0xff);
  if (value <= 0xffffffff) {
    const bytes = new Uint8Array(5);
    bytes[0] = 0xfe;
    new DataView(bytes.buffer).setUint32(1, value, true);
    return bytes;
  }
  throw new Error("Invalid compact size");
}

function u32le(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error("Invalid uint32");
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

/** 按 MAP v1 模板规则序列化：输入解锁脚本为空（单字节 00），其余字段完整保留。 */
export function buildMapTemplate(tx: MapTemplateTx): Uint8Array {
  if (!tx.inputs.length) throw new Error("MAP template requires at least one input");
  const parts: Uint8Array[] = [u32le(tx.version), compactSizeBytes(tx.inputs.length)];
  for (const input of tx.inputs) {
    const txid = hexToBytes(input.txid);
    if (txid.length !== 32) throw new Error("Invalid template input txid");
    parts.push(txid.slice().reverse(), u32le(input.vout), compactSizeBytes(0), u32le(input.sequence));
  }
  parts.push(compactSizeBytes(tx.outputs.length));
  for (const output of tx.outputs) {
    if (output.amountSats < 0n || output.amountSats > 0xffffffffffffffffn) throw new Error("Invalid template output amount");
    const amount = new Uint8Array(8);
    new DataView(amount.buffer).setBigUint64(0, output.amountSats, true);
    parts.push(amount, compactSizeBytes(output.script.length), output.script);
  }
  parts.push(u32le(tx.lockTime));
  return concatBytes(...parts);
}

/** 域隔离摘要：SHA256(tag || tag || networkByte || T)，tag = SHA256(协议域UTF-8)。 */
export function mapPublicationDigest(template: Uint8Array, network: "main" | "test"): Uint8Array {
  if (network !== "main" && network !== "test") throw new Error("Invalid MAP network");
  const tag = sha256(utf8.encode("keymaster.map.publication.v1"));
  return sha256(concatBytes(tag, tag, Uint8Array.of(network === "test" ? 1 : 0), template));
}

/** 将已签输出的签名值恢复为占位，得到待签模板交易；不一致时抛错。 */
export function restoreMapTemplate(tx: MapTemplateTx): MapTemplateTx {
  const [first, ...rest] = tx.outputs;
  if (!first || first.amountSats !== 0n) throw new Error("MAP template output must be zero value");
  const parsed = parseMapPublicationScript(first.script);
  if (!parsed) throw new Error("Invalid MAP publication template output");
  const placeholder = buildMapPublicationScript(parsed.data, parsed.authorPublicKeyHex, MAP_SIGNATURE_PLACEHOLDER);
  return { ...tx, outputs: [{ amountSats: 0n, script: placeholder }, ...rest] };
}

/** 完整验签：严格解析、恢复模板、摘要并以 author 公钥 low-S 验签；只允许可选标准 P2PKH 找零形状。 */
export function verifyMapPublication(tx: MapTemplateTx, network: "main" | "test"): boolean {
  try {
    if (!tx.outputs.length || tx.outputs.length > 2) return false;
    if (tx.outputs[0]!.amountSats !== 0n) return false;
    if (tx.outputs.length === 2) {
      const change = tx.outputs[1]!.script;
      const isP2pkh = change.length === 25 && change[0] === 0x76 && change[1] === 0xa9 && change[2] === 0x14 && change[23] === 0x88 && change[24] === 0xac;
      if (!isP2pkh || tx.outputs[1]!.amountSats <= 0n) return false;
    }
    const parsed = parseMapPublicationScript(tx.outputs[0]!.script);
    if (!parsed || parsed.signatureHex === MAP_SIGNATURE_PLACEHOLDER) return false;
    const signature = hexToBytes(parsed.signatureHex);
    const s = BigInt("0x" + bytesToHex(signature.subarray(32)));
    const curveOrder = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    if (s <= 0n || s > curveOrder / 2n) return false;
    const template = buildMapTemplate(restoreMapTemplate(tx));
    const digest = mapPublicationDigest(template, network);
    return secp256k1.verify(signature, digest, hexToBytes(parsed.authorPublicKeyHex), { prehash: false });
  } catch {
    return false;
  }
}


/* ============== 通用签名信封（keymaster.connect.envelope.v1） ============== */

export const CONNECT_ENVELOPE_DOMAIN = "keymaster.connect.envelope.v1";
export const CONNECT_ENVELOPE_PURPOSES = ["identity", "login-proof", "intent"] as const;
export type ConnectEnvelopePurpose = (typeof CONNECT_ENVELOPE_PURPOSES)[number];

export interface ConnectEnvelope {
  purpose: ConnectEnvelopePurpose;
  appPublicKeyHex: string;
  origin: string;
  walletPublicKeyHex: string;
  network: "main" | "test";
  requestId: string;
  nonceHex: string;
  iat: number;
  exp: number;
  fields: unknown[];
}

const ENVELOPE_PUBKEY = /^(02|03)[0-9a-f]{64}$/u;
const ENVELOPE_NONCE = /^[0-9a-f]{32}$/u;

function encodeCborCanonical(value: unknown): Uint8Array {
  return encodeCbor(value as never, rfc8949EncodeOptions);
}

export function decodeConnectEnvelope(bytes: Uint8Array): ConnectEnvelope | null {
  if (!bytes.length || bytes.length > 8192) return null;
  let value: unknown;
  try {
    value = decodeCbor(bytes);
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length < 10) return null;
  const [domain, purpose, appPublicKeyHex, origin, walletPublicKeyHex, network, requestId, nonceHex, iat, exp, ...fields] = value;
  if (domain !== CONNECT_ENVELOPE_DOMAIN) return null;
  if (purpose !== "identity" && purpose !== "login-proof" && purpose !== "intent") return null;
  if (typeof appPublicKeyHex !== "string" || !ENVELOPE_PUBKEY.test(appPublicKeyHex)) return null;
  if (typeof origin !== "string" || !origin) return null;
  if (typeof walletPublicKeyHex !== "string" || !ENVELOPE_PUBKEY.test(walletPublicKeyHex)) return null;
  try {
    secp256k1.Point.fromHex(appPublicKeyHex);
    secp256k1.Point.fromHex(walletPublicKeyHex);
  } catch { return null; }
  if (network !== "main" && network !== "test") return null;
  if (typeof requestId !== "string" || !requestId || utf8.encode(requestId).length > 256) return null;
  if (typeof nonceHex !== "string" || !ENVELOPE_NONCE.test(nonceHex)) return null;
  if (typeof iat !== "number" || typeof exp !== "number" || !Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || iat < 0 || exp <= iat || exp - iat > 300) return null;
  if (purpose === "identity") {
    if (fields.length !== 2 || typeof fields[0] !== "string" || !fields[0] || !Array.isArray(fields[1])) return null;
  } else if (purpose === "login-proof") {
    if (fields.length !== 1 || typeof fields[0] !== "string" || !/^[0-9a-f]{64}$/u.test(fields[0])) return null;
  } else {
    if (fields.length !== 3 || typeof fields[0] !== "string" || !fields[0] || !(fields[1] instanceof Uint8Array) || fields[1].length !== 32 || typeof fields[2] !== "string" || !fields[2]) return null;
  }
  const decoded: ConnectEnvelope = {
    purpose, appPublicKeyHex, origin, walletPublicKeyHex, network, requestId, nonceHex, iat, exp, fields,
  };
  const rebuilt = encodeCborCanonical([
    CONNECT_ENVELOPE_DOMAIN, decoded.purpose, decoded.appPublicKeyHex, decoded.origin,
    decoded.walletPublicKeyHex, decoded.network, decoded.requestId, decoded.nonceHex,
    decoded.iat, decoded.exp, ...decoded.fields,
  ]);
  if (rebuilt.length !== bytes.length || rebuilt.some((byte, index) => byte !== bytes[index])) return null;
  return decoded;
}

export function verifyConnectEnvelopeSignature(envelope: Uint8Array, signature: Uint8Array, walletPublicKeyHex: string): boolean {
  if (signature.length !== 64 || !ENVELOPE_PUBKEY.test(walletPublicKeyHex.toLowerCase())) return false;
  try {
    return secp256k1.verify(new Uint8Array(signature), sha256(envelope), hexToBytes(walletPublicKeyHex.toLowerCase()), { prehash: false });
  } catch {
    return false;
  }
}

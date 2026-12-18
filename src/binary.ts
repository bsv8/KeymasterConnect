import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { BinaryField } from "./protocol.js";

/** Wraps bytes in the explicit binary field required by Connect V1. */
export function binary(bytes: ArrayBuffer | ArrayBufferView, mime?: string): BinaryField {
  const view = bytes instanceof ArrayBuffer
    ? new Uint8Array(bytes)
    : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return {
    $type: "binary",
    bytes: copy.buffer,
    ...(mime ? { mime } : {})
  };
}

/** Returns an immutable byte copy of a Connect binary field. */
export function binaryBytes(field: BinaryField): Uint8Array {
  if (field.$type !== "binary" || !(field.bytes instanceof ArrayBuffer)) {
    throw new TypeError("Expected a Keymaster BinaryField");
  }
  return new Uint8Array(field.bytes.slice(0));
}

/** Encodes UTF-8 text as a Connect binary field. */
export function binaryText(value: string, mime = "text/plain;charset=utf-8"): BinaryField {
  return binary(new TextEncoder().encode(value), mime);
}

/** Decodes a Connect binary field as UTF-8 text. */
export function binaryToText(field: BinaryField): string {
  return new TextDecoder().decode(binaryBytes(field));
}

/* ============== Packet 编解码（报文与负载分离） ============== */

export interface PayloadRef {
  $payload: number;
  size: number;
  mime?: string;
  sha256?: string;
}

export interface ConnectPacket {
  message: Record<string, unknown>;
  payloads: ArrayBuffer[];
}

export type ConnectPacketDirection = "request" | "result" | "event";

type FieldKind = "binaryPayload" | "binaryRetained" | "bytesPayload" | "hexPayload" | "jsonPayload";
interface FieldSpec { path: readonly (string | "*")[]; kind: FieldKind; }

const PACKET_SPECS: Record<string, { request?: FieldSpec[]; result?: FieldSpec[]; event?: FieldSpec[] }> = {
  "msfile.import": { request: [{ path: ["params", "content"], kind: "binaryPayload" }] },
  "msfile.content.read": { result: [{ path: ["result", "seed"], kind: "binaryPayload" }, { path: ["result", "content"], kind: "binaryPayload" }] },
  "bitfs.purchase": { result: [{ path: ["result", "seed"], kind: "binaryPayload" }, { path: ["result", "content"], kind: "binaryPayload" }] },
  "msfile.seed.read": { result: [{ path: ["result", "content"], kind: "binaryPayload" }] },
  "msfile.block.read": { result: [{ path: ["result", "content"], kind: "binaryPayload" }] },
  "bitfs.purchase.range": { result: [{ path: ["result", "content"], kind: "binaryPayload" }] },
  "bitfs.streamseed.read": { result: [{ path: ["result", "content"], kind: "binaryPayload" }] },
  "cipher.encrypt": {
    request: [{ path: ["params", "content"], kind: "binaryPayload" }],
    result: [{ path: ["result", "cipherbytes"], kind: "binaryPayload" }, { path: ["result", "nonce"], kind: "binaryRetained" }],
  },
  "cipher.decrypt": {
    request: [{ path: ["params", "cipherbytes"], kind: "binaryPayload" }, { path: ["params", "nonce"], kind: "binaryRetained" }],
    result: [{ path: ["result", "content"], kind: "binaryPayload" }],
  },
  "chain.broadcast": { request: [{ path: ["params", "rawTxHex"], kind: "hexPayload" }] },
  "chain.get_transaction": {
    request: [{ path: ["params", "observedRawTxHex"], kind: "hexPayload" }],
    result: [{ path: ["result", "rawTxHex"], kind: "hexPayload" }],
  },
  "chain.get_transactions": { result: [{ path: ["result", "entries", "*", "rawTxHex"], kind: "hexPayload" }] },
  "application.sign_payment": {
    request: [{ path: ["params", "rawTxHex"], kind: "hexPayload" }],
    result: [{ path: ["result", "rawTxHex"], kind: "hexPayload" }],
  },
  "application.sign_message": {
    request: [{ path: ["params", "message"], kind: "binaryPayload" }],
    result: [{ path: ["result", "signature"], kind: "binaryRetained" }],
  },
  "channel.publish": { request: [{ path: ["params", "content"], kind: "jsonPayload" }], result: [{ path: ["result", "signedMessage"], kind: "bytesPayload" }] },
  "identity.get": {
    result: [
      { path: ["result", "identityEnvelope"], kind: "binaryRetained" },
      { path: ["result", "signature"], kind: "binaryRetained" },
      { path: ["result", "subject", "publicKey"], kind: "binaryRetained" },
    ],
  },
  "intent.sign": {
    result: [
      { path: ["result", "signedEnvelope"], kind: "binaryRetained" },
      { path: ["result", "signature"], kind: "binaryRetained" },
    ],
  },
  "connect.login": { result: [{ path: ["result", "loginProof", "envelope"], kind: "binaryRetained" }, { path: ["result", "loginProof", "signature"], kind: "binaryRetained" }] },
  "connect.launch": { result: [{ path: ["result", "loginProof", "envelope"], kind: "binaryRetained" }, { path: ["result", "loginProof", "signature"], kind: "binaryRetained" }] },
  "channel.message_received": {
    event: [
      { path: ["data", "content"], kind: "jsonPayload" },
      { path: ["data", "rawEnvelope"], kind: "bytesPayload" },
    ],
  },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && !(value instanceof ArrayBuffer) && !(value instanceof Uint8Array);
}

function getTargets(root: Record<string, unknown>, path: readonly (string | "*")[]): { parent: Record<string, unknown> | unknown[]; key: string | number }[] {
  let current: { parent: Record<string, unknown> | unknown[]; key: string | number }[] = [{ parent: root, key: "" }];
  // root 本身作为虚拟父级：首段在 root 上查找
  let nodes: unknown[] = [root];
  for (const segment of path) {
    const next: unknown[] = [];
    const targets: { parent: Record<string, unknown> | unknown[]; key: string | number }[] = [];
    for (const node of nodes) {
      if (segment === "*") {
        if (!Array.isArray(node)) continue;
        node.forEach((item, index) => { targets.push({ parent: node, key: index }); next.push(item); });
      } else {
        if (!isPlainObject(node) || !(segment in node)) continue;
        targets.push({ parent: node, key: segment });
        next.push(node[segment]);
      }
    }
    if (targets.length === 0 && segment !== path[path.length - 1]) return [];
    current = targets;
    nodes = next;
    if (segment === path[path.length - 1]) return current;
  }
  return current;
}

function getValue(target: { parent: Record<string, unknown> | unknown[]; key: string | number }): unknown {
  return (target.parent as Record<string, unknown>)[target.key as string];
}

function setValue(target: { parent: Record<string, unknown> | unknown[]; key: string | number }, value: unknown): void {
  (target.parent as Record<string, unknown>)[target.key as string] = value;
}

function exactBytes(view: Uint8Array): ArrayBuffer {
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}


function encodeFieldValue(value: unknown, kind: FieldKind, payloads: ArrayBuffer[], createdRefs?: PayloadRef[]): unknown {
  if (kind === "binaryPayload") {
    const field = value as BinaryField;
    const bytes = binaryBytes(field);
    const buffer = exactBytes(bytes);
    payloads.push(buffer);
    const ref: PayloadRef = { $payload: payloads.length - 1, size: buffer.byteLength, ...(field.mime ? { mime: field.mime } : {}) };
    createdRefs?.push(ref);
    return ref;
  }
  if (kind === "binaryRetained") {
    const field = value as BinaryField;
    const bytes = binaryBytes(field);
    return { $type: "binary", hex: Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(""), ...(field.mime ? { mime: field.mime } : {}) };
  }
  if (kind === "bytesPayload") {
    if (!(value instanceof Uint8Array)) throw new TypeError("Expected Uint8Array payload field");
    const buffer = exactBytes(value);
    payloads.push(buffer);
    const ref: PayloadRef = { $payload: payloads.length - 1, size: buffer.byteLength };
    createdRefs?.push(ref);
    return ref;
  }
  if (kind === "hexPayload") {
    if (typeof value !== "string" || value.length % 2 !== 0 || !/^[0-9a-fA-F]*$/u.test(value)) throw new TypeError("Expected hex payload field");
    const bytes = Uint8Array.from((value.match(/../g) || []).map(b => parseInt(b, 16)));
    const buffer = exactBytes(bytes);
    payloads.push(buffer);
    const ref: PayloadRef = { $payload: payloads.length - 1, size: buffer.byteLength };
    createdRefs?.push(ref);
    return ref;
  }
  // jsonPayload
  const buffer = exactBytes(new TextEncoder().encode(JSON.stringify(value)));
  payloads.push(buffer);
  const ref: PayloadRef = { $payload: payloads.length - 1, size: buffer.byteLength };
  createdRefs?.push(ref);
  return ref;
}

function resolvePayloadRef(value: unknown, payloads: readonly ArrayBuffer[], used: Set<number>): { bytes: Uint8Array; ref: PayloadRef } {
  if (!isPlainObject(value)) throw new TypeError("Invalid payload reference");
  const ref = value as unknown as PayloadRef;
  for (const key of Object.keys(ref)) {
    if (key !== "$payload" && key !== "size" && key !== "mime" && key !== "sha256") throw new TypeError("Invalid payload reference field");
  }
  if (!Number.isInteger(ref.$payload) || ref.$payload < 0 || ref.$payload >= payloads.length) throw new TypeError("Payload index out of range");
  if (used.has(ref.$payload)) throw new TypeError("Duplicate payload reference");
  const payload = payloads[ref.$payload]!;
  if (!(payload instanceof ArrayBuffer)) throw new TypeError("Payload must be ArrayBuffer");
  if (ref.size !== payload.byteLength) throw new TypeError("Payload size mismatch");
  if (ref.sha256 !== undefined) {
    if (typeof ref.sha256 !== "string" || !/^[0-9a-f]{64}$/u.test(ref.sha256)) throw new TypeError("Invalid payload sha256");
    if (bytesToHex(sha256(new Uint8Array(payload))) !== ref.sha256) throw new TypeError("Packet payload sha256 mismatch");
  }
  used.add(ref.$payload);
  return { bytes: new Uint8Array(payload), ref };
}

function decodeFieldValue(value: unknown, kind: FieldKind, payloads: readonly ArrayBuffer[], used: Set<number>): unknown {
  if (kind === "binaryRetained") {
    if (!isPlainObject(value) || value.$type !== "binary" || typeof value.hex !== "string" || !/^[0-9a-f]*$/u.test(value.hex) || value.hex.length % 2 !== 0) {
      throw new TypeError("Invalid retained binary field");
    }
    const bytes = Uint8Array.from((value.hex.match(/../g) || []).map(b => parseInt(b, 16)));
    return { $type: "binary", bytes: exactBytes(bytes), ...(typeof value.mime === "string" ? { mime: value.mime } : {}) };
  }
  const { bytes, ref } = resolvePayloadRef(value, payloads, used);
  if (kind === "binaryPayload") {
    return { $type: "binary", bytes: exactBytes(bytes), ...(ref.mime ? { mime: ref.mime } : {}) };
  }
  if (kind === "bytesPayload") return new Uint8Array(exactBytes(bytes));
  if (kind === "hexPayload") return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  // jsonPayload
  return JSON.parse(new TextDecoder().decode(bytes));
}

function isOpReturnScriptHex(script: string): boolean {
  if (script.length % 2 !== 0 || !/^[0-9a-fA-F]*$/u.test(script)) return false;
  const bytes = Uint8Array.from((script.match(/../g) || []).map(b => parseInt(b, 16)));
  return isOpReturnScriptBytes(bytes);
}

/** 完整 OP_RETURN push 序列才整体提取；部分解析失败按普通保留脚本处理。兼容 6a 与 00 6a 前缀，与 script.ts 解释器口径一致。 */
function isOpReturnScriptBytes(bytes: Uint8Array): boolean {
  if (!bytes.length) return false;
  let i: number;
  if (bytes[0] === 0x6a) i = 1;
  else if (bytes[0] === 0x00 && bytes[1] === 0x6a) i = 2;
  else return false;
  while (i < bytes.length) {
    const op = bytes[i]!;
    if (op === 0x00) { i += 1; continue; }
    if (op >= 0x01 && op <= 0x4b) { if (i + 1 + op > bytes.length) return false; i += 1 + op; continue; }
    if (op === 0x4c) { if (i + 1 >= bytes.length) return false; const n = bytes[i + 1]!; if (i + 2 + n > bytes.length) return false; i += 2 + n; continue; }
    if (op === 0x4d) { if (i + 2 >= bytes.length) return false; const n = bytes[i + 1]! + bytes[i + 2]! * 256; if (i + 3 + n > bytes.length) return false; i += 3 + n; continue; }
    if (op === 0x4e) { if (i + 4 >= bytes.length) return false; const n = bytes[i + 1]! + bytes[i + 2]! * 256 + bytes[i + 3]! * 65536 + bytes[i + 4]! * 16777216; if (i + 5 + n > bytes.length) return false; i += 5 + n; continue; }
    return false;
  }
  return i === bytes.length;
}

function extractOpReturnScriptField(parent: Record<string, unknown>, key: string, payloads: ArrayBuffer[], createdRefs?: PayloadRef[]): void {
  const script = parent[key];
  if (typeof script !== "string" || !isOpReturnScriptHex(script)) return;
  const bytes = Uint8Array.from((script.match(/../g) || []).map(b => parseInt(b, 16)));
  const buffer = exactBytes(bytes);
  payloads.push(buffer);
  const ref: PayloadRef = { $payload: payloads.length - 1, size: buffer.byteLength };
  createdRefs?.push(ref);
  parent[key] = ref;
}

function encodeRetainedClaimsDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(encodeRetainedClaimsDeep);
  if (isPlainObject(value)) {
    if (value.$type === "binary" && value.bytes instanceof ArrayBuffer) {
      const bytes = new Uint8Array(value.bytes);
      return { $type: "binary", hex: Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(""), ...(typeof value.mime === "string" ? { mime: value.mime } : {}) };
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeRetainedClaimsDeep(v)]));
  }
  return value;
}

function decodeRetainedClaimsDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeRetainedClaimsDeep);
  if (isPlainObject(value)) {
    if (value.$type === "binary" && typeof value.hex === "string") {
      if (!/^[0-9a-f]*$/u.test(value.hex) || value.hex.length % 2 !== 0) throw new TypeError("Invalid retained binary field");
      const bytes = Uint8Array.from((value.hex.match(/../g) || []).map(b => parseInt(b, 16)));
      return { $type: "binary", bytes: exactBytes(bytes), ...(typeof value.mime === "string" ? { mime: value.mime } : {}) };
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeRetainedClaimsDeep(v)]));
  }
  return value;
}

function applyRetainedClaims(message: Record<string, unknown>, mode: "encode" | "decode"): void {
  const result = message.result as Record<string, unknown> | undefined;
  if (!isPlainObject(result) || !("resolvedClaims" in result)) return;
  result.resolvedClaims = mode === "encode" ? encodeRetainedClaimsDeep(result.resolvedClaims) : decodeRetainedClaimsDeep(result.resolvedClaims);
}

function applyPacketSpecs(message: Record<string, unknown>, specs: FieldSpec[], mode: "encode" | "decode", payloads: ArrayBuffer[], used?: Set<number>, createdRefs?: PayloadRef[]): void {
  for (const spec of specs) {
    for (const target of getTargets(message, spec.path)) {
      const value = getValue(target);
      if (value === undefined) continue;
      if (mode === "encode") {
        const placeholder = encodeFieldValue(value, spec.kind, payloads, createdRefs);
        setValue(target, placeholder);
      } else {
        setValue(target, decodeFieldValue(value, spec.kind, payloads, used!));
      }
    }
  }
}

/** 将业务报文按方法/方向字段表封包；无负载时 payloads 为空数组。 */
export function encodePacket(message: Record<string, unknown>, method: string, direction: ConnectPacketDirection): ConnectPacket {
  const cloned = structuredClone(message) as Record<string, unknown>;
  const payloads: ArrayBuffer[] = [];
  const createdRefs: PayloadRef[] = [];
  const specs = PACKET_SPECS[method]?.[direction] ?? [];
  applyPacketSpecs(cloned, specs, "encode", payloads, undefined, createdRefs);
  // 特殊字段：intent 内容按类型分流，payment OP_RETURN 脚本整体提取
  if (method === "intent.sign" && direction === "request") {
    const params = cloned.params as Record<string, unknown> | undefined;
    if (params && "content" in params) {
      const kind: FieldKind = params.contentType === "application/vnd.keymaster.domain-intent+json" ? "binaryRetained" : "binaryPayload";
      const target = { parent: params, key: "content" };
      setValue(target, encodeFieldValue(getValue(target), kind, payloads, createdRefs));
    }
  }
  if (method === "payment.pay" && direction === "request") {
    const params = cloned.params as Record<string, unknown> | undefined;
    const outputs = params?.outputs;
    if (Array.isArray(outputs)) {
      for (const output of outputs) {
        if (isPlainObject(output)) extractOpReturnScriptField(output, "script", payloads, createdRefs);
      }
    }
  }
  if (direction === "request" && (method === "chain.list_script_history" || method === "chain.list_script_unspent")) {
    const params = cloned.params as Record<string, unknown> | undefined;
    if (params) extractOpReturnScriptField(params, "script", payloads, createdRefs);
  }
  if (direction === "result" && (method === "identity.get" || method === "connect.login" || method === "connect.launch")) {
    applyRetainedClaims(cloned, "encode");
  }
  // 仅为本包在字段路径上创建的引用补内容摘要；不递归搜索用户 JSON 中的同名字段。
  for (const ref of createdRefs) {
    ref.sha256 = bytesToHex(sha256(new Uint8Array(payloads[ref.$payload]!)));
  }
  return { message: cloned, payloads };
}

/** 解包并还原业务报文；引用/长度/摘要/未引用附件任一不符即拒绝。 */
export function decodePacket(packet: unknown, method: string | undefined, direction: ConnectPacketDirection): Record<string, unknown> {
  if (!isPlainObject(packet) || !isPlainObject(packet.message) || !Array.isArray(packet.payloads)) {
    throw new TypeError("Invalid Connect packet");
  }
  const payloads = packet.payloads as unknown[];
  for (const payload of payloads) {
    if (!(payload instanceof ArrayBuffer)) throw new TypeError("Packet payload must be ArrayBuffer");
  }
  const cloned = structuredClone(packet.message) as Record<string, unknown>;
  const used = new Set<number>();
  const specs = method ? (PACKET_SPECS[method]?.[direction] ?? []) : [];
  applyPacketSpecs(cloned, specs, "decode", payloads as ArrayBuffer[], used);
  if (method === "intent.sign" && direction === "request") {
    const params = cloned.params as Record<string, unknown> | undefined;
    if (params && "content" in params) {
      const kind: FieldKind = params.contentType === "application/vnd.keymaster.domain-intent+json" ? "binaryRetained" : "binaryPayload";
      setValue({ parent: params, key: "content" }, decodeFieldValue(getValue({ parent: params, key: "content" }), kind, payloads as ArrayBuffer[], used));
    }
  }
  if (method === "payment.pay" && direction === "request") {
    const params = cloned.params as Record<string, unknown> | undefined;
    const outputs = params?.outputs;
    if (Array.isArray(outputs)) {
      for (const output of outputs) {
        if (!isPlainObject(output)) continue;
        const script = output.script;
        if (typeof script === "string") {
          // 应当摘取的 OP_RETURN 数据脚本不得以内联 Hex 进入报文。
          if (isOpReturnScriptHex(script)) throw new TypeError("OP_RETURN script must be carried as packet payload");
          continue;
        }
        if (!isPlainObject(script) || !("$payload" in script)) continue;
        const { bytes } = resolvePayloadRef(script, payloads as ArrayBuffer[], used);
        output.script = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
      }
    }
  }
  if (direction === "request" && (method === "chain.list_script_history" || method === "chain.list_script_unspent")) {
    const params = cloned.params as Record<string, unknown> | undefined;
    if (params) {
      const script = params.script;
      if (typeof script === "string") {
        if (isOpReturnScriptHex(script)) throw new TypeError("OP_RETURN script must be carried as packet payload");
      } else if (isPlainObject(script) && "$payload" in script) {
        const { bytes } = resolvePayloadRef(script, payloads as ArrayBuffer[], used);
        params.script = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
      }
    }
  }
  if (direction === "result" && (method === "identity.get" || method === "connect.login" || method === "connect.launch")) {
    applyRetainedClaims(cloned, "decode");
  }
  if (used.size !== payloads.length) throw new TypeError("Unreferenced packet payload");
  // 负载摘要已在 resolvePayloadRef 按字段路径逐个校验；禁止解包后递归识别用户 JSON 中的 $payload。
  return cloned;
}

export function isConnectPacket(value: unknown): value is ConnectPacket {
  return isPlainObject(value) && isPlainObject((value as unknown as ConnectPacket).message) && Array.isArray((value as unknown as ConnectPacket).payloads);
}

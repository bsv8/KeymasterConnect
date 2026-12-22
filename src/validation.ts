import { ens_normalize } from "@adraffy/ens-normalize";
import { sha256 } from "@noble/hashes/sha2.js";
import { validateApplicationPurpose } from "./signing.js";
import * as P from "./protocol.js";

import {
  validateNetworkIdentity, PROTOCOL_VERSION, PROTOCOL_METHODS,
  isValidMsFileSourceId,
  type NetworkIdentity, type JSONValue, type ChannelPublishParams, type ChannelSubscriptionSetParams,
  type MsFileStatParams, type MsFileSeedReadParams,
  type MsFileBlockReadParams, type BinaryField, type ProtocolErrorCode, type IdentityGetParams,
  type IntentSignParams, type CipherEncryptParams, type CipherDecryptParams, type P2pkhTransferAssetId,
  type PaymentPayParams, type PaymentStatusParams,
  type ConnectLoginParams, type ConnectLogoutParams, type ConnectLaunchParams, type AppsLaunchParams,
  type ProtocolMethod, type ProtocolRequestMessage,
} from "./protocol.js";
/** 校验失败：抛出的对象。service 会捕获并组装 ProtocolError。 */
export class ProtocolValidationError extends Error {
    readonly code: ProtocolErrorCode;
    constructor(code: ProtocolErrorCode, message: string) {
        super(message);
        this.code = code;
        this.name = "ProtocolValidationError";
    }
}

function validateIdentityGetParams(raw: unknown): IdentityGetParams {
    const obj = expectObject(raw, "identity.get params");
    const aud = expectString(obj.aud, "aud");
    const iat = expectInteger(obj.iat, "iat");
    const exp = expectInteger(obj.exp, "exp");
    const text = expectString(obj.text, "text");
    if (exp <= iat) {
        throw new ProtocolValidationError("invalid_request", "exp must be greater than iat");
    }
    if (obj.claims !== undefined) {
        if (!Array.isArray(obj.claims)) {
            throw new ProtocolValidationError("invalid_request", "claims must be an array of strings");
        }
        for (const c of obj.claims) {
            if (typeof c !== "string") {
                throw new ProtocolValidationError("invalid_request", "claims entries must be strings");
            }
        }
    }
    return { aud, iat, exp, text, claims: obj.claims as string[] | undefined };
}

function validateIntentSignParams(raw: unknown): IntentSignParams {
    const obj = expectObject(raw, "intent.sign params");
    const aud = expectString(obj.aud, "aud");
    const iat = expectInteger(obj.iat, "iat");
    const exp = expectInteger(obj.exp, "exp");
    const text = expectString(obj.text, "text");
    const contentType = expectString(obj.contentType, "contentType");
    if (exp <= iat) {
        throw new ProtocolValidationError("invalid_request", "exp must be greater than iat");
    }
    const content = parseBinaryField(obj.content, "content");
    return { aud, iat, exp, text, contentType, content };
}

function validateCipherEncryptParams(raw: unknown): CipherEncryptParams {
    const obj = expectObject(raw, "cipher.encrypt params");
    const text = expectString(obj.text, "text");
    const contentType = expectString(obj.contentType, "contentType");
    const content = parseBinaryField(obj.content, "content");
    return { text, contentType, content };
}

function validateCipherDecryptParams(raw: unknown): CipherDecryptParams {
    const obj = expectObject(raw, "cipher.decrypt params");
    const text = expectString(obj.text, "text");
    const nonce = parseBinaryField(obj.nonce, "nonce");
    const cipherbytes = parseBinaryField(obj.cipherbytes, "cipherbytes");
    return { text, nonce, cipherbytes };
}

/** 严格比较 `aud` 与 `event.origin`；不补端口 / 不 lower host。 */
export function assertOriginMatches(aud: string, eventOrigin: string): void {
    if (aud !== eventOrigin) {
        throw new ProtocolValidationError("invalid_origin", "aud does not match event origin");
    }
}

function domainServiceID(params: Record<string, unknown>, input: string): string | undefined {
    if (Object.keys(params).some(key => key !== input && key !== "serviceId")) {
        throw new ProtocolValidationError("invalid_request", "Unexpected domain query parameter");
    }
    const id = params.serviceId;
    if (id !== undefined && (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(id))) {
        throw new ProtocolValidationError("invalid_request", "Invalid domain service ID");
    }
    return id;
}

function validateDomainProfilesParams(params: Record<string, unknown>): P.DomainProfilesParams {
    const serviceId = domainServiceID(params, "publicKeys");
    const keys = params.publicKeys;
    if (!Array.isArray(keys) || keys.length > P.DOMAIN_MAX_PROFILES) {
        throw new ProtocolValidationError("invalid_request", "Expected up to 100 public keys");
    }
    const publicKeys = Array.from(keys, key => {
        if (typeof key !== "string") throw new ProtocolValidationError("invalid_request", "Public keys must be strings");
        return key;
    });
    return { publicKeys, serviceId };
}

/* ============== Connect v1 payment.pay / payment.status ============== */
const MAP_FORMATS = new Set(["text/plain", "text/markdown", "application/json"]);
const HASH64 = /^[0-9a-f]{64}$/u;

const COMPRESSED_PUBKEY = /^(02|03)[0-9a-f]{64}$/u;
const SIGNATURE128 = /^[0-9a-f]{128}$/u;
const ORDER_ID = /^[0-9a-f]{32}$/u;

function paymentReject(message: string): never {
    throw new ProtocolValidationError("invalid_request", message);
}

function expectOnlyFields(item: Record<string, unknown>, allowed: string[], label: string): void {
    for (const key of Object.keys(item))
        if (!allowed.includes(key))
            paymentReject(`${label} contains an unsupported field`);
}

function paymentAmount(value: unknown, label: string): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
        paymentReject(`${label} must be a non-negative safe integer`);
    return value;
}

function positiveAmount(value: unknown, label: string): number {
    const amount = paymentAmount(value, label);
    if (amount < 1) paymentReject(`${label} must be a positive safe integer`);
    return amount;
}

function compressedPublicKey(value: unknown, label: string): string {
    if (typeof value !== "string" || !COMPRESSED_PUBKEY.test(value))
        paymentReject(`${label} must be a 66-character lowercase compressed public key`);
    return value;
}

/** 网络无关的 P2PKH Base58Check 校验（版本字节 0x00 主网或 0x6f 测试网）；当前网络匹配由钱包复验。 */
function isP2pkhAddress(value: string): boolean {
    if (!value || value.length < 26 || value.length > 35) return false;
    let bytes: Uint8Array;
    try {
        bytes = base58Decode(value);
    } catch {
        return false;
    }
    if (bytes.length !== 25) return false;
    if (bytes[0] !== 0x00 && bytes[0] !== 0x6f) return false;
    const checksum = sha256(sha256(bytes.subarray(0, 21)));
    for (let i = 0; i < 4; i++) if (bytes[21 + i] !== checksum[i]) return false;
    return true;
}

function validateMapPublicationData(raw: unknown, label: string): P.MapPublicationData {
    const data = expectObject(raw, label);
    expectOnlyFields(data, ["type", "format", "content", "father"], label);
    const type = data.type;
    const format = data.format;
    const content = data.content;
    if (typeof content !== "string" || !HASH64.test(content))
        paymentReject(`${label}.content must be a 64-character lowercase hex digest`);
    if (type === "post") {
        if ("father" in data)
            paymentReject(`${label}.father is not allowed for post`);
        if (format !== "application/cbor" && !(typeof format === "string" && MAP_FORMATS.has(format)))
            paymentReject(`${label}.format is unsupported`);
        return { type: "post", format: format as P.MapPublicationFormat | "application/cbor", content: content as string };
    }
    if (type === "reply") {
        if (typeof format !== "string" || !MAP_FORMATS.has(format))
            paymentReject(`${label}.format is unsupported`);
        if (typeof data.father !== "string" || !HASH64.test(data.father))
            paymentReject(`${label}.father must be a 64-character lowercase hex txid`);
        return { type: "reply", format: format as P.MapPublicationFormat, content: content as string, father: data.father };
    }
    return paymentReject(`${label}.type is unsupported`);
}

function validateDomainRegistrationQuoteData(raw: unknown, label: string): P.DomainRegistrationQuoteData {
    const data = expectObject(raw, label);
    expectOnlyFields(data, ["name", "amount", "stopHeight", "years", "buyerPublicKeyHex", "signature"], label);
    const name = expectString(data.name, `${label}.name`);
    // 与域名协议 normalizeName 同口径：单标签且已规范化原样（ens-normalize），不维护近似规则。
    const nameSize = (value: string) => new TextEncoder().encode(value).length;
    let normalizedName = "";
    try { normalizedName = ens_normalize(name); } catch { normalizedName = ""; }
    if (!name || name.includes(".") || nameSize(name) > 255 || !normalizedName || normalizedName.includes(".") || nameSize(normalizedName) > 255 || normalizedName !== name)
        paymentReject(`${label}.name must be a single-label domain name`);
    const amount = positiveAmount(data.amount, `${label}.amount`);
    const stopHeight = positiveAmount(data.stopHeight, `${label}.stopHeight`);
    const years = data.years;
    if (typeof years !== "number" || !Number.isSafeInteger(years) || years < 1 || years > 100)
        paymentReject(`${label}.years must be an integer between 1 and 100`);
    const buyerPublicKeyHex = compressedPublicKey(data.buyerPublicKeyHex, `${label}.buyerPublicKeyHex`);
    if (typeof data.signature !== "string" || !SIGNATURE128.test(data.signature))
        paymentReject(`${label}.signature must be a 128-character lowercase hex signature`);
    return { name, amount, stopHeight, years, buyerPublicKeyHex, signature: data.signature };
}

function validateDomainOrderData(raw: unknown, label: string): P.DomainOrderData {
    const data = expectObject(raw, label);
    expectOnlyFields(data, ["orderId"], label);
    if (typeof data.orderId !== "string" || !ORDER_ID.test(data.orderId))
        paymentReject(`${label}.orderId must be a 32-character lowercase hex order id`);
    return { orderId: data.orderId };
}

function validatePaymentOutput(entry: unknown, index: number): P.PaymentPayOutput {
    const label = `outputs[${index}]`;
    const item = expectObject(entry, label);
    switch (item.type) {
        case "p2pkh": {
            expectOnlyFields(item, ["type", "amount", "address"], label);
            const amount = paymentAmount(item.amount, `${label}.amount`);
            const address = expectString(item.address, `${label}.address`);
            if (!isP2pkhAddress(address))
                paymentReject(`${label}.address is not a valid P2PKH address`);
            return { type: "p2pkh", amount, address };
        }
        case "p2pk": {
            expectOnlyFields(item, ["type", "amount", "publicKey"], label);
            const amount = paymentAmount(item.amount, `${label}.amount`);
            const publicKey = compressedPublicKey(item.publicKey, `${label}.publicKey`);
            return { type: "p2pk", amount, publicKey };
        }
        case "multisig": {
            expectOnlyFields(item, ["type", "amount", "threshold", "publicKeys"], label);
            const amount = paymentAmount(item.amount, `${label}.amount`);
            const threshold = item.threshold;
            if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold < 1 || threshold > 16)
                paymentReject(`${label}.threshold must be an integer between 1 and 16`);
            if (!Array.isArray(item.publicKeys) || item.publicKeys.length < 1 || item.publicKeys.length > 16)
                paymentReject(`${label}.publicKeys must contain between 1 and 16 public keys`);
            const publicKeys = item.publicKeys.map((key, keyIndex) => compressedPublicKey(key, `${label}.publicKeys[${keyIndex}]`));
            if (new Set(publicKeys).size !== publicKeys.length)
                paymentReject(`${label}.publicKeys must not contain duplicates`);
            if (threshold > publicKeys.length)
                paymentReject(`${label}.threshold must not exceed the number of public keys`);
            return { type: "multisig", amount, threshold, publicKeys };
        }
        case "data": {
            expectOnlyFields(item, ["type", "amount", "protocol", "version", "data"], label);
            if (item.amount !== 0)
                paymentReject(`${label}.amount must be 0 for data outputs`);
            const protocol = expectString(item.protocol, `${label}.protocol`);
            if (item.version !== 1)
                paymentReject(`${label} is not a supported data protocol version`);
            if (protocol === "bmap")
                return { amount: 0, type: "data", protocol, version: 1, data: validateMapPublicationData(item.data, `${label}.data`) };
            if (protocol === "keymaster.domain.registration-quote")
                return { amount: 0, type: "data", protocol, version: 1, data: validateDomainRegistrationQuoteData(item.data, `${label}.data`) };
            if (protocol === "keymaster.domain.order")
                return { amount: 0, type: "data", protocol, version: 1, data: validateDomainOrderData(item.data, `${label}.data`) };
            return paymentReject(`${label}.protocol is unsupported`);
        }
        default:
            return paymentReject(`${label}.type is unsupported`);
    }
}

function validatePaymentPayParams(raw: unknown): PaymentPayParams {
    const obj = expectObject(raw, "payment.pay params");
    const allowed = ["clientRequestId", "outputs"];
    for (const key of Object.keys(obj))
        if (!allowed.includes(key))
            throw new ProtocolValidationError("invalid_request", "payment.pay contains an unsupported field");
    const clientRequestId = expectNonEmptyString(obj.clientRequestId, "clientRequestId");
    if (clientRequestId.length > 128 || !/^[A-Za-z0-9._:-]+$/u.test(clientRequestId))
        throw new ProtocolValidationError("invalid_request", "clientRequestId is invalid");
    if (!Array.isArray(obj.outputs) || obj.outputs.length === 0)
        throw new ProtocolValidationError("invalid_request", "outputs must be a non-empty array");
    const outputs = obj.outputs.map((entry, index) => validatePaymentOutput(entry, index));
    // 组合规则：数据输出必须恰好一个且符合其协议规定的数量/顺序/角色；无数据时全部为收款输出。
    const dataIndexes = outputs.flatMap((output, index) => output.type === "data" ? [index] : []);
    if (dataIndexes.length > 1)
        paymentReject("payment.pay must contain at most one data output");
    if (dataIndexes.length === 1) {
        const data = outputs[dataIndexes[0]!] as P.DataPaymentOutput;
        if (data.protocol === "bmap") {
            if (outputs.length !== 1)
                paymentReject("bmap publication outputs must contain exactly one output");
        } else if (data.protocol === "keymaster.domain.registration-quote") {
            if (outputs.length !== 2 || dataIndexes[0] !== 1 || outputs[0]!.type !== "p2pkh")
                paymentReject("domain registration quote outputs must be [p2pkh payment, data]");
            if (outputs[0]!.amount !== (data as P.DomainRegistrationQuoteOutput).data.amount)
                paymentReject("domain registration quote payment amount must match the quote amount");
        } else if (data.protocol === "keymaster.domain.order") {
            if (outputs.length !== 2 || dataIndexes[0] !== 1)
                paymentReject("domain order outputs must be [recipient payment, data]");
        }
    }
    return { clientRequestId, outputs };
}

function validatePaymentStatusParams(raw: unknown): PaymentStatusParams {
    const obj = expectObject(raw, "payment.status params");
    for (const key of Object.keys(obj))
        if (key !== "clientRequestId")
            throw new ProtocolValidationError("invalid_request", "payment.status contains an unsupported field");
    const clientRequestId = expectNonEmptyString(obj.clientRequestId, "clientRequestId");
    if (clientRequestId.length > 128 || !/^[A-Za-z0-9._:-]+$/u.test(clientRequestId))
        throw new ProtocolValidationError("invalid_request", "clientRequestId is invalid");
    return { clientRequestId };
}

function keys(obj: Record<string, unknown>, allowed: string[]): void {
    if (Object.keys(obj).some(key => !allowed.includes(key))) {
        throw new ProtocolValidationError("invalid_request", "Unexpected request field");
    }
}

function msfileBlockPrice(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !/^[1-9][0-9]{0,15}$/u.test(value))
        throw new ProtocolValidationError("invalid_request", "Invalid MSFile full block price limit");
    return value;
}

function hex(value: unknown, field: string, pattern = /^(?:[0-9a-f]{2})+$/iu): string {
    const str = expectString(value, field);
    if (!pattern.test(str)) throw new ProtocolValidationError("invalid_request", `Invalid ${field}`);
    return str.toLowerCase();
}

function natural(value: unknown, field: string, max = Number.MAX_SAFE_INTEGER): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
        throw new ProtocolValidationError("invalid_request", `Invalid ${field}`);
    }
    return value;
}

function applicationPurpose(value: unknown): string {
    try { return validateApplicationPurpose(expectString(value, "purpose")); }
    catch { throw new ProtocolValidationError("invalid_request", "Invalid application purpose"); }
}

function validateScriptHistory(obj: Record<string, unknown>): P.ChainScriptHistoryParams {
    const { state } = obj;
    const script = hex(obj.script, "script");
    const cursor = obj.cursor === undefined ? undefined : expectNonEmptyString(obj.cursor, "cursor");
    if (state === "unconfirmed") {
        keys(obj, ["state", "script", "cursor"]);
        return { state, script, cursor };
    }
    if (state !== "confirmed") throw new ProtocolValidationError("invalid_request", "Invalid script history state");
    keys(obj, ["state", "script", "cursor", "fromHeight", "toHeight"]);
    const fromHeight = natural(obj.fromHeight, "fromHeight");
    const toHeight = natural(obj.toHeight, "toHeight");
    if (toHeight < fromHeight) throw new ProtocolValidationError("invalid_request", "Invalid height range");
    return { state, script, cursor, fromHeight, toHeight };
}

function validateApplicationPayment(obj: Record<string, unknown>): P.ApplicationPaymentParams {
    keys(obj, ["purpose", "inputs", "address", "feeSatoshis", "rawTxHex"]);
    if (!Array.isArray(obj.inputs) || obj.inputs.length === 0) throw new ProtocolValidationError("invalid_request", "Expected recovery inputs");
    const inputs = Array.from(obj.inputs, raw => {
        const row = expectObject(raw, "outpoint");
        keys(row, ["txid", "vout"]);
        return { txid: hex(row.txid, "txid", /^[0-9a-f]{64}$/iu), vout: natural(row.vout, "vout", 0xffffffff) };
    });
    return { purpose: applicationPurpose(obj.purpose), inputs, address: expectNonEmptyString(obj.address, "address"),
        feeSatoshis: natural(obj.feeSatoshis, "feeSatoshis"), rawTxHex: hex(obj.rawTxHex, "rawTxHex") };
}

function expectPaymentChannelId(raw: unknown): string {
    const id = expectNonEmptyString(raw, "channelId");
    if (id.length > 96 || !/^[a-z][a-z0-9.-]+$/.test(id))
        throw new ProtocolValidationError("invalid_request", "Invalid payment channelId");
    return id;
}

/* ============== 施工单 2026-06-28 001：connect.* 校验 ============== */
/**
 * 校验 connect.login params。
 *
 * 设计缘由（施工单 2026-06-28 001 硬切换 5.1.1）：
 *   - **不**校验 ownerPublicKeyHex：owner 是用户在 popup UI 选定的，caller
 *     不在 params 里携带；service 内部从用户视图选择后写入 record。
 *   - `text` 与 `claims` 与 identity.get 同语义。
 *   - `claims` 可选；缺省 = `[]`（不返回任何 claim）。
 */
function validateConnectLoginParams(raw: unknown): ConnectLoginParams {
    const obj = expectObject(raw, "connect.login params");
    // 可信来源属于 Receiver 上下文；任何自报身份字段都硬拒绝。
    // publicationProof 是完整发布记录字符串（非来源自报），可选携带；
    // Receiver 只校验类型与非空，解码验签与来源核对归钱包。
    for (const key of Object.keys(obj))
        if (key !== "text" && key !== "claims" && key !== "publicationProof" && key !== "loginChallenge")
            throw new ProtocolValidationError("invalid_request", "connect.login contains an unsupported field");
    const text = expectString(obj.text, "text");
    let claims: string[] | undefined;
    if (obj.claims !== undefined) {
        if (!Array.isArray(obj.claims)) {
            throw new ProtocolValidationError("invalid_request", "claims must be an array of strings");
        }
        if (obj.claims.some((c) => typeof c !== "string"))
            throw new ProtocolValidationError("invalid_request", "claims entries must be strings");
        claims = [...obj.claims] as string[];
    }
    const publicationProof = expectPublicationRecordString(obj.publicationProof);
    return { text, claims,
        ...(publicationProof === undefined ? {} : { publicationProof }),
        ...validateLoginChallenge(obj.loginChallenge),
    };
}

/**
 * 校验 connect.logout params。
 */
function validateConnectLogoutParams(raw: unknown): ConnectLogoutParams {
    const obj = expectObject(raw, "connect.logout params");
    return {};
}

/* ============== connect.launch（施工单 2026-06-29 001 硬切换） ============== */
function validateConnectLaunchParams(raw: unknown): ConnectLaunchParams {
    const obj = expectObject(raw, "connect.launch params");
    if (Object.keys(obj).some((key) => key !== "launchToken" && key !== "publicationProof" && key !== "loginChallenge")) {
        throw new ProtocolValidationError("invalid_request", "connect.launch contains an unsupported field");
    }
    const launchToken = expectNonEmptyString(obj.launchToken, "launchToken");
    const publicationProof = expectPublicationRecordString(obj.publicationProof);
    return { launchToken,
        ...(publicationProof === undefined ? {} : { publicationProof }),
        ...validateLoginChallenge(obj.loginChallenge),
    };
}

/**
 * apps.launch 只启动 Files：内容模式（manifest 二进制载荷）与哈希模式
 * （manifestSeedHashHex）严格二选一；URL、额外负载与目标选择字段一律拒绝。
 * 目标身份、应用单签名与版本下限由钱包独立验证，不由调用者自报。
 */
function validateAppsLaunchParams(raw: unknown): AppsLaunchParams {
    const obj = expectObject(raw, "apps.launch params");
    keys(obj, ["manifest", "manifestSeedHashHex", "userActivation"]);
    const hasManifest = obj.manifest !== undefined;
    const hasHash = obj.manifestSeedHashHex !== undefined;
    if (hasManifest === hasHash) {
        throw new ProtocolValidationError("invalid_request", "apps.launch requires exactly one of manifest or manifestSeedHashHex");
    }
    let userActivation: AppsLaunchParams["userActivation"];
    if (obj.userActivation !== undefined) {
        const ua = expectObject(obj.userActivation, "apps.launch userActivation");
        keys(ua, ["isActive", "hasBeenActive"]);
        if (typeof ua.isActive !== "boolean" || typeof ua.hasBeenActive !== "boolean") {
            throw new ProtocolValidationError("invalid_request", "userActivation must carry boolean isActive/hasBeenActive");
        }
        userActivation = { isActive: ua.isActive, hasBeenActive: ua.hasBeenActive };
    }
    const uaField = userActivation ? { userActivation } : {};
    if (hasManifest) {
        const manifest = parseBinaryField(obj.manifest, "manifest");
        if (manifest.bytes.byteLength === 0) {
            throw new ProtocolValidationError("invalid_request", "manifest must be non-empty");
        }
        return { manifest, ...uaField };
    }
    const manifestSeedHashHex = msfileHash(obj.manifestSeedHashHex, "manifestSeedHashHex");
    return { manifestSeedHashHex, ...uaField };
}

function validateLoginChallenge(value: unknown): { loginChallenge?: string } {
    if (value === undefined) return {};
    if (typeof value !== "string" || !/^[0-9a-f]{64}$/u.test(value)) {
        throw new ProtocolValidationError("invalid_request", "loginChallenge must be 32 bytes in lowercase hex");
    }
    return { loginChallenge: value };
}

/** 传输契约只认完整记录字符串；解码、字段与签名校验由钱包负责。 */
function expectPublicationRecordString(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || value.length === 0) {
        throw new ProtocolValidationError("invalid_request", "publicationProof must be a non-empty record string");
    }
    return value;
}

/* ============== channel.* validation（施工单 2026-09-02） ============== */
function validateChannelPublishParams(raw: unknown): ChannelPublishParams {
    const obj = expectObject(raw, "channel.publish params");
    requireExactKeys(obj, ["channel", "content"], "channel.publish params");
    const channel = validateExactChannel(obj.channel, "channel");
    const content = validateJsonValue(obj.content, "content");
    return { channel, content };
}

function validateChannelSubscriptionSetParams(raw: unknown): ChannelSubscriptionSetParams {
    const obj = expectObject(raw, "channel.subscription_set params");
    requireExactKeys(obj, ["channels"], "channel.subscription_set params");
    if (!Array.isArray(obj.channels)) {
        throw new ProtocolValidationError("invalid_request", "channels must be an array");
    }
    if (obj.channels.length > 64) {
        throw new ProtocolValidationError("invalid_request", "channels must contain at most 64 entries");
    }
    const channels = obj.channels.map((value, index) => validateExactChannel(value, `channels[${index}]`));
    if (new Set(channels).size !== channels.length) {
        throw new ProtocolValidationError("invalid_request", "channels must not contain duplicates");
    }
    return { channels };
}

export function validateExactChannel(value: unknown, field = "channel"): string {
    const channel = expectString(value, field);
    if (channel.length === 0 || channel === "*") {
        throw new ProtocolValidationError("invalid_request", `${field} must be a non-empty exact channel`);
    }
    if (new TextEncoder().encode(channel).byteLength > 256) {
        throw new ProtocolValidationError("invalid_request", `${field} exceeds 256 UTF-8 bytes`);
    }
    for (const codePoint of channel) {
        if (codePoint < " " || codePoint === "\u007f") {
            throw new ProtocolValidationError("invalid_request", `${field} contains a control character`);
        }
    }
    return channel;
}

function validateJsonValue(value: unknown, field: string, depth = 0): JSONValue {
    if (depth > 16)
        throw new ProtocolValidationError("invalid_request", `${field} is too deeply nested`);
    if (value === null || typeof value === "string" || typeof value === "boolean")
        return value;
    if (typeof value === "number") {
        if (!Number.isFinite(value))
            throw new ProtocolValidationError("invalid_request", `${field} contains a non-finite number`);
        return value;
    }
    if (Array.isArray(value))
        return value.map((item, index) => validateJsonValue(item, `${field}[${index}]`, depth + 1));
    if (isPlainObject(value)) {
        const output: {
            [key: string]: JSONValue;
        } = {};
        for (const [key, item] of Object.entries(value)) {
            if (key.length > 256)
                throw new ProtocolValidationError("invalid_request", `${field} contains an oversized object key`);
            // JSON 的 __proto__ 也是数据键，不能触发对象原型 setter 或丢失字段。
            Object.defineProperty(output, key, { value: validateJsonValue(item, `${field}.${key}`, depth + 1), enumerable: true, writable: true, configurable: true });
        }
        return output;
    }
    throw new ProtocolValidationError("invalid_request", `${field} must be a JSON value`);
}

function requireExactKeys(obj: Record<string, unknown>, keys: readonly string[], name: string): void {
    const actual = Object.keys(obj).sort();
    const expected = [...keys].sort();
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
        throw new ProtocolValidationError("invalid_request", `${name} contains unsupported fields`);
    }
}

/* ============== msfile.* validation（现行说明：BSV8_E2E/docs/keymaster.cc/MSFile.md） ============== */
// App 不能通过 params 注入身份、路由或金额语义；出现下列任一字段一律
// invalid_request。maxPriceSatoshis / blockIndex / fileId 等被明确禁止，
// 避免 App 绕过 Keymaster 价格策略或重建文件级访问模型。
const MSFILE_FORBIDDEN_FIELDS = [
    "appPublicKeyHex",
    "appPublicKey",
    "publicationProof",
    "appProof",
    "maxPriceSatoshis",
    "contentKind",
    "kind",
    "fileId",
    "accessId",
    "seedAccessId",
    "blockIndex",
    "ownerPublicKeyHex",
    "publisherPublicKeyHex",
    "appId",
    "appName",
    "appIdentity",
    "identityDigestHex"
] as const;

const MSFILE_HASH_HEX_PATTERN = /^[0-9a-f]{64}$/;

function msfileObject(raw: unknown, name: string): Record<string, unknown> {
    const obj = expectObject(raw, name);
    for (const field of MSFILE_FORBIDDEN_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(obj, field)) {
            throw new ProtocolValidationError("invalid_request", `${name} contains a forbidden field`);
        }
    }
    return obj;
}

function msfileHash(value: unknown, field: string): string {
    const hash = expectString(value, field);
    if (!MSFILE_HASH_HEX_PATTERN.test(hash)) {
        throw new ProtocolValidationError("msfile_invalid_hash", `${field} must be 64 lower-case hex chars`);
    }
    return hash;
}

function msfileSourceId(obj: Record<string, unknown>, name: string): string {
    const sourceId = expectString(obj.sourceId, `${name}.sourceId`);
    if (!isValidMsFileSourceId(sourceId))
        throw new ProtocolValidationError("invalid_request", "sourceId must be a valid MSFile source route");
    return sourceId;
}

function validateMsFileStatParams(raw: unknown): MsFileStatParams {
    const obj = msfileObject(raw, "msfile.stat params");
    return { seedHashHex: msfileHash(obj.seedHashHex, "seedHashHex") };
}

function validateMsFileSeedReadParams(raw: unknown): MsFileSeedReadParams {
    const obj = msfileObject(raw, "msfile.seed.read params");
    return {
        sourceId: msfileSourceId(obj, "msfile.seed.read"),
        seedHashHex: msfileHash(obj.seedHashHex, "seedHashHex")
    };
}

function validateMsFileBlockReadParams(raw: unknown): MsFileBlockReadParams {
    const obj = msfileObject(raw, "msfile.block.read params");
    return {
        sourceId: msfileSourceId(obj, "msfile.block.read"),
        seedHashHex: msfileHash(obj.seedHashHex, "seedHashHex"),
        blockHashHex: msfileHash(obj.blockHashHex, "blockHashHex")
    };
}

/* ============== helpers ============== */
/**
 * 校验主网 P2PKH 地址：base58check 解码 → 25 字节 → version 0x00。
 * testnet（version 0x6f）直接 invalid_request；本次硬切换只支持主网。
 *
 * 不做 checksum 校验：base58 解码长度 + version 足够排除绝大多数误传；
 * 真正的 chain-level 校验由 p2pkhTransferService.prepare 在签名时承担。
 */
export function assertMainnetP2pkhAddress(addr: string): void {
    assertP2pkhAddressForAsset(addr, "bsv-mainnet");
}

/**
 * 按资产校验 P2PKH 地址：mainnet version 0x00，testnet version 0x6f。
 *
 * 不做 checksum 校验：base58 解码长度 + version 足够排除绝大多数误传；
 * 真正的 chain-level 校验由 p2pkhTransferService.prepare 在签名时承担。
 */
export function assertP2pkhAddressForAsset(addr: string, assetId: P2pkhTransferAssetId): void {
    const expectedVersion = assetId === "bsv-testnet" ? 0x6f : 0x00;
    const networkLabel = assetId === "bsv-testnet" ? "testnet" : "mainnet";
    let decoded: Uint8Array;
    try {
        decoded = base58Decode(addr);
    }
    catch {
        throw new ProtocolValidationError("invalid_request", "recipientAddress is not a valid P2PKH address");
    }
    if (decoded.length !== 25) {
        throw new ProtocolValidationError("invalid_request", `recipientAddress must be a ${networkLabel} P2PKH address`);
    }
    if (decoded[0] !== expectedVersion) {
        throw new ProtocolValidationError("invalid_request", `recipientAddress must be a ${networkLabel} P2PKH address`);
    }
}

/** 33-byte compressed secp256k1 公钥 hex：66 字符，全 hex 字符。 */
export function assertCompressedPubkeyHex(hex: string): void {
    if (hex.length !== 66) {
        throw new ProtocolValidationError("invalid_request", "counterpartyPublicKeyHex must be a 33-byte compressed public key hex");
    }
    if (!/^[0-9a-fA-F]+$/.test(hex)) {
        throw new ProtocolValidationError("invalid_request", "counterpartyPublicKeyHex must be hex");
    }
}

function expectPositiveInteger(v: unknown, name: string): number {
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
        throw new ProtocolValidationError("invalid_request", `${name} must be a positive integer`);
    }
    return v;
}

function expectNonEmptyString(v: unknown, name: string): string {
    if (typeof v !== "string" || v.length === 0) {
        throw new ProtocolValidationError("invalid_request", `${name} must be a non-empty string`);
    }
    return v;
}

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** 最小 base58 解码（不验 checksum）。 */
function base58Decode(input: string): Uint8Array {
    if (input.length === 0)
        return new Uint8Array(0);
    const bytes: number[] = [0];
    for (const ch of input) {
        let carry = BASE58_ALPHABET.indexOf(ch);
        if (carry < 0)
            throw new Error("invalid base58");
        for (let i = 0; i < bytes.length; i++) {
            const v = bytes[i]! * 58 + carry;
            bytes[i] = v & 0xff;
            carry = (v / 256) | 0;
        }
        while (carry > 0) {
            bytes.push(carry & 0xff);
            carry = (carry / 256) | 0;
        }
    }
    let leadingZeros = 0;
    for (const ch of input) {
        if (ch === "1")
            leadingZeros++;
        else
            break;
    }
    const out = new Uint8Array(leadingZeros + bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        out[out.length - 1 - i] = bytes[i]!;
    }
    return out;
}

/* ============== helpers ============== */
function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function expectObject(v: unknown, name: string): Record<string, unknown> {
    if (!isPlainObject(v)) {
        throw new ProtocolValidationError("invalid_request", `${name} must be an object`);
    }
    return v;
}

function expectString(v: unknown, name: string): string {
    if (typeof v !== "string") {
        throw new ProtocolValidationError("invalid_request", `${name} must be a string`);
    }
    return v;
}

function expectInteger(v: unknown, name: string): number {
    if (typeof v !== "number" || !Number.isInteger(v)) {
        throw new ProtocolValidationError("invalid_request", `${name} must be an integer`);
    }
    return v;
}

function parseBinaryField(v: unknown, name: string): BinaryField {
    if (!isPlainObject(v)) {
        throw new ProtocolValidationError("invalid_request", `${name} must be a BinaryField object`);
    }
    if (v.$type !== "binary") {
        throw new ProtocolValidationError("invalid_request", `${name} must have $type="binary"`);
    }
    if (!(v.bytes instanceof ArrayBuffer)) {
        throw new ProtocolValidationError("invalid_request", `${name}.bytes must be ArrayBuffer`);
    }
    if (v.mime !== undefined && typeof v.mime !== "string") {
        throw new ProtocolValidationError("invalid_request", `${name}.mime must be string when present`);
    }
    return { $type: "binary", bytes: v.bytes, mime: v.mime as string | undefined };
}

/** 顶层 message 形状的"只看是不是已绑定 source 会话能接受的 request"。 */
export function isStructuredCloneRequestCandidate(v: unknown): v is ProtocolRequestMessage {
    if (!isPlainObject(v))
        return false;
    if (v.v !== PROTOCOL_VERSION)
        return false;
    if (v.type !== "request")
        return false;
    if (typeof v.id !== "string")
        return false;
    if (typeof v.method !== "string")
        return false;
    return true;
}

/* ============== 施工单 003 硬切换：顶层 cancel 报文校验 ============== */
/**
 * 校验顶层 `cancel` 报文。
 *
 * 返回 `{ id }` 或抛错。**只**做结构 + id 非空字符串校验：
 *   - `v` 必须是 `PROTOCOL_VERSION`；
 *   - `type` 必须是 `"cancel"`；
 *   - `id` 必须是非空字符串。
 *
 * 设计缘由（施工单 003）：
 *   - cancel 是 transport 控制消息；除了 id 之外没有 params。
 *   - "是否生效"的判定（current binding 匹配 / source/origin 匹配 /
 *     phase === "executing" 时忽略）由 service 在 `handleMessage` 路径
 *     里集中做；validation 只负责"报文本身能不能进入 service"。
 *   - 校验失败不抛 cancel 专属 error code：复用 `invalid_request` 与
 *     其它顶层报文保持一致；popup 收到非法 cancel 直接忽略即可。
 */
export function parseCancelMessage(raw: unknown): {
    id: string;
} {
    if (!isPlainObject(raw)) {
        throw new ProtocolValidationError("invalid_request", "Cancel must be a plain object");
    }
    if (raw.v !== PROTOCOL_VERSION) {
        throw new ProtocolValidationError("invalid_request", "Unsupported protocol version");
    }
    if (raw.type !== "cancel") {
        throw new ProtocolValidationError("invalid_request", "Message type must be 'cancel'");
    }
    if (typeof raw.id !== "string" || raw.id.length === 0) {
        throw new ProtocolValidationError("invalid_request", "Cancel id is required");
    }
    return { id: raw.id };
}

/** 公开请求只含业务参数；可信钱包身份来自接收端宿主，而不是消息字段。 */
export function parseRequestMessage(raw: unknown, receiverIdentity: NetworkIdentity): { id: string; method: ProtocolMethod; params: P.MethodParams<ProtocolMethod> } {
    const value = expectObject(raw, "Request");
    if (value.v !== PROTOCOL_VERSION) throw new ProtocolValidationError("invalid_request", "Unsupported protocol version; update Connect SDK");
    if (value.type !== "request") throw new ProtocolValidationError("invalid_request", "Message type must be 'request'");
    const id = expectNonEmptyString(value.id, "Request id");
    if (new TextEncoder().encode(id).length > 256) throw new ProtocolValidationError("invalid_request", "Request id exceeds 256 UTF-8 bytes");
    if (["networkIdentity", "walletPublicKeyHex"].some(field => field in value)) throw new ProtocolValidationError("invalid_request", "Wallet selectors have been removed");
    if (typeof value.method !== "string") throw new ProtocolValidationError("invalid_request", "Unknown method");
    if (value.method === "feepool.prepare" || value.method === "feepool.commit" || value.method === "p2pkh.transfer" || value.method === "payment.channel.register") throw new ProtocolValidationError("unsupported_scope", "Method is outside Connect v1 scope");
    if (!PROTOCOL_METHODS.includes(value.method as ProtocolMethod)) throw new ProtocolValidationError("invalid_request", "Unknown method");
    const params = expectObject(value.params, "Params");
    for (const field of ["walletPublicKeyHex", "networkIdentity", "bsvNetwork", "assetId"]) {
        if (field in params) throw new ProtocolValidationError("invalid_request", `Removed wallet selector: ${field}`);
    }
    const method = value.method as ProtocolMethod;
    const identity = validateNetworkIdentity(receiverIdentity);
    void identity;
    let normalized: P.MethodParams<ProtocolMethod>;
    switch (method) {
        case "connect.login": normalized = validateConnectLoginParams(params); break;
        case "connect.logout": normalized = validateConnectLogoutParams(params); break;
        case "connect.launch": normalized = validateConnectLaunchParams(params); break;
        case "apps.launch": normalized = validateAppsLaunchParams(params); break;
        case "identity.get": normalized = validateIdentityGetParams(params); break;
        case "intent.sign": normalized = validateIntentSignParams(params); break;
        case "cipher.encrypt": normalized = validateCipherEncryptParams(params); break;
        case "cipher.decrypt": normalized = validateCipherDecryptParams(params); break;
        case "payment.pay": normalized = validatePaymentPayParams(params); break;
        case "payment.status": normalized = validatePaymentStatusParams(params); break;
        case "chain.get_height":
        case "bitfs.seller.status": keys(params, []); normalized = {}; break;
        case "chain.list_script_history": normalized = validateScriptHistory(params); break;
        case "chain.get_transaction":
            keys(params, ["txid", "observedRawTxHex"]);
            normalized = { txid: hex(params.txid, "txid", /^[0-9a-f]{64}$/iu),
                observedRawTxHex: params.observedRawTxHex === undefined ? undefined : hex(params.observedRawTxHex, "observedRawTxHex") };
            break;
        case "chain.get_transactions": {
            keys(params, ["txids", "mode"]);
            const { txids, mode } = params;
            if (!Array.isArray(txids) || !txids.length || txids.length > 20 || (mode !== "raw" && mode !== "status")) {
                throw new ProtocolValidationError("invalid_request", "Expected 1 to 20 transaction IDs and a valid query mode");
            }
            const ids = Array.from(txids, txid => hex(txid, "txid", /^[0-9a-f]{64}$/iu));
            if (new Set(ids).size !== ids.length) throw new ProtocolValidationError("invalid_request", "Duplicate transaction ID");
            normalized = { txids: ids, mode } satisfies P.ChainTransactionBatchParams;
            break;
        }
        case "chain.list_script_unspent":
            keys(params, ["script"]); normalized = { script: hex(params.script, "script") }; break;
        case "chain.broadcast":
            keys(params, ["rawTxHex"]); normalized = { rawTxHex: hex(params.rawTxHex, "rawTxHex") }; break;
        case "application.key":
            keys(params, ["purpose"]);
            normalized = { purpose: applicationPurpose(params.purpose) };
            break;
        case "application.sign_message":
            keys(params, ["purpose", "message"]);
            normalized = { purpose: applicationPurpose(params.purpose), message: parseBinaryField(params.message, "message") };
            break;
        case "application.sign_payment": normalized = validateApplicationPayment(params); break;
        case "msfile.import":
            keys(params, ["fileName", "content"]);
            normalized = { fileName: expectNonEmptyString(params.fileName, "fileName"), content: parseBinaryField(params.content, "content") }; break;
        case "msfile.content.read": normalized = validateMsFileStatParams(params); break;
        case "bitfs.purchase":
        case "bitfs.purchase.open": {
            keys(params, ["seedHashHex", "clientRequestId", "maxFullBlockPriceSatoshis"]);
            const price = msfileBlockPrice(params.maxFullBlockPriceSatoshis);
            const needsId = method === "bitfs.purchase.open" || price !== undefined || params.clientRequestId !== undefined;
            normalized = {
                ...validateMsFileStatParams(params),
                ...(needsId ? validatePaymentStatusParams({ clientRequestId: params.clientRequestId }) : {}),
                ...(price === undefined ? {} : { maxFullBlockPriceSatoshis: price }),
            };
            break;
        }
        case "bitfs.purchase.status":
            normalized = validatePaymentStatusParams(params);
            break;
        case "bitfs.purchase.price": {
            keys(params, ["clientRequestId", "maxFullBlockPriceSatoshis"]);
            const price = msfileBlockPrice(params.maxFullBlockPriceSatoshis);
            normalized = price === undefined && params.clientRequestId === undefined ? {} : {
                ...validatePaymentStatusParams({ clientRequestId: params.clientRequestId }),
                ...(price === undefined ? {} : { maxFullBlockPriceSatoshis: price }),
            };
            if (price === undefined && params.clientRequestId !== undefined)
                throw new ProtocolValidationError("invalid_request", "Expected a full block price limit");
            break;
        }
        case "bitfs.purchase.range": {
            keys(params, ["clientRequestId", "offset", "length"]);
            const { offset, length } = params;
            if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 ||
                typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > 256 * 1024 ||
                !Number.isSafeInteger(offset + length)) {
                throw new ProtocolValidationError("invalid_request", "Invalid MSFile byte range");
            }
            normalized = { ...validatePaymentStatusParams({ clientRequestId: params.clientRequestId }), offset, length };
            break;
        }
        case "bitfs.streamseed.follow": {
            keys(params, ["clientRequestId", "streamId", "enabled", "mode"]);
            if (typeof params.enabled !== "boolean" || (params.mode !== "live" && params.mode !== "replay")) {
                throw new ProtocolValidationError("invalid_request", "Invalid StreamSeed follow parameters");
            }
            normalized = {
                ...validatePaymentStatusParams({ clientRequestId: params.clientRequestId }),
                streamId: msfileHash(params.streamId, "streamId"),
                enabled: params.enabled,
                mode: params.mode,
            };
            break;
        }
        case "bitfs.streamseed.read": {
            keys(params, ["clientRequestId", "nodeId", "blockOffset", "length"]);
            const { nodeId, blockOffset, length } = params;
            if (typeof nodeId !== "string" || !/^(0|[1-9][0-9]{0,19})$/u.test(nodeId) || BigInt(nodeId) > 0xffffffffffffffffn ||
                typeof blockOffset !== "number" || !Number.isSafeInteger(blockOffset) || blockOffset < 0 ||
                typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > 256 * 1024 ||
                !Number.isSafeInteger(blockOffset + length)) {
                throw new ProtocolValidationError("invalid_request", "Invalid StreamSeed node or byte range");
            }
            normalized = { ...validatePaymentStatusParams({ clientRequestId: params.clientRequestId }), nodeId, blockOffset, length };
            break;
        }
        case "domain.profiles": normalized = validateDomainProfilesParams(params); break;
        case "domain.get_public_key":
            normalized = { domain: expectString(params.domain, "domain"), serviceId: domainServiceID(params, "domain") };
            break;
        case "channel.publish": normalized = validateChannelPublishParams(params); break;
        case "channel.subscription_set": normalized = validateChannelSubscriptionSetParams(params); break;
        case "msfile.stat": normalized = validateMsFileStatParams(params); break;
        case "msfile.seed.read": normalized = validateMsFileSeedReadParams(params); break;
        case "msfile.block.read": normalized = validateMsFileBlockReadParams(params); break;
        default: throw new ProtocolValidationError("unsupported_scope", "Method is outside Connect v1 scope");
    }
    return { id, method, params: normalized };
}

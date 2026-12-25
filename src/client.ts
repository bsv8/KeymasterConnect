import { AiToolClient } from "./toolClient.js";
import { encodePacket, decodePacket, isConnectPacket } from "./binary.js";
import { readOwnPublicationRecord } from "./internal/publicationProof.js";
import type { AiTool, AiToolsRegistered } from "./tools.js";
import {
  PROTOCOL_VERSION, PROTOCOL_METHODS,
  validateNetworkIdentity, sameNetworkIdentity, type NetworkIdentity,
  type ChainHeightResult,
  type ChannelPublishParams,
  type ChannelPublishResult,
  type ChannelSubscriptionSetParams,
  type ChannelSubscriptionSetResult,
  type CipherDecryptParams,
  type CipherDecryptResult,
  type CipherEncryptParams,
  type CipherEncryptResult,
  type AppsLaunchParams,
  type AppsLaunchResult,
  type BinaryField,
  type ConnectLoginParams,
  type ConnectLoginResult,
  type ConnectLogoutResult,
  type DomainProfile,
  type DomainProfilesResult,
  type IdentityGetParams,
  type IdentityGetResult,
  type IntentSignParams,
  type IntentSignResult,
  type MethodParams,
  type MethodResult,
  type MsFileBlockReadParams,
  type MsFileReadResult,
  type MsFileSeedReadParams,
  type MsFileStatParams,
  type MsFileStatResult,
  type PaymentPayParams,
  type PaymentPayResult,
  type PaymentStatusParams,
  type PaymentStatusResult,
  type ProtocolErrorCode,
  type ProtocolEventMessage,
  type ProtocolMethod,
  type ProtocolResultMessage,
} from "./protocol.js";

/**
 * SDK 自动识别的登录上下文（不含令牌）：
 * - `manual`：普通网页打开，`login()` 时按配置打开钱包；
 * - `walletLaunch`：钱包已通过启动参数打开本页，`login()` 直接与启动窗口通信；
 * - `invalid`：启动标记存在但不完整，登录终止，须从钱包重新打开。
 */
export type KeymasterLoginContext =
  | { readonly kind: "manual" }
  | { readonly kind: "walletLaunch"; readonly mode: "iframe" | "appView"; readonly origin: string }
  | { readonly kind: "invalid"; readonly reason: string };

export interface DomainQueryOptions extends Pick<KeymasterRequestOptions, "signal"> {
  /** Omit to use the wallet's default service for the current network. */
  serviceId?: string;
}

/** Observable lifecycle of the browser transport. */
export type KeymasterConnectState = "idle" | "opening" | "connected" | "disconnected";

/** Failures produced by the browser transport before a protocol result exists. */
export type KeymasterTransportErrorCode =
  | "wallet_closed"
  | "popup_blocked"
  | "ready_timeout"
  | "request_timeout"
  | "send_failed"
  | "not_embedded"
  | "no_opener"
  | "appview_session_lost"
  | "invalid_launch_context"
  | "client_closed"
  | "unsupported_protocol";

/** A browser transport failure. Protocol rejections use {@link KeymasterProtocolError}. */
export class KeymasterTransportError extends Error {
  constructor(
    public readonly code: KeymasterTransportErrorCode,
    message: string
  ) {
    super(message);
    this.name = "KeymasterTransportError";
  }
}

/** A structured rejection returned by Keymaster. */
export class KeymasterProtocolError extends Error {
  constructor(
    public readonly code: ProtocolErrorCode,
    message: string
  ) {
    super(message);
    this.name = "KeymasterProtocolError";
  }
}

/** Options applying to one protocol request. */
export interface KeymasterRequestOptions {
  /** Caller-controlled correlation id. A UUID is generated when omitted. */
  requestId?: string;
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Aborting sends a best-effort protocol cancel and rejects the local promise. */
  signal?: AbortSignal;
}

/** Injectable browser primitives used by tests and embedded runtimes. */
export interface KeymasterBrowserEnvironment {
  open(url: string, target: string, features: string): Window | null;
  opener(): Window | null;
  parent(): Window | null;
  addMessageListener(listener: (event: MessageEvent) => void): void;
  removeMessageListener(listener: (event: MessageEvent) => void): void;
  setTimeout(handler: () => void, timeoutMs: number): number;
  clearTimeout(timer: number): void;
  setInterval(handler: () => void, intervalMs: number): number;
  clearInterval(timer: number): void;
  randomUUID(): string;
  /** 页面离开时清理本地资源，不等待远端。 */
  addPageHideListener?(listener: () => void): void;
  removePageHideListener?(listener: () => void): void;
  /** 当前文档完整 URL；缺省读 `window.location.href`，用于识别钱包启动参数。 */
  locationHref?(): string;
  /** 以 replaceState 替换当前 URL（保留 `history.state`）；缺省走真实 history。 */
  replaceLocationHref?(href: string): void;
}

/** Configuration for {@link KeymasterConnectClient}. */
export interface KeymasterConnectOptions {
  /** Exact Keymaster deployment origin supplied by the host application. */
  targetOrigin: string;
  /** App 主动打开完整钱包的路径；必须位于 targetOrigin。 */
  popupPath?: string;
  /** 等待完整钱包初始化/解锁并发送 ready 的最长时间，默认两分钟；超时不关闭钱包。 */
  readyTimeoutMs?: number;
  /** Default request timeout. Defaults to two minutes. */
  requestTimeoutMs?: number;
  /** Session Window close detection interval. Defaults to 500ms. */
  closePollMs?: number;
  /** 接收当前连接的公开事件。 */
  onEvent?: (event: ProtocolEventMessage) => void;
  /** Receives transport lifecycle changes. */
  onStateChange?: (state: KeymasterConnectState) => void;
  /** Optional browser adapter, normally only supplied by tests. */
  environment?: KeymasterBrowserEnvironment;
}

interface PendingRequest {
  method: ProtocolMethod;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  timer: number;
  signal?: AbortSignal;
  abortListener?: () => void;
}

const DEFAULT_READY_TIMEOUT_MS = 120_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const DEFAULT_CLOSE_POLL_MS = 500;

/** 校验钱包发送的完整链尖快照。 */
function parseChainHeight(value: unknown): ChainHeightResult | undefined {
  const { height, blockHash } = (value as Partial<ChainHeightResult> | null | undefined) ?? {};
  if (typeof height !== "number" || !Number.isSafeInteger(height) || height < 0
    || typeof blockHash !== "string" || !/^[0-9a-f]{64}$/u.test(blockHash)) return undefined;
  return { height, blockHash };
}

/**
 * Official browser client for Keymaster Connect V1.
 *
 * 一个客户端关联一个完整钱包窗口，但不拥有关闭钱包的权利。It validates both the exact
 * message origin and the source window, correlates concurrent requests by id,
 * supports protocol cancellation through `AbortSignal`, and keeps persistent
 * Connect sessions separate from the window transport lifecycle.
 *
 * @example Direct popup login
 * ```ts
 * const keymaster = new KeymasterConnectClient({
 *   targetOrigin: keymasterDeploymentOrigin
 * });
 *
 * const session = await keymaster.login({
 *   text: "Sign in to Example",
 *   claims: ["profile.name"]
 * });
 * ```
 *
 * @example Wallet-launched app (the SDK detects the launch URL itself)
 * ```ts
 * const keymaster = new KeymasterConnectClient({
 *   targetOrigin: keymasterDeploymentOrigin
 * });
 *
 * if (keymaster.loginContext.kind === "walletLaunch") {
 *   const session = await keymaster.login({ text: "Sign in to Example" });
 * }
 * ```
 *
 * @groupDescription Connect
 * 建立、撤销或启动 Connect 连接。
 *
 * @groupDescription Identity
 * Read signed identity claims or sign an application intent.
 *
 * @groupDescription Cipher
 * Encrypt and decrypt origin-bound application data.
 *
 * @groupDescription Payment
 * Submit business outputs and query payment status.
 *
 * @groupDescription Channel
 * Publish JSON content and manage exact-channel subscriptions. Incoming
 * messages arrive as `channel.message_received` events.
 *
 *
 * @groupDescription Transport
 * Manage the Session Window and send lower-level protocol requests.
 */
export class KeymasterConnectClient {
  readonly domain = {
    /** Read the primary domain's public profile for one public key. */
    profile: async (publicKeyHex: string, options?: DomainQueryOptions): Promise<DomainProfile> => {
      const { results: [result] } = await this.domain.profiles([publicKeyHex], options);
      if ("error" in result) throw new KeymasterProtocolError(result.error.code, "Domain profile unavailable");
      return result.profile;
    },
    /** Read public profiles in input order, with per-key errors. */
    profiles: (publicKeys: string[], { serviceId, signal }: DomainQueryOptions = {}): Promise<DomainProfilesResult> =>
      this.request("domain.profiles", { publicKeys, serviceId }, { signal }),
    /** Read the current owner's compressed public key for a domain. */
    getPublicKey: async (domain: string, { serviceId, signal }: DomainQueryOptions = {}): Promise<string> => {
      const result = await this.request("domain.get_public_key", { domain, serviceId }, { signal });
      return result.publicKeyHex;
    }
  };

  readonly apps = {
    /**
     * Launch a Files application in the wallet sandbox. Requires an established
     * connection and a user gesture in the calling document; the wallet verifies
     * the signed manifest independently and this call never inherits the caller's
     * authorization. Exactly one input form is accepted:
     * - `{ manifest: Uint8Array }` — raw signed manifest CBOR bytes (sent as a binary payload);
     * - `{ manifestSeedHashHex }` — the manifest Seed Hash; the wallet fetches and verifies it.
     */
    launch: (
      input: { manifest: Uint8Array | ArrayBuffer } | { manifestSeedHashHex: string },
      options: { signal?: AbortSignal; timeoutMs?: number } = {},
    ): Promise<AppsLaunchResult> => {
      // 在调用瞬间读取本文件文档的用户激活快照；无激活时钱包将拒绝。
      const ua = (globalThis as { navigator?: { userActivation?: { isActive?: unknown; hasBeenActive?: unknown } } }).navigator?.userActivation;
      const userActivation = { isActive: ua?.isActive === true, hasBeenActive: ua?.hasBeenActive === true };
      const params: AppsLaunchParams = "manifest" in input
        ? {
            manifest: {
              $type: "binary",
              bytes: input.manifest instanceof Uint8Array
                ? (input.manifest.buffer.slice(input.manifest.byteOffset, input.manifest.byteOffset + input.manifest.byteLength) as ArrayBuffer)
                : input.manifest,
            } satisfies BinaryField,
            userActivation,
          }
        : { manifestSeedHashHex: input.manifestSeedHashHex, userActivation };
      return this.request("apps.launch", params, options);
    },
  };

  private identityValue: Readonly<NetworkIdentity> | null = null;
  private bindingId: string | null = null;
  private chainHeight: ChainHeightResult | undefined;
  private readonly heightListeners = new Set<(height: ChainHeightResult) => void>();
  private readonly aiTools = new AiToolClient(
    () => this.stateValue === "connected" ? this.bindingId : null,
    message => { if (!this.sessionWindow || isWindowClosed(this.sessionWindow)) throw new Error("Wallet unavailable"); this.sessionWindow.postMessage(message, this.peerOrigin()); },
    () => this.environment.randomUUID()
  );

  /** Replace this connection's tool set. Empty array unregisters all tools. Re-register explicitly after reconnect. */
  registerTools(tools: AiTool[], options: Pick<KeymasterRequestOptions, "signal" | "timeoutMs"> = {}): Promise<AiToolsRegistered> {
    return this.aiTools.register(tools, options);
  }

  /** Identity returned by the authenticated wallet, or null before establishment. */
  get networkIdentity(): Readonly<NetworkIdentity> | null { return this.identityValue; }
  /** 自动识别的启动上下文（不含令牌），供页面决定自动登录或提示从钱包重新打开。 */
  get loginContext(): KeymasterLoginContext { return this.loginContextValue; }
  private readonly targetOrigin: string;
  private readonly loginContextValue: KeymasterLoginContext;
  /** 钱包启动令牌仅在内存中由 SDK 注入，不通过公开 API 暴露。 */
  private readonly launchTokenValue: string | null;
  private launchAttemptSent = false;
  private readonly environment: KeymasterBrowserEnvironment;
  private readonly options: Required<Pick<KeymasterConnectOptions,
    "popupPath" | "readyTimeoutMs" | "requestTimeoutMs" | "closePollMs">> & KeymasterConnectOptions;
  private readonly pending = new Map<string, PendingRequest>();
  private stateValue: KeymasterConnectState = "idle";
  private sessionWindow: Window | null = null;
  /** 沙箱业务端口传输：端口本身即宿主绑定的实例通道，不走窗口消息。 */
  private portTransport: MessagePort | null = null;
  private portMessageHandler: ((event: MessageEvent) => void) | null = null;
  private listenerInstalled = false;
  private readyPromise: Promise<void> | null = null;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((reason: unknown) => void) | null = null;
  private readyTimer: number | null = null;
  private closePoller: number | null = null;
  private authorizationId: string | null = null;
  /** 等待 ready 与授权响应共用一个建连位置，取消不能影响其他调用。 */
  private establishmentActive = false;

  constructor(options: KeymasterConnectOptions) {
    if ("networkIdentity" in options) throw new TypeError("networkIdentity option has been removed; read identity from the connection result");
    if ("mode" in options) throw new TypeError("mode option has been removed; the SDK detects the launch environment from the URL");
    this.targetOrigin = normalizeHttpOrigin(options.targetOrigin);
    this.options = {
      ...options,
      popupPath: options.popupPath ?? "/",
      readyTimeoutMs: positiveNumber(options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS, "readyTimeoutMs"),
      requestTimeoutMs: positiveNumber(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, "requestTimeoutMs"),
      closePollMs: positiveNumber(options.closePollMs ?? DEFAULT_CLOSE_POLL_MS, "closePollMs")
    };
    this.environment = options.environment ?? createBrowserEnvironment();
    const detected = detectLoginContext(this.currentLocationHref(), isSandboxDocument());
    this.loginContextValue = detected.context;
    this.launchTokenValue = detected.launchToken;
  }

  /** 当前文档 URL：优先可注入环境，其次真实 window.location。 */
  private currentLocationHref(): string {
    try { return this.environment.locationHref?.() ?? (globalThis as { location?: { href?: unknown } }).location?.href as string ?? ""; }
    catch { return ""; }
  }

  /** 钱包启动时与启动窗口通信的来源；其余路径用配置的钱包来源。 */
  private peerOrigin(): string {
    return this.loginContextValue.kind === "walletLaunch" ? this.loginContextValue.origin : this.targetOrigin;
  }

  /** 传输方式：仅内部使用，App 不配置。 */
  private transportMode(): "popup" | "iframe" | "appView" {
    return this.loginContextValue.kind === "walletLaunch" ? this.loginContextValue.mode : "popup";
  }

  private invalidLaunchContextError(): KeymasterTransportError {
    const reason = this.loginContextValue.kind === "invalid" ? this.loginContextValue.reason : "launch context unavailable";
    return new KeymasterTransportError("invalid_launch_context", `Wallet launch context is invalid; reopen the app from Keymaster (${reason})`);
  }

  /** 登录成功后从 URL 移除一次性令牌；失败仅为附属错误，不回滚授权、不输出令牌或完整 URL。 */
  private clearLaunchTokenFromUrl(): void {
    try {
      const href = this.currentLocationHref();
      if (!href) return;
      const url = new URL(href);
      if (!url.searchParams.has("launchToken")) return;
      url.searchParams.delete("launchToken");
      if (this.environment.replaceLocationHref) this.environment.replaceLocationHref(url.href);
      else {
        const history = (globalThis as { history?: { state: unknown; replaceState(state: unknown, title: string, url: string): void } }).history;
        history?.replaceState(history.state, "", url.href);
      }
    } catch { /* best-effort 附属清理 */ }
  }

  /**
   * Current browser transport state.
   *
   * @group Transport
   */
  get state(): KeymasterConnectState {
    return this.stateValue;
  }

  /**
   * Establishes the browser transport.
   *
   * @group Transport
   */
  connect(): Promise<void> {
    // Files 的业务端口优先于网站的弹窗配置。端口未交接时不能回退到窗口。
    if ((globalThis as { __KEYMASTER_SANDBOX_SHIM__?: boolean }).__KEYMASTER_SANDBOX_SHIM__ === true) {
      if (this.isConnected()) return Promise.resolve();
      return this.resolveSandboxPort().then(port => {
        if (!port) throw new KeymasterTransportError("ready_timeout", "Sandbox business port unavailable");
        return this.connectViaPort(port);
      });
    }
    if (this.loginContextValue.kind === "invalid") {
      this.setState("disconnected");
      return Promise.reject(this.invalidLaunchContextError());
    }
    return this.transportMode() === "popup" ? this.connectPopup() : this.connectLaunchedWindow();
  }

  /**
   * Sends any public Connect method with compile-time parameter and result
   * inference.
   *
   * @group Transport
   */
  async request<M extends ProtocolMethod>(
    method: M,
    params: MethodParams<M>,
    options: KeymasterRequestOptions = {}
  ): Promise<MethodResult<M>> {
    if (options.signal?.aborted) throw abortReason(options.signal);
    if (!PROTOCOL_METHODS.includes(method)) throw new TypeError("Unknown Connect method");
    if (!params || typeof params !== "object" || Array.isArray(params)) throw new TypeError("params must be an object");
    for (const field of ["walletPublicKeyHex", "networkIdentity", "bsvNetwork", "assetId"]) {
      if (field in params) throw new TypeError(`Removed wallet selector: ${field}`);
    }
    const establishing = method === "connect.login";
    if (establishing && "launchToken" in params) throw new TypeError("launchToken is injected by the SDK from the wallet launch URL; applications must not supply it");
    if (this.establishmentActive) throw new TypeError("Connection establishment is already pending");
    if (establishing) this.establishmentActive = true;
    let launchInjected = false;
    try {
      // 建连证明在传输层统一附带：无论调用方走 login() 便捷方法还是
      // 直接 request("connect.login")，当前入口的发布记录字符串都会被整体
      // 附上（若有）；解码、验签与来源核对全部归钱包。
      let effectiveParams: MethodParams<M> = params;
      if (establishing) {
        // 启动标记残缺时终止本次登录：不猜窗口、不弹窗补救、不自动重试。
        if (this.loginContextValue.kind === "invalid") throw this.invalidLaunchContextError();
        const withProof = (params as Record<string, unknown>).publicationProof === undefined
          ? withOwnPublicationRecord(params)
          : params;
        if (this.loginContextValue.kind === "walletLaunch") {
          if (this.launchAttemptSent) throw new KeymasterTransportError("invalid_launch_context", "Launch token already used; reopen the app from Keymaster");
          // 钱包启动分支只提交 SDK 注入的令牌（及可选证明/挑战），普通分支的
          // text/claims 不转成新增权限；沙箱文档为 manual 上下文，走普通报文。
          const source = withProof as Record<string, unknown>;
          effectiveParams = {
            launchToken: this.launchTokenValue,
            ...(source.publicationProof !== undefined ? { publicationProof: source.publicationProof } : {}),
            ...(source.loginChallenge !== undefined ? { loginChallenge: source.loginChallenge } : {}),
          } as MethodParams<M>;
          launchInjected = true;
        } else {
          effectiveParams = withProof as MethodParams<M>;
        }
      }
      if (establishing && this.pending.size) throw new TypeError("Cannot establish a connection while requests are pending");
      if (!establishing && !this.bindingId) throw new KeymasterProtocolError("invalid_request", "Login before making business requests");
      if ([...this.pending.values()].some(request => request.method === "connect.login")) throw new TypeError("Connection establishment is already pending");
      // 只有显式建连可以打开窗口。业务仅使用现有传输，失效直接断开。
      if (establishing) {
        const abortOpening = () => this.disconnect(abortReason(options.signal!));
        options.signal?.addEventListener("abort", abortOpening, { once: true });
        try { await this.connect(); }
        finally { options.signal?.removeEventListener("abort", abortOpening); }
      }
      if (establishing && this.pending.size) throw new TypeError("Cannot establish a connection while requests are pending");
      if ([...this.pending.values()].some(request => request.method === "connect.login")) throw new TypeError("Connection establishment is already pending");
      if (options.signal?.aborted) throw abortReason(options.signal);

      const target = this.sessionWindow;
      if (!target || isWindowClosed(target) || (!establishing && this.stateValue !== "connected")) {
        const error = new KeymasterTransportError("wallet_closed", "Wallet connection is unavailable; login again");
        this.disconnect(error);
        throw error;
      }
      const requestId = options.requestId ?? this.environment.randomUUID();
      if (!requestId || new TextEncoder().encode(requestId).length > 256 || this.pending.has(requestId)) {
        throw new TypeError("requestId must be 1–256 UTF-8 bytes and unique among pending requests");
      }
      const timeoutMs = positiveNumber(options.timeoutMs ?? this.options.requestTimeoutMs, "timeoutMs");

      return await new Promise<MethodResult<M>>((resolve, reject) => {
        const timer = this.environment.setTimeout(() => {
          this.postCancel(requestId);
          this.deletePending(requestId);
          const error = new KeymasterTransportError("request_timeout", `Keymaster request timed out: ${method}`);
          if (establishing) this.disconnect(error);
          reject(error);
        }, timeoutMs);
        const abortListener = options.signal
          ? () => {
              this.postCancel(requestId);
              this.deletePending(requestId);
              if (establishing) this.disconnect(abortReason(options.signal!));
              reject(abortReason(options.signal!));
            }
          : undefined;
        if (abortListener) options.signal!.addEventListener("abort", abortListener, { once: true });
        this.pending.set(requestId, {
          method,
          resolve: (value) => resolve(value as MethodResult<M>),
          reject,
          timer,
          signal: options.signal,
          abortListener
        });

        try {
          const packet = encodePacket({
            v: PROTOCOL_VERSION,
            type: "request",
            ...(!establishing ? { bindingId: this.bindingId } : {}),
            id: requestId,
            method,
            params: effectiveParams
          } as unknown as Record<string, unknown>, method, "request");
          if (launchInjected) this.launchAttemptSent = true;
          target.postMessage(packet, this.peerOrigin());
        } catch (cause) {
          this.deletePending(requestId);
          const error = new KeymasterTransportError("send_failed", errorMessage(cause, "Unable to send Keymaster request"));
          this.disconnect(error);
          reject(error);
        }
      });
    } finally {
      if (establishing) this.establishmentActive = false;
    }
  }

  /**
   * Calls `connect.login` to create a persistent Connect session. In a
   * wallet-launched page the SDK injects the one-time launch token itself
   * and talks to the launching window; see {@link KeymasterConnectClient.loginContext}.
   *
   * @group Connect
   */
  login(params: ConnectLoginParams, options?: KeymasterRequestOptions): Promise<ConnectLoginResult> {
    return this.request("connect.login", params, options);
  }

  /**
   * Calls `connect.logout` to revoke a persistent Connect session.
   *
   * @group Connect
   */
  logout(options?: KeymasterRequestOptions): Promise<ConnectLogoutResult> {
    if (options !== undefined && (typeof options !== "object" || options === null)) return Promise.reject(new TypeError("logout no longer accepts a wallet public key"));
    return this.request("connect.logout", {}, options);
  }

  /**
   * Calls `identity.get` to return signed identity claims for the session
   * owner.
   *
   * @group Identity
   */
  identityGet(params: IdentityGetParams, options?: KeymasterRequestOptions): Promise<IdentityGetResult> {
    return this.request("identity.get", params, options);
  }

  /**
   * Calls `intent.sign` to sign caller-provided bytes with a human-readable
   * intent.
   *
   * @group Identity
   */
  intentSign(params: IntentSignParams, options?: KeymasterRequestOptions): Promise<IntentSignResult> {
    return this.request("intent.sign", params, options);
  }

  /**
   * Calls `cipher.encrypt` to encrypt origin-bound application data.
   *
   * @group Cipher
   */
  cipherEncrypt(params: CipherEncryptParams, options?: KeymasterRequestOptions): Promise<CipherEncryptResult> {
    return this.request("cipher.encrypt", params, options);
  }

  /**
   * Calls `cipher.decrypt` to decrypt data previously returned by
   * `cipher.encrypt`.
   *
   * @group Cipher
   */
  cipherDecrypt(params: CipherDecryptParams, options?: KeymasterRequestOptions): Promise<CipherDecryptResult> {
    return this.request("cipher.decrypt", params, options);
  }

  /**
   * 请求 `payment.pay`；资金审批、选币与持久幂等由钱包负责。
   * Promise resolve 不等于已广播，应检查返回状态。
   *
   * @group Payment
   */
  paymentPay(params: PaymentPayParams, options?: KeymasterRequestOptions): Promise<PaymentPayResult> {
    return this.request("payment.pay", params, options);
  }

  /** 按原业务 ID 只读查询付款状态，不自动重付或更换 ID。 */
  readonly payment = {
    status: (params: PaymentStatusParams, options?: KeymasterRequestOptions) => this.paymentStatus(params, options),
  };

  readonly chain = {
    /** 一次性读取钱包已同步的链尖高度和区块哈希。 */
    getHeight: async (options?: KeymasterRequestOptions): Promise<ChainHeightResult> => {
      const snapshot = parseChainHeight(await this.request("chain.get_height", {}, options));
      if (!snapshot) throw new KeymasterProtocolError("invalid_request", "Malformed chain height result");
      this.chainHeight = snapshot;
      return { ...snapshot };
    },
    /** 接收已有链尖及后续高度或哈希变化，返回退订函数。 */
    subscribeHeight: (handler: (height: ChainHeightResult) => void): (() => void) => {
      this.heightListeners.add(handler);
      if (this.chainHeight) this.notifyHeight(handler, this.chainHeight);
      return () => { this.heightListeners.delete(handler); };
    },
    listScriptHistory: (params: MethodParams<"chain.list_script_history">, options?: KeymasterRequestOptions) =>
      this.request("chain.list_script_history", params, options),
    getTransaction: (txid: string, options?: KeymasterRequestOptions & { observedRawTxHex?: string }) =>
      this.request("chain.get_transaction", { txid, observedRawTxHex: options?.observedRawTxHex }, options),
    /** Observe up to 20 transactions with optional raw bytes and no block position lookup. */
    getTransactions: (params: MethodParams<"chain.get_transactions">, options?: KeymasterRequestOptions) =>
      this.request("chain.get_transactions", params, options),
    listScriptUnspent: (script: string, options?: KeymasterRequestOptions) => this.request("chain.list_script_unspent", { script }, options),
    broadcast: (rawTxHex: string, options?: KeymasterRequestOptions) => this.request("chain.broadcast", { rawTxHex }, options),
  };

  readonly application = {
    getPublicKey: (purpose: string, options?: KeymasterRequestOptions) => this.request("application.key", { purpose }, options),
    signMessage: (params: MethodParams<"application.sign_message">, options?: KeymasterRequestOptions) =>
      this.request("application.sign_message", params, options),
    signPayment: (params: MethodParams<"application.sign_payment">, options?: KeymasterRequestOptions) =>
      this.request("application.sign_payment", params, options),
  };

  /** Access files held in the wallet's local storage. @group MSFile */
  readonly msfile = {
    /** Import a complete file. */
    import: (params: MethodParams<"msfile.import">, options?: KeymasterRequestOptions) => this.request("msfile.import", params, options),
    /** Read a complete file from wallet storage by seed hash. */
    read: (seedHashHex: string, options?: KeymasterRequestOptions) =>
      this.request("msfile.content.read", { seedHashHex }, options),
    /** Check availability in the wallet's local storage. */
    stat: (params: MsFileStatParams, options?: KeymasterRequestOptions): Promise<MsFileStatResult> =>
      this.request("msfile.stat", params, options),
    /** Read a MasterSeed from local storage. The wallet handles any purchase. */
    readSeed: (params: MsFileSeedReadParams, options?: KeymasterRequestOptions): Promise<MsFileReadResult> =>
      this.request("msfile.seed.read", params, options),
    /** Read a single block from local storage. The wallet handles any purchase. */
    readBlock: (params: MsFileBlockReadParams, options?: KeymasterRequestOptions): Promise<MsFileReadResult> =>
      this.request("msfile.block.read", params, options),
  };

  /** Find and purchase files, manage purchase progress, and follow StreamSeed. @group BitFS */
  readonly bitfs = {
    /** Check whether the active wallet can serve newly imported files. */
    sellerStatus: (options?: KeymasterRequestOptions) => this.request("bitfs.seller.status", {}, options),
    /** Acquire a complete file by seed hash. */
    purchase: (seedHashHex: string, options?: KeymasterRequestOptions & Pick<MethodParams<"bitfs.purchase">, "clientRequestId" | "maxFullBlockPriceSatoshis">) =>
      this.request("bitfs.purchase", {
        seedHashHex,
        ...(options?.clientRequestId !== undefined ? { clientRequestId: options.clientRequestId } : {}),
        ...(options?.maxFullBlockPriceSatoshis !== undefined ? { maxFullBlockPriceSatoshis: options.maxFullBlockPriceSatoshis } : {}),
      }, options),
    /** Query the original purchase. */
    purchaseStatus: (clientRequestId: string, options?: KeymasterRequestOptions) =>
      this.request("bitfs.purchase.status", { clientRequestId }, options),
    /** Open verified content or start/resume its authorized download. */
    openPurchase: (params: MethodParams<"bitfs.purchase.open">, options?: KeymasterRequestOptions) =>
      this.request("bitfs.purchase.open", params, options),
    /** Query the wallet block-price ceiling or adjust an owned running purchase. */
    purchasePrice: (params: MethodParams<"bitfs.purchase.price"> = {}, options?: KeymasterRequestOptions) =>
      this.request("bitfs.purchase.price", params, options),
    /** Read up to 256 KiB from verified content while its download continues. */
    purchaseRange: (params: MethodParams<"bitfs.purchase.range">, options?: KeymasterRequestOptions) =>
      this.request("bitfs.purchase.range", params, { ...options, timeoutMs: options?.timeoutMs ?? 65_000 }),
    followStream: (params: MethodParams<"bitfs.streamseed.follow">, options?: KeymasterRequestOptions) =>
      this.request("bitfs.streamseed.follow", params, options),
    readStream: (params: MethodParams<"bitfs.streamseed.read">, options?: KeymasterRequestOptions) =>
      this.request("bitfs.streamseed.read", params, options),
  };

  paymentStatus(params: PaymentStatusParams, options?: KeymasterRequestOptions): Promise<PaymentStatusResult> {
    return this.request("payment.status", params, options);
  }

  /**
   * 发布到任意精确频道；owner、公钥签名和消息编号由 Keymaster 生成。
   *
   * @group Channel
   */
  channelPublish(
    params: ChannelPublishParams,
    options?: KeymasterRequestOptions
  ): Promise<ChannelPublishResult> {
    return this.request("channel.publish", params, options);
  }

  /**
   * 替换当前 Connect caller 的精确频道订阅集合；传空数组表示释放。
   *
   * @group Channel
   */
  channelSubscriptionSet(
    params: ChannelSubscriptionSetParams,
    options?: KeymasterRequestOptions
  ): Promise<ChannelSubscriptionSetResult> {
    return this.request("channel.subscription_set", params, options);
  }

  /**
   * Cancels a locally pending request. Keymaster only cancels work that has not
   * entered execution; cancellation is therefore best-effort remotely.
   *
   * @group Transport
   */
  cancel(requestId: string, reason: unknown = new DOMException("The operation was aborted", "AbortError")): boolean {
    const pending = this.pending.get(requestId);
    if (!pending) return false;
    this.postCancel(requestId);
    this.deletePending(requestId);
    if (pending.method === "connect.login") this.disconnect(reason);
    pending.reject(reason);
    return true;
  }

  private connectPopup(): Promise<void> {
    if (this.isConnected()) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;
    const url = new URL(this.options.popupPath, `${this.targetOrigin}/`);
    if (url.origin !== this.targetOrigin) return Promise.reject(new TypeError("popupPath must resolve inside targetOrigin"));
    this.installListener();
    // 先建立等待和取消入口，再通知调用方；opening 回调可能同步取消或卸载页面。
    const ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = this.environment.setTimeout(() => this.disconnect(new KeymasterTransportError("ready_timeout", "Timed out waiting for the wallet to initialize or unlock")), this.options.readyTimeoutMs);
    });
    this.readyPromise = ready;
    this.setState("opening");
    if (this.readyPromise !== ready) return ready;
    try {
      const target = this.environment.open(url.href, "_blank", "");
      // open 的浏览器适配器也可能触发同步取消，结束的尝试不能重新安装资源。
      if (this.readyPromise !== ready) return ready;
      if (!target) {
        this.disconnect(new KeymasterTransportError("popup_blocked", "Keymaster wallet window was blocked"));
      } else {
        this.sessionWindow = target;
        this.startClosePolling();
      }
    } catch (cause) {
      this.disconnect(new KeymasterTransportError("send_failed", errorMessage(cause, "Unable to open Keymaster wallet")));
    }
    return ready;
  }

  /** 解析沙箱垫片交接的业务端口；垫片存在但端口未到时等待就绪（模块可能先于端口到达执行）。 */
  private async resolveSandboxPort(): Promise<MessagePort | null> {
    const g = globalThis as unknown as {
      __KEYMASTER_SANDBOX_BUSINESS_PORT__?: unknown;
      __KEYMASTER_SANDBOX_SHIM__?: unknown;
      __KEYMASTER_SANDBOX_PORT_READY__?: unknown;
    };
    const asPort = (value: unknown): MessagePort | null =>
      value && typeof value === "object" && typeof (value as { postMessage?: unknown }).postMessage === "function" ? (value as MessagePort) : null;
    const immediate = asPort(g.__KEYMASTER_SANDBOX_BUSINESS_PORT__);
    if (immediate) return immediate;
    if (g.__KEYMASTER_SANDBOX_SHIM__ !== true) return null;
    const ready = g.__KEYMASTER_SANDBOX_PORT_READY__;
    if (!ready || typeof (ready as { then?: unknown }).then !== "function") return null;
    const waited = await Promise.race([
      Promise.resolve(ready as Promise<unknown>),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
    ]);
    return asPort(waited) ?? asPort(g.__KEYMASTER_SANDBOX_BUSINESS_PORT__);
  }

  /** 钱包启动窗口传输：iframe 用实际父窗口，appView 用 opener；窗口缺失直接失败，不降级 popup。 */
  private connectLaunchedWindow(): Promise<void> {
    if (this.isConnected()) return Promise.resolve();
    return this.resolveSandboxPort().then((port) => port ? this.connectViaPort(port) : this.openLaunchedWindow());
  }

  /** 沙箱业务端口传输：端口即宿主绑定通道，ready 与全部业务帧只走该端口。 */
  private connectViaPort(port: MessagePort): Promise<void> {
    const adapter = {
      closed: false,
      postMessage: (message: unknown) => { port.postMessage(message); },
    };
    const handler = (event: MessageEvent) => {
      this.handleMessage({ data: event.data, origin: this.peerOrigin(), source: adapter } as unknown as MessageEvent);
    };
    this.portTransport = port;
    this.portMessageHandler = handler;
    port.addEventListener("message", handler);
    port.start?.();
    this.sessionWindow = adapter as unknown as Window;
    try {
      adapter.postMessage({ v: PROTOCOL_VERSION, type: "ready" });
    } catch (cause) {
      this.disconnect(new KeymasterTransportError("send_failed", errorMessage(cause, "Unable to send sandbox ready")));
      return Promise.reject(new KeymasterTransportError("send_failed", errorMessage(cause, "Unable to send sandbox ready")));
    }
    this.setState("connected");
    return Promise.resolve();
  }

  private openLaunchedWindow(): Promise<void> {
    const launchedMode = this.transportMode();
    const parent = launchedMode === "iframe" ? this.environment.parent() : this.environment.opener();
    if (!parent || isWindowClosed(parent)) {
      const code: KeymasterTransportErrorCode = this.stateValue === "idle"
        ? (launchedMode === "iframe" ? "not_embedded" : "no_opener")
        : "appview_session_lost";
      this.setState("disconnected");
      return Promise.reject(new KeymasterTransportError(
        code,
        "Wallet launcher unavailable; launch the app from Keymaster"
      ));
    }
    this.installListener();
    this.sessionWindow = parent;
    try {
      parent.postMessage({ v: PROTOCOL_VERSION, type: "ready" }, this.peerOrigin());
    } catch (cause) {
      this.sessionWindow = null;
      this.setState("disconnected");
      return Promise.reject(new KeymasterTransportError("send_failed", errorMessage(cause, "Unable to send appView ready")));
    }
    this.startClosePolling();
    this.setState("connected");
    return Promise.resolve();
  }

  private readonly handleMessage = (event: MessageEvent): void => {
    if (!this.sessionWindow || event.origin !== this.peerOrigin() || event.source !== this.sessionWindow) return;
    const rawData = event.data as Record<string, unknown> | null;
    if (!rawData || typeof rawData !== "object") return;

    // 业务结果与事件只接受封包 { message, payloads }；控制帧与工具协议保持裸帧约定。
    if (isConnectPacket(rawData)) {
      const packetMessage = rawData.message as Record<string, unknown>;
      if (packetMessage.v !== PROTOCOL_VERSION) {
        if (packetMessage.type === "result") this.disconnect(new KeymasterTransportError("unsupported_protocol", "Incompatible Keymaster protocol version"));
        return;
      }
      if (packetMessage.type === "event" && typeof packetMessage.event === "string") {
        let decoded: Record<string, unknown>;
        try { decoded = decodePacket(rawData, packetMessage.event, "event"); } catch { return; }
        this.handleDecodedEvent(decoded);
        return;
      }
      if (packetMessage.type === "result" && typeof packetMessage.id === "string" && typeof packetMessage.ok === "boolean") {
        const pendingForDecode = this.pending.get(packetMessage.id);
        if (!pendingForDecode) return;
        let decoded: Record<string, unknown>;
        try { decoded = decodePacket(rawData, pendingForDecode.method, "result"); }
        catch {
          this.deletePending(packetMessage.id);
          pendingForDecode.reject(new KeymasterProtocolError("invalid_request", "Malformed Keymaster result packet"));
          return;
        }
        this.handleDecodedResult(decoded);
        return;
      }
      return;
    }

    const value = rawData;
    if (typeof value.type !== "string") return;
    if (value.v !== PROTOCOL_VERSION) {
      if (value.type === "ready") this.disconnect(new KeymasterTransportError("unsupported_protocol", "Incompatible Keymaster protocol version"));
      return;
    }
    if (this.aiTools.handle(value)) return;
    if (value.type === "ready") {
      if (this.transportMode() === "popup" && this.readyPromise) this.finishReady();
      else if (this.bindingId) this.disconnect(new KeymasterTransportError("wallet_closed", "Wallet runtime changed; login again"));
      return;
    }
    if (value.type === "closing") {
      this.disconnect(new KeymasterTransportError("wallet_closed", "Keymaster wallet connection is closing"));
      return;
    }
    if (value.type === "revoked" && value.authorizationId === this.authorizationId) {
      const revokedError = new KeymasterProtocolError("authorization_expired", "Application connection authorization was revoked");
      this.disconnect(revokedError);
      return;
    }
    // 裸业务结果帧属于旧协议：拒绝并终结对应等待，不按结果处理。
    if (value.type === "result" && typeof value.id === "string") {
      const pending = this.pending.get(value.id);
      if (pending) {
        this.deletePending(value.id);
        pending.reject(new KeymasterProtocolError("invalid_request", "Unpacketized Keymaster result rejected"));
      }
    }
    return;
  };

  private handleDecodedEvent(value: Record<string, unknown>): void {
    // 只投递当前公开契约中的事件，避免已删除能力仍透传给 App。
    if (value.event !== "channel.message_received" && value.event !== "chain.height_changed") return;
    try { if (!this.identityValue || value.bindingId !== this.bindingId || !sameNetworkIdentity(this.identityValue, validateNetworkIdentity(value.networkIdentity))) return; } catch { return; }
    if (value.event === "chain.height_changed") {
      const next = parseChainHeight(value.data);
      if (!next || (next.height === this.chainHeight?.height && next.blockHash === this.chainHeight.blockHash)) return;
      this.chainHeight = next;
      for (const handler of [...this.heightListeners]) {
        if (this.bindingId !== value.bindingId) return;
        if (this.heightListeners.has(handler)) this.notifyHeight(handler, next);
      }
      if (this.bindingId !== value.bindingId) return;
    }
    try {
      this.options.onEvent?.(value as unknown as ProtocolEventMessage);
    } catch {
      // Consumer callbacks do not own the transport event loop.
    }
  }

  private handleDecodedResult(value: Record<string, unknown>): void {
    if (typeof value.id !== "string" || typeof value.ok !== "boolean") return;
    const result = value as unknown as ProtocolResultMessage;
    const pending = this.pending.get(result.id);
    if (!pending) return;
    this.deletePending(result.id);
    if (!result.ok) {
      // 关联到本请求的错误帧也必须校验，避免清掉计时器后因空 error 抛异常而永久悬挂。
      if (!result.error || typeof result.error.code !== "string" || !result.error.code || typeof result.error.message !== "string") {
        pending.reject(new KeymasterProtocolError("invalid_request", "Malformed Keymaster error result"));
        return;
      }
      if (result.error.code === "connection_expired" || result.error.code === "authorization_expired") this.disconnect(new KeymasterProtocolError(result.error.code, result.error.message));
      if (pending.method === "connect.login") this.disconnect(new KeymasterProtocolError(result.error.code, result.error.message));
      pending.reject(new KeymasterProtocolError(result.error.code, result.error.message));
      return;
    }
    try {
      const identity = validateNetworkIdentity(value.networkIdentity);
      if (pending.method === "connect.login") {
        const connected = result.result as { networkIdentity: unknown; authorizationId: string };
        if (!sameNetworkIdentity(identity, validateNetworkIdentity(connected.networkIdentity)) || typeof value.bindingId !== "string" || !value.bindingId || typeof connected.authorizationId !== "string" || !connected.authorizationId) throw new Error("Invalid connection identity or binding");
        this.aiTools.clear(new Error("Connection binding replaced; register tools again"));
        this.chainHeight = undefined;
        this.identityValue = Object.freeze({ ...identity });
        this.authorizationId = connected.authorizationId;
        this.bindingId = value.bindingId;
        this.setState("connected");
        // 钱包启动登录成功后从 URL 移除一次性令牌（保留模式/来源/其余参数与 history.state）。
        if (this.loginContextValue.kind === "walletLaunch") this.clearLaunchTokenFromUrl();
      } else if (!this.identityValue || value.bindingId !== this.bindingId || !sameNetworkIdentity(this.identityValue, identity)) {
        throw new Error("Keymaster connection identity mismatch");
      }
      if (pending.method === "connect.logout") {
        this.disconnect(new KeymasterTransportError("client_closed", "Logged out"));
      }
      pending.resolve(result.result);
    } catch (error) {
      pending.reject(new KeymasterProtocolError("invalid_request", errorMessage(error, "Invalid connection result")));
    }
  }

  private isConnected(): boolean {
    return this.stateValue === "connected" && !!this.sessionWindow && !isWindowClosed(this.sessionWindow);
  }

  private installListener(): void {
    if (this.listenerInstalled) return;
    this.environment.addMessageListener(this.handleMessage);
    this.environment.addPageHideListener?.(this.handlePageHide);
    this.listenerInstalled = true;
  }

  private finishReady(): void {
    if (!this.readyPromise) return;
    if (this.readyTimer !== null) this.environment.clearTimeout(this.readyTimer);
    this.readyTimer = null;
    this.readyResolve?.();
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
    this.setState("connected");
  }

  private failReady(reason: unknown): void {
    if (this.readyTimer !== null) this.environment.clearTimeout(this.readyTimer);
    this.readyTimer = null;
    this.readyReject?.(reason);
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
  }

  /** 仅清理本地运行态，页签关闭不发送握手或等待回复。 */
  private readonly handlePageHide = (): void => {
    if (this.sessionWindow && this.bindingId) {
      try { this.sessionWindow.postMessage({ v: PROTOCOL_VERSION, type: "client_unloaded", bindingId: this.bindingId }, this.peerOrigin()); } catch { /* Unload notification is best effort. */ }
    }
    this.disconnect(new KeymasterTransportError("client_closed", "Application page unloaded"));
  };

  private notifyHeight(handler: (height: ChainHeightResult) => void, snapshot: ChainHeightResult): void {
    try { handler({ ...snapshot }); } catch { /* 监听器独立于传输与其他监听器。 */ }
  }

  private disconnect(reason: unknown): void {
    this.aiTools.clear(reason);
    this.identityValue = null;
    this.bindingId = null;
    this.chainHeight = undefined;
    this.rejectAll(reason);
    this.failReady(reason);
    this.stopClosePolling();
    this.sessionWindow = null;
    if (this.portTransport && this.portMessageHandler) {
      try { this.portTransport.removeEventListener("message", this.portMessageHandler); } catch { /* 端口已失效 */ }
    }
    this.portTransport = null;
    this.portMessageHandler = null;
    this.authorizationId = null;
    if (this.listenerInstalled) {
      this.environment.removeMessageListener(this.handleMessage);
      this.environment.removePageHideListener?.(this.handlePageHide);
      this.listenerInstalled = false;
    }
    this.setState("disconnected");
  }

  private startClosePolling(): void {
    this.stopClosePolling();
    this.closePoller = this.environment.setInterval(() => {
      if (this.sessionWindow && isWindowClosed(this.sessionWindow)) {
        this.disconnect(new KeymasterTransportError("wallet_closed", "Wallet window is closed"));
      }
    }, this.options.closePollMs);
  }

  private stopClosePolling(): void {
    if (this.closePoller !== null) this.environment.clearInterval(this.closePoller);
    this.closePoller = null;
  }

  private rejectAll(reason: unknown): void {
    for (const [id, pending] of this.pending) {
      this.deletePending(id);
      pending.reject(reason);
    }
  }

  private deletePending(id: string): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.environment.clearTimeout(pending.timer);
    if (pending.signal && pending.abortListener) {
      pending.signal.removeEventListener("abort", pending.abortListener);
    }
    this.pending.delete(id);
  }

  private postCancel(id: string): void {
    try {
      this.sessionWindow?.postMessage({ v: PROTOCOL_VERSION, type: "cancel", id, ...(this.bindingId ? { bindingId: this.bindingId } : {}) }, this.peerOrigin());
    } catch {
      // Protocol cancellation is best-effort.
    }
  }

  private setState(state: KeymasterConnectState): void {
    if (state === this.stateValue) return;
    this.stateValue = state;
    try {
      this.options.onStateChange?.(state);
    } catch {
      // Consumer callbacks cannot interrupt lifecycle transitions.
    }
  }
}

/** Creates a client without using `new`. */
export function createKeymasterConnect(options: KeymasterConnectOptions): KeymasterConnectClient {
  return new KeymasterConnectClient(options);
}

/** Creates the production environment adapter from the current browser window. */
export function createBrowserEnvironment(): KeymasterBrowserEnvironment {
  if (typeof window === "undefined") {
    throw new TypeError("keymaster-connect requires a browser Window or an explicit environment");
  }
  return {
    open: (url, target, features) => window.open(url, target, features),
    opener: () => window.opener,
    parent: () => window.parent !== window ? window.parent : null,
    addMessageListener: (listener) => window.addEventListener("message", listener),
    removeMessageListener: (listener) => window.removeEventListener("message", listener),
    setTimeout: (handler, timeoutMs) => window.setTimeout(handler, timeoutMs),
    clearTimeout: (timer) => window.clearTimeout(timer),
    setInterval: (handler, intervalMs) => window.setInterval(handler, intervalMs),
    clearInterval: (timer) => window.clearInterval(timer),
    addPageHideListener: listener => window.addEventListener("pagehide", listener),
    removePageHideListener: listener => window.removeEventListener("pagehide", listener),
    locationHref: () => window.location.href,
    replaceLocationHref: (href) => window.history.replaceState(window.history.state, "", href),
    randomUUID: () => window.crypto.randomUUID()
  };
}

/** Files 沙箱垫片存在即沙箱文档：业务只走垫片交接端口，优先于一切 URL 启动标记。 */
function isSandboxDocument(): boolean {
  return (globalThis as { __KEYMASTER_SANDBOX_SHIM__?: boolean }).__KEYMASTER_SANDBOX_SHIM__ === true;
}

/**
 * 从当前 URL 识别钱包启动上下文。`launchToken`、`sessionWindowOrigin`
 * 任一键出现，或 `mode=iframe/appView`，即进入钱包启动检查；三项不完整、
 * 重复或来源不精确时判无效，不猜测缺省模式。普通业务查询（如 `mode=edit`）不占用标记。
 */
function detectLoginContext(locationHref: string, sandbox: boolean): { context: KeymasterLoginContext; launchToken: string | null } {
  const manual = { context: Object.freeze({ kind: "manual" }) as KeymasterLoginContext, launchToken: null };
  if (sandbox || !locationHref) return manual;
  let url: URL;
  try { url = new URL(locationHref); } catch { return manual; }
  const query = url.searchParams;
  const modes = query.getAll("mode");
  const marked = query.has("launchToken") || query.has("sessionWindowOrigin") || modes.includes("iframe") || modes.includes("appView");
  if (!marked) return manual;
  const invalid = (reason: string) => ({ context: Object.freeze({ kind: "invalid", reason }) as KeymasterLoginContext, launchToken: null });
  if (query.getAll("launchToken").length > 1 || query.getAll("sessionWindowOrigin").length > 1 || modes.length > 1)
    return invalid("duplicate launch parameters");
  const mode = query.get("mode");
  if (mode !== "iframe" && mode !== "appView") return invalid("launch mode missing or unsupported");
  const originRaw = query.get("sessionWindowOrigin");
  if (!originRaw) return invalid("session window origin missing");
  let origin: string;
  try {
    const parsed = new URL(originRaw);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.origin !== originRaw) throw new Error("not exact origin");
    origin = parsed.origin;
  } catch { return invalid("session window origin is not an exact http(s) origin"); }
  const launchToken = query.get("launchToken");
  if (!launchToken) return invalid("launch token missing; reopen from Keymaster");
  return { context: Object.freeze({ kind: "walletLaunch", mode, origin }) as KeymasterLoginContext, launchToken };
}

function normalizeHttpOrigin(input: string): string {
  const url = new URL(input);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("targetOrigin must use http or https");
  }
  return url.origin;
}

function positiveNumber(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new TypeError(`${name} must be a positive number`);
  return value;
}

function isWindowClosed(value: Window): boolean {
  try {
    return value.closed === true;
  } catch {
    return true;
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted", "AbortError");
}

function errorMessage(value: unknown, fallback: string): string {
  return value instanceof Error && value.message ? value.message : fallback;
}

/** 主动建连时附带当前入口的发布记录字符串（若有）；钱包仍解码验签并核对实际来源。 */
function withOwnPublicationRecord<P extends object>(params: P): P {
  const provided = (params as Record<string, unknown>).publicationProof;
  if (provided !== undefined) {
    if (typeof provided !== "string" || provided.length === 0) throw new TypeError("publicationProof must be a non-empty record string");
    return params;
  }
  const record = readOwnPublicationRecord();
  return record === null ? params : { ...params, publicationProof: record };
}

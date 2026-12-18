// Package connectenvelope 实现 Connect 通用签名信封
// （keymaster.connect.envelope.v1）的确定性构造、严格解析与验签。
//
// 本包是通用信封的唯一 Go 实现：钱包侧构建（CLI）与服务端验证
// （Keyora、域名服务）共用同一份代码，不再经由域名业务协议仓。
// 业务策略（管理员公钥限制、域名意图绑定、挑战消费）仍归各消费方。
package connectenvelope

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/decred/dcrd/dcrec/secp256k1/v4/ecdsa"
	"github.com/fxamacker/cbor/v2"
)

// parsePublicKey 校验小写压缩公钥并解析为曲线点（信封内部使用）。
func parsePublicKey(value string) (*secp256k1.PublicKey, error) {
	raw, err := hex.DecodeString(value)
	if err != nil || len(raw) != 33 || value != strings.ToLower(value) {
		return nil, errors.New("expected a lowercase compressed public key")
	}
	return secp256k1.ParsePubKey(raw)
}

// ConnectEnvelopeDomain 是当前通用签名信封的协议域；只接受此版本。
const ConnectEnvelopeDomain = "keymaster.connect.envelope.v1"

var connectEnvelopeDecMode = func() cbor.DecMode {
	mode, err := cbor.DecOptions{
		IndefLength:      cbor.IndefLengthForbidden,
		TagsMd:           cbor.TagsForbidden,
		DupMapKey:        cbor.DupMapKeyEnforcedAPF,
		MaxArrayElements: 32,
		MaxMapPairs:      32,
		MaxNestedLevels:  8,
	}.DecMode()
	if err != nil {
		panic(err)
	}
	return mode
}()

// ConnectEnvelope 是已严格解析的通用信封（11/12/13 项按用途）。
type ConnectEnvelope struct {
	Purpose            string
	AppPublicKeyHex    string
	Origin             string
	WalletPublicKeyHex string
	Network            string
	RequestID          string
	NonceHex           string
	IssuedAt           int64
	ExpiresAt          int64
	// 用途字段：identity=[text, projection]，login-proof=[challengeHex]，intent=[contentType, contentHash, text]
	Fields []any
	raw    []byte
}

func envelopeInt64(value any) (int64, bool) {
	switch v := value.(type) {
	case int64:
		return v, true
	case uint64:
		if v > uint64(1<<63-1) {
			return 0, false
		}
		return int64(v), true
	case int:
		return int64(v), true
	}
	return 0, false
}

// ParseConnectEnvelope 严格解析：规范编码逐字节一致、字段类型/长度/公钥真实性全部校验。
func ParseConnectEnvelope(envelope []byte) (*ConnectEnvelope, error) {
	if len(envelope) == 0 || len(envelope) > 8192 {
		return nil, errors.New("envelope size invalid")
	}
	var raw []any
	if err := connectEnvelopeDecMode.Unmarshal(envelope, &raw); err != nil {
		return nil, fmt.Errorf("envelope decode: %w", err)
	}
	if len(raw) < 11 {
		return nil, errors.New("envelope too short")
	}
	domain, _ := raw[0].(string)
	if domain != ConnectEnvelopeDomain {
		return nil, errors.New("envelope domain unsupported")
	}
	purpose, _ := raw[1].(string)
	appPub, _ := raw[2].(string)
	origin, _ := raw[3].(string)
	walletPub, _ := raw[4].(string)
	network, _ := raw[5].(string)
	requestID, _ := raw[6].(string)
	nonce, _ := raw[7].(string)
	iat, iatOK := envelopeInt64(raw[8])
	exp, expOK := envelopeInt64(raw[9])
	if !iatOK || !expOK || iat < 0 || exp > 1<<53-1 || exp <= iat || exp-iat > 300 {
		return nil, errors.New("envelope validity invalid")
	}
	if _, err := parsePublicKey(appPub); err != nil {
		return nil, fmt.Errorf("envelope app public key invalid")
	}
	if _, err := parsePublicKey(walletPub); err != nil {
		return nil, fmt.Errorf("envelope wallet public key invalid")
	}
	if origin == "" || (network != "main" && network != "test") || requestID == "" || len(requestID) > 256 {
		return nil, errors.New("envelope binding invalid")
	}
	if len(nonce) != 32 {
		return nil, errors.New("envelope nonce invalid")
	}
	if rawNonce, err := hex.DecodeString(nonce); err != nil || len(rawNonce) != 16 || hex.EncodeToString(rawNonce) != nonce {
		return nil, errors.New("envelope nonce invalid")
	}
	fields := raw[10:]
	switch purpose {
	case "login-proof":
		if len(raw) != 11 {
			return nil, errors.New("login-proof envelope length invalid")
		}
		challenge, ok := fields[0].(string)
		if !ok || len(challenge) != 64 {
			return nil, errors.New("login-proof challenge invalid")
		}
		if decoded, err := hex.DecodeString(challenge); err != nil || len(decoded) != 32 || hex.EncodeToString(decoded) != challenge {
			return nil, errors.New("login-proof challenge invalid")
		}
	case "identity":
		if len(raw) != 12 {
			return nil, errors.New("identity envelope length invalid")
		}
		text, ok1 := fields[0].(string)
		_, ok2 := fields[1].([]any)
		if !ok1 || text == "" || !ok2 {
			return nil, errors.New("identity envelope fields invalid")
		}
	case "intent":
		if len(raw) != 13 {
			return nil, errors.New("intent envelope length invalid")
		}
		contentType, ok1 := fields[0].(string)
		contentHash, ok2 := fields[1].([]byte)
		text, ok3 := fields[2].(string)
		if !ok1 || contentType == "" || !ok2 || len(contentHash) != 32 || !ok3 || text == "" {
			return nil, errors.New("intent envelope fields invalid")
		}
	default:
		return nil, errors.New("envelope purpose unsupported")
	}
	encoder, err := cbor.CoreDetEncOptions().EncMode()
	if err != nil {
		return nil, err
	}
	canonical, err := encoder.Marshal(raw)
	if err != nil || !bytes.Equal(canonical, envelope) {
		return nil, errors.New("envelope encoding not canonical")
	}
	return &ConnectEnvelope{
		Purpose: purpose, AppPublicKeyHex: strings.ToLower(appPub), Origin: origin,
		WalletPublicKeyHex: strings.ToLower(walletPub), Network: network, RequestID: requestID,
		NonceHex: nonce, IssuedAt: iat, ExpiresAt: exp, Fields: fields, raw: append([]byte(nil), envelope...),
	}, nil
}

// ChallengeHex 返回 login-proof 用途的挑战字段。
func (e *ConnectEnvelope) ChallengeHex() (string, bool) {
	if e.Purpose != "login-proof" || len(e.Fields) != 1 {
		return "", false
	}
	s, ok := e.Fields[0].(string)
	return s, ok
}

// ContentType returns the intent content type.
func (e *ConnectEnvelope) ContentType() (string, bool) {
	if e.Purpose != "intent" || len(e.Fields) != 3 {
		return "", false
	}
	s, ok := e.Fields[0].(string)
	return s, ok
}

// ContentHash returns the intent content hash.
func (e *ConnectEnvelope) ContentHash() ([]byte, bool) {
	if e.Purpose != "intent" || len(e.Fields) != 3 {
		return nil, false
	}
	b, ok := e.Fields[1].([]byte)
	return b, ok
}

// VerifySignature 以钱包公钥对 SHA256(envelope) 做 low-S secp256k1 验签。
func (e *ConnectEnvelope) VerifySignature(signature []byte) error {
	if len(signature) != 64 {
		return errors.New("signature length invalid")
	}
	key, err := parsePublicKey(e.WalletPublicKeyHex)
	if err != nil {
		return err
	}
	var r, s secp256k1.ModNScalar
	if r.SetByteSlice(signature[:32]) || s.SetByteSlice(signature[32:]) || r.IsZero() || s.IsZero() || s.IsOverHalfOrder() {
		return errors.New("signature scalar invalid")
	}
	digest := sha256.Sum256(e.raw)
	if !ecdsa.NewSignature(&r, &s).Verify(digest[:], key) {
		return errors.New("signature verification failed")
	}
	return nil
}

// VerifyLoginProofEnvelope 严格验证登录证明并返回钱包公钥与挑战。
func VerifyLoginProofEnvelope(envelope, signature []byte, expectedOrigin, expectedNetwork string) (string, string, *ConnectEnvelope, error) {
	parsed, err := ParseConnectEnvelope(envelope)
	if err != nil {
		return "", "", nil, err
	}
	if parsed.Purpose != "login-proof" || parsed.Origin != expectedOrigin || parsed.Network != expectedNetwork {
		return "", "", nil, errors.New("login-proof binding mismatch")
	}
	if err := parsed.VerifySignature(signature); err != nil {
		return "", "", nil, err
	}
	challenge, _ := parsed.ChallengeHex()
	return parsed.WalletPublicKeyHex, challenge, parsed, nil
}

// IdentityText 返回 identity 用途的声明文本字段。
func (e *ConnectEnvelope) IdentityText() (string, bool) {
	if e.Purpose != "identity" || len(e.Fields) != 2 {
		return "", false
	}
	s, ok := e.Fields[0].(string)
	return s, ok
}

// VerifyIdentityEnvelope 严格验证身份信封并返回钱包公钥。
func VerifyIdentityEnvelope(envelope, signature []byte, expectedOrigin, expectedNetwork string) (string, *ConnectEnvelope, error) {
	parsed, err := ParseConnectEnvelope(envelope)
	if err != nil {
		return "", nil, err
	}
	if parsed.Purpose != "identity" || parsed.Origin != expectedOrigin || parsed.Network != expectedNetwork {
		return "", nil, errors.New("identity envelope binding mismatch")
	}
	if err := parsed.VerifySignature(signature); err != nil {
		return "", nil, err
	}
	return parsed.WalletPublicKeyHex, parsed, nil
}

// VerifyIntentEnvelope 严格验证意图信封并返回钱包公钥。
// 内容类型/摘要与目标业务的绑定仍由调用方按自身规则复核。
func VerifyIntentEnvelope(envelope, signature []byte, expectedOrigin, expectedNetwork string) (string, *ConnectEnvelope, error) {
	parsed, err := ParseConnectEnvelope(envelope)
	if err != nil {
		return "", nil, err
	}
	if parsed.Purpose != "intent" || parsed.Origin != expectedOrigin || parsed.Network != expectedNetwork {
		return "", nil, errors.New("intent envelope binding mismatch")
	}
	if err := parsed.VerifySignature(signature); err != nil {
		return "", nil, err
	}
	return parsed.WalletPublicKeyHex, parsed, nil
}

/* ============== 信封构造（钱包侧，与 TS signingEnvelope 同一编码） ============== */

// canonicalEnc 为确定性 CBOR（RFC 8949 §4.2.1）：最短编码 + 按字节字典序。
func canonicalEnc(v any) ([]byte, error) {
	opts := cbor.CanonicalEncOptions()
	em, err := opts.EncMode()
	if err != nil {
		return nil, err
	}
	return em.Marshal(v)
}

// SignCompact 对 sha256(envelope) 用钱包私钥做 compact 签名（r||s 各 32 字节）。
func SignCompact(privKey, envelope []byte) ([]byte, error) {
	if len(privKey) != 32 {
		return nil, fmt.Errorf("私钥非法")
	}
	h := sha256.Sum256(envelope)
	priv := secp256k1.PrivKeyFromBytes(privKey)
	sig := ecdsa.Sign(priv, h[:])
	r := sig.R()
	s := sig.S()
	rb := r.Bytes()
	sb := s.Bytes()
	out := make([]byte, 64)
	copy(out[:32], rb[:])
	copy(out[32:], sb[:])
	return out, nil
}

func randomNonceHex() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func buildEnvelope(purpose, appPublicKeyHex, origin, walletPublicKeyHex, network, requestID string, iat, exp int64, fields ...any) ([]byte, error) {
	if appPublicKeyHex == "" || origin == "" || walletPublicKeyHex == "" || requestID == "" {
		return nil, fmt.Errorf("信封绑定字段缺失")
	}
	if network != "main" && network != "test" {
		return nil, fmt.Errorf("信封网络非法")
	}
	if exp <= iat {
		return nil, fmt.Errorf("信封有效期非法")
	}
	nonce, err := randomNonceHex()
	if err != nil {
		return nil, err
	}
	input := []any{ConnectEnvelopeDomain, purpose, strings.ToLower(appPublicKeyHex), origin, strings.ToLower(walletPublicKeyHex), network, requestID, nonce, iat, exp}
	input = append(input, fields...)
	encoded, err := canonicalEnc(input)
	if err != nil {
		return nil, err
	}
	if _, err := ParseConnectEnvelope(encoded); err != nil {
		return nil, err
	}
	return encoded, nil
}

func signEnvelope(privKey, envelope []byte) ([]byte, error) {
	return SignCompact(privKey, envelope)
}

// BuildIdentitySigned 构造并签名固定身份信封（不披露自定义 claim，投影为空）。
func BuildIdentitySigned(privKey []byte, requestID, appPublicKeyHex, origin, walletPublicKeyHex, network string, iat, exp int64) (envelope, sig []byte, resolved map[string]any, err error) {
	envelope, err = buildEnvelope("identity", appPublicKeyHex, origin, walletPublicKeyHex, network, requestID, iat, exp, "Keymaster identity", []any{})
	if err != nil {
		return nil, nil, nil, err
	}
	sig, err = signEnvelope(privKey, envelope)
	if err != nil {
		return nil, nil, nil, err
	}
	return envelope, sig, map[string]any{}, nil
}

// BuildIntentSigned 构造并签名意图信封；摘要绑定原始内容字节，文本为钱包生成的业务解释。
func BuildIntentSigned(privKey []byte, requestID, appPublicKeyHex, origin, walletPublicKeyHex, network string, iat, exp int64, contentType string, content []byte, explanation string) (envelope, sig []byte, err error) {
	sum := sha256.Sum256(content)
	envelope, err = buildEnvelope("intent", appPublicKeyHex, origin, walletPublicKeyHex, network, requestID, iat, exp, contentType, sum[:], explanation)
	if err != nil {
		return nil, nil, err
	}
	sig, err = signEnvelope(privKey, envelope)
	if err != nil {
		return nil, nil, err
	}
	return envelope, sig, nil
}

// BuildLoginProofSigned 构造并签名登录证明信封（绑定原挑战）。
func BuildLoginProofSigned(privKey []byte, requestID, appPublicKeyHex, origin, walletPublicKeyHex, network string, iat, exp int64, challengeHex string) (envelope, sig []byte, err error) {
	envelope, err = buildEnvelope("login-proof", appPublicKeyHex, origin, walletPublicKeyHex, network, requestID, iat, exp, strings.ToLower(challengeHex))
	if err != nil {
		return nil, nil, err
	}
	sig, err = signEnvelope(privKey, envelope)
	if err != nil {
		return nil, nil, err
	}
	return envelope, sig, nil
}

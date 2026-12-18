package connectenvelope

import (
	"encoding/hex"
	"strings"
	"testing"

	"github.com/fxamacker/cbor/v2"
)

func TestBuildLoginProofRequestID(t *testing.T) {
	priv := make([]byte, 32)
	priv[31] = 1
	pub := "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
	challenge := strings.Repeat("ab", 32)
	env, sig, err := BuildLoginProofSigned(priv, "transport-req-123", pub, "https://app.example", pub, "main", 1700000000, 1700000300, challenge)
	if err != nil {
		t.Fatal(err)
	}
	var items []any
	if err := cbor.Unmarshal(env, &items); err != nil {
		t.Fatal(err)
	}
	if len(items) != 11 || items[0] != "keymaster.connect.envelope.v1" || items[1] != "login-proof" {
		t.Fatalf("unexpected envelope shape: %v", items[:2])
	}
	if items[6] != "transport-req-123" {
		t.Fatalf("requestId = %v, want transport-req-123", items[6])
	}
	if items[10] != challenge {
		t.Fatalf("challenge mismatch: %v", items[10])
	}
	if len(sig) != 64 {
		t.Fatalf("signature length = %d", len(sig))
	}
	if _, err := hex.DecodeString(challenge); err != nil {
		t.Fatal(err)
	}
	// 构建产物必须能被同包严格解析并验签通过。
	wallet, _, parsed, err := VerifyLoginProofEnvelope(env, sig, "https://app.example", "main")
	if err != nil {
		t.Fatal(err)
	}
	if wallet != pub || parsed.RequestID != "transport-req-123" {
		t.Fatalf("verified wallet/request mismatch: %q %q", wallet, parsed.RequestID)
	}
	if got, ok := parsed.ChallengeHex(); !ok || got != challenge {
		t.Fatalf("challenge roundtrip mismatch: %q %v", got, ok)
	}
	// 篡改签名必须被拒绝。
	bad := append([]byte(nil), sig...)
	bad[0] ^= 1
	if _, _, _, err := VerifyLoginProofEnvelope(env, bad, "https://app.example", "main"); err == nil {
		t.Fatal("tampered signature accepted")
	}
}

func TestBuildAndVerifyIdentityAndIntent(t *testing.T) {
	priv := make([]byte, 32)
	priv[31] = 1
	pub := "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
	iat, exp := int64(1700000000), int64(1700000300)

	env, sig, _, err := BuildIdentitySigned(priv, "req-id", pub, "https://app.example", pub, "test", iat, exp)
	if err != nil {
		t.Fatal(err)
	}
	wallet, parsed, err := VerifyIdentityEnvelope(env, sig, "https://app.example", "test")
	if err != nil {
		t.Fatal(err)
	}
	if wallet != pub {
		t.Fatalf("identity wallet mismatch: %q", wallet)
	}
	if text, ok := parsed.IdentityText(); !ok || text != "Keymaster identity" {
		t.Fatalf("identity text mismatch: %q %v", text, ok)
	}
	if _, _, err := VerifyIdentityEnvelope(env, sig, "https://evil.example", "test"); err == nil {
		t.Fatal("identity envelope accepted for wrong origin")
	}

	content := []byte(`{"service":"example"}`)
	env2, sig2, err := BuildIntentSigned(priv, "req-intent", pub, "https://app.example", pub, "main", iat, exp, "application/vnd.keymaster.domain-intent+json", content, "explain")
	if err != nil {
		t.Fatal(err)
	}
	wallet2, parsed2, err := VerifyIntentEnvelope(env2, sig2, "https://app.example", "main")
	if err != nil {
		t.Fatal(err)
	}
	if wallet2 != pub {
		t.Fatalf("intent wallet mismatch: %q", wallet2)
	}
	if ct, _ := parsed2.ContentType(); ct != "application/vnd.keymaster.domain-intent+json" {
		t.Fatalf("intent content type mismatch: %q", ct)
	}
	hash, ok := parsed2.ContentHash()
	if !ok || len(hash) != 32 {
		t.Fatalf("intent content hash missing: %v", ok)
	}
}

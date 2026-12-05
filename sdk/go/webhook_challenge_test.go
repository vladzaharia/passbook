package passbook

import (
	"errors"
	"net/http"
	"testing"
	"time"
)

const challengeBody = `{"type":"webhook.verify","challenge":"chal123"}`

func challengeHeader() http.Header {
	h := http.Header{}
	h.Set("X-Passbook-Timestamp", "1780000000")
	h.Set("X-Passbook-Signature", "v1=96b93bbcf95ad84e780aee53af4d043267b9de49378e32432f9c07e95c57667b")
	return h
}

func TestVerifyChallengeAnswersASignedChallenge(t *testing.T) {
	got, err := VerifyChallenge([]byte(challengeBody), challengeHeader(), "whsec_test", WithNow(time.Unix(1780000000, 0)))
	if err != nil {
		t.Fatal(err)
	}
	if want := "v1=743bfe67157b57a6fb3c92302fa36012fda2906144972a37bf85da104e30ef0b"; got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
}

func TestVerifyChallengeRefusesABadSignatureAndAnEvent(t *testing.T) {
	var sigErr *WebhookSignatureError
	_, err := VerifyChallenge([]byte(challengeBody), challengeHeader(), "whsec_other", WithNow(time.Unix(1780000000, 0)))
	if !errors.As(err, &sigErr) || sigErr.Reason != "mismatch" {
		t.Fatalf("want mismatch, got %v", err)
	}
	_, err = VerifyChallenge([]byte(`{"type":"pass.issued"}`), challengeHeader(), "whsec_test", WithNow(time.Unix(1780000000, 0)))
	if !errors.As(err, &sigErr) {
		t.Fatalf("want a signature error, got %v", err)
	}
}

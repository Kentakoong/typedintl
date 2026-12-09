package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/Kentakoong/typedintl/examples/go-api/internal/apierrors"
)

func request(t *testing.T, method, target, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.Header.Set("X-Request-Id", "req_test")
	rec := httptest.NewRecorder()
	newServer().routes().ServeHTTP(rec, req)
	return rec
}

// assertProblem checks the status, the problem headers and the exact JSON document.
func assertProblem(t *testing.T, rec *httptest.ResponseRecorder, status int, want string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d (body %s)", rec.Code, status, rec.Body)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/problem+json" {
		t.Errorf("Content-Type = %q", got)
	}
	if got := rec.Header().Get("Typedintl-Contract"); got != "shop-api@1.0.0" {
		t.Errorf("Typedintl-Contract = %q", got)
	}
	var gotDoc, wantDoc any
	if err := json.Unmarshal(rec.Body.Bytes(), &gotDoc); err != nil {
		t.Fatalf("body is not JSON: %v", err)
	}
	if err := json.Unmarshal([]byte(want), &wantDoc); err != nil {
		t.Fatalf("want is not JSON: %v", err)
	}
	if !reflect.DeepEqual(gotDoc, wantDoc) {
		t.Errorf("body = %s\nwant  %s", rec.Body, want)
	}
}

func TestSignupTakenEmailIsAFieldProblem(t *testing.T) {
	rec := request(t, "POST", "/api/signup", `{"email":"taken@example.com","password":"long-enough"}`)
	assertProblem(t, rec, 422, `{
		"type": "https://errors.example.com/validation.failed",
		"title": "Validation failed",
		"status": 422,
		"instance": "urn:typedintl:shop-api:request:req_test",
		"code": "validation.failed",
		"errors": [{"field": "email", "code": "auth.email_taken", "params": {"email": "taken@example.com"}}],
		"requestId": "req_test",
		"retryable": false
	}`)
}

func TestSignupValidation(t *testing.T) {
	rec := request(t, "POST", "/api/signup", `{"email":"nope","password":"short"}`)
	assertProblem(t, rec, 422, `{
		"type": "https://errors.example.com/validation.failed",
		"title": "Validation failed",
		"status": 422,
		"instance": "urn:typedintl:shop-api:request:req_test",
		"code": "validation.failed",
		"errors": [
			{"field": "email", "code": "validation.format", "params": {"format": "email"}},
			{"field": "password", "code": "validation.min_length", "params": {"min": 8, "unit": "characters"}}
		],
		"requestId": "req_test",
		"retryable": false
	}`)
}

func TestSignupCreates(t *testing.T) {
	rec := request(t, "POST", "/api/signup", `{"email":"new@example.com","password":"long-enough"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
	}
}

func TestCreditsNotFound(t *testing.T) {
	rec := request(t, "GET", "/api/credits/zed", "")
	assertProblem(t, rec, 404, `{
		"type": "https://errors.example.com/credits.not_found",
		"title": "Credit account not found",
		"status": 404,
		"instance": "urn:typedintl:shop-api:request:req_test",
		"code": "credits.not_found",
		"params": {"id": "zed"},
		"requestId": "req_test",
		"retryable": false
	}`)
}

func TestInsufficientCreditsKeepsIntegerParams(t *testing.T) {
	rec := request(t, "POST", "/api/credits/ada/spend?amount=5", "")
	assertProblem(t, rec, 402, `{
		"type": "https://errors.example.com/credits.insufficient",
		"title": "Not enough credits",
		"status": 402,
		"instance": "urn:typedintl:shop-api:request:req_test",
		"code": "credits.insufficient",
		"params": {"required": 5, "balance": 3},
		"requestId": "req_test",
		"retryable": false
	}`)
}

func TestSpendAndBalance(t *testing.T) {
	rec := request(t, "POST", "/api/credits/ada/spend?amount=2", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"balance":1`) {
		t.Fatalf("spend: %d %s", rec.Code, rec.Body)
	}
}

func TestUnknownRouteIsRequestNotFound(t *testing.T) {
	rec := request(t, "GET", "/nope", "")
	assertProblem(t, rec, 404, `{
		"type": "https://errors.example.com/request.not_found",
		"title": "Not found",
		"status": 404,
		"instance": "urn:typedintl:shop-api:request:req_test",
		"code": "request.not_found",
		"requestId": "req_test",
		"retryable": false
	}`)
}

func TestWrappedProblemsAreFound(t *testing.T) {
	err := fmt.Errorf("loading account: %w", apierrors.NewCreditsNotFound(apierrors.CreditsNotFoundParams{ID: "x"}))
	status, _, body := apierrors.RenderProblem(err, "", apierrors.WriteOptions{})
	if status != 404 || !strings.Contains(string(body), `"code":"credits.not_found"`) {
		t.Fatalf("%d %s", status, body)
	}
}

func TestUnknownErrorsNeverLeak(t *testing.T) {
	var logged error
	opts := apierrors.WriteOptions{OnInternal: func(err error, _ string) { logged = err }}
	status, _, body := apierrors.RenderProblem(errors.New("db password=hunter2"), "req_1", opts)
	if status != 500 || strings.Contains(string(body), "hunter2") {
		t.Fatalf("%d %s", status, body)
	}
	if !strings.Contains(string(body), `"code":"internal.unexpected"`) || logged == nil {
		t.Fatalf("body %s, logged %v", body, logged)
	}
}

type repeatByte byte

func (r repeatByte) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = byte(r)
	}
	return len(p), nil
}

func TestOversizedBodyIsBodyTooLarge(t *testing.T) {
	// A 64 MiB body is cut off after maxBodyBytes: 413 request.body_too_large, not a full read.
	body := io.MultiReader(strings.NewReader(`{"email":"`), io.LimitReader(repeatByte('a'), 64<<20), strings.NewReader(`"}`))
	req := httptest.NewRequest("POST", "/api/signup", body)
	req.Header.Set("X-Request-Id", "req_test")
	rec := httptest.NewRecorder()
	newServer().routes().ServeHTTP(rec, req)
	assertProblem(t, rec, 413, `{
		"type": "https://errors.example.com/request.body_too_large",
		"title": "Request body too large",
		"status": 413,
		"instance": "urn:typedintl:shop-api:request:req_test",
		"code": "request.body_too_large",
		"params": {"limit": 1048576},
		"requestId": "req_test",
		"retryable": false
	}`)
}

func TestRequestIDFormat(t *testing.T) {
	for _, id := range []string{"", "has space", "x y", strings.Repeat("a", 129), "<script>"} {
		req := httptest.NewRequest("GET", "/nope", nil)
		req.Header.Set("X-Request-Id", id)
		got := problemOptions.RequestID(req)
		if !requestIDPattern.MatchString(got) || got == id || !strings.HasPrefix(got, "req_") {
			t.Errorf("RequestID(%q) = %q, want a generated id", id, got)
		}
	}
	for _, id := range []string{"req_test", "a.b-c_D9", strings.Repeat("a", 128)} {
		req := httptest.NewRequest("GET", "/nope", nil)
		req.Header.Set("X-Request-Id", id)
		if got := problemOptions.RequestID(req); got != id {
			t.Errorf("RequestID(%q) = %q, want it kept", id, got)
		}
	}
}

func TestSignupRejectsDisplayNameEmails(t *testing.T) {
	for _, email := range []string{`Ada <ada@example.com>`, `<ada@example.com>`, ` ada@example.com`, `"a" <ada@example.com>`} {
		body, _ := json.Marshal(map[string]string{"email": email, "password": "long-enough"})
		rec := request(t, "POST", "/api/signup", string(body))
		if rec.Code != 422 || !strings.Contains(rec.Body.String(), `"code":"validation.format"`) {
			t.Errorf("%q: %d %s", email, rec.Code, rec.Body)
		}
	}
}

func TestServerHasTimeouts(t *testing.T) {
	srv := newHTTPServer(":0", newServer().routes())
	if srv.ReadHeaderTimeout == 0 || srv.ReadTimeout == 0 || srv.WriteTimeout == 0 || srv.IdleTimeout == 0 {
		t.Fatalf("missing timeouts: %+v", srv)
	}
}

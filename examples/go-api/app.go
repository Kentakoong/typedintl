package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"sync"

	"github.com/Kentakoong/typedintl/examples/go-api/internal/apierrors"
)

// handlerFunc is an http.HandlerFunc that returns an error; handle renders it as a problem.
type handlerFunc func(w http.ResponseWriter, r *http.Request) error

// maxBodyBytes caps request bodies; a larger body is answered with 413 request.body_too_large.
const maxBodyBytes = 1 << 20

// requestIDPattern is what an X-Request-Id must look like to be echoed back (in requestId and
// instance); anything else is replaced by a generated id.
var requestIDPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)

// requestID returns the client's X-Request-Id when it matches requestIDPattern, else a new id.
func requestID(r *http.Request) string {
	if id := r.Header.Get("X-Request-Id"); requestIDPattern.MatchString(id) {
		return id
	}
	var b [6]byte
	_, _ = rand.Read(b[:])
	return "req_" + hex.EncodeToString(b[:])
}

// problemOptions configures every problem response: the request id comes from a well-formed
// X-Request-Id (or is generated) and 5xx causes are logged, never sent.
var problemOptions = apierrors.WriteOptions{
	RequestID: requestID,
	OnInternal: func(err error, requestID string) {
		log.Printf("internal error (request %s): %v", requestID, err)
	},
}

func handle(fn handlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := fn(w, r); err != nil {
			apierrors.WriteProblem(w, r, err, problemOptions)
		}
	})
}

// server holds the example's in-memory state: registered emails and credit balances.
type server struct {
	mu         sync.Mutex
	registered map[string]bool
	credits    map[string]int64
}

func newServer() *server {
	return &server{
		registered: map[string]bool{"taken@example.com": true},
		credits:    map[string]int64{"ada": 3},
	}
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("POST /api/signup", handle(s.signup))
	mux.Handle("GET /api/credits/{id}", handle(s.balance))
	mux.Handle("POST /api/credits/{id}/spend", handle(s.spend))
	mux.Handle("/", handle(func(http.ResponseWriter, *http.Request) error {
		return apierrors.NewRequestNotFound()
	}))
	return mux
}

func writeJSON(w http.ResponseWriter, status int, body any) error {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	return json.NewEncoder(w).Encode(body)
}

type signupBody struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// validEmail accepts a bare address only: mail.ParseAddress also accepts display-name forms
// ("Ada <ada@example.com>"), which are not an email field's value.
func validEmail(email string) bool {
	addr, err := mail.ParseAddress(email)
	return err == nil && addr.Name == "" && addr.Address == email
}

func (s *server) signup(w http.ResponseWriter, r *http.Request) error {
	var body signupBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes)).Decode(&body); err != nil {
		if tooLarge := (*http.MaxBytesError)(nil); errors.As(err, &tooLarge) {
			limit := apierrors.Bytes(tooLarge.Limit)
			return apierrors.NewRequestBodyTooLarge(apierrors.RequestBodyTooLargeParams{Limit: &limit})
		}
		return apierrors.NewRequestMalformed().WithCause(err)
	}
	var fields []apierrors.FieldError
	if !validEmail(body.Email) {
		fields = append(fields, apierrors.FieldValidationFormat("email", apierrors.ValidationFormatParams{Format: "email"}))
	}
	if len([]rune(body.Password)) < 8 {
		unit := apierrors.LengthUnitCharacters
		fields = append(fields, apierrors.FieldValidationMinLength("password", apierrors.ValidationMinLengthParams{Min: 8, Unit: &unit}))
	}
	if len(fields) > 0 {
		return apierrors.NewValidationFailed().WithFields(fields...)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.registered[body.Email] {
		return apierrors.NewValidationFailed().WithFields(
			apierrors.FieldAuthEmailTaken("email", apierrors.AuthEmailTakenParams{Email: body.Email}),
		)
	}
	s.registered[body.Email] = true
	return writeJSON(w, http.StatusCreated, map[string]bool{"ok": true})
}

func (s *server) balance(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	s.mu.Lock()
	balance, ok := s.credits[id]
	s.mu.Unlock()
	if !ok {
		return apierrors.NewCreditsNotFound(apierrors.CreditsNotFoundParams{ID: id})
	}
	return writeJSON(w, http.StatusOK, map[string]any{"id": id, "balance": balance})
}

func (s *server) spend(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	s.mu.Lock()
	defer s.mu.Unlock()
	balance, ok := s.credits[id]
	if !ok {
		return apierrors.NewCreditsNotFound(apierrors.CreditsNotFoundParams{ID: id})
	}
	required := int64(1)
	if raw := r.URL.Query().Get("amount"); raw != "" {
		amount, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			return apierrors.NewValidationFailed().WithFields(
				apierrors.FieldValidationType("amount", apierrors.ValidationTypeParams{Expected: "integer"}),
			)
		}
		if amount < 1 {
			return apierrors.NewValidationFailed().WithFields(
				apierrors.FieldValidationMin("amount", apierrors.ValidationMinParams{Min: 1}),
			)
		}
		required = amount
	}
	if required > balance {
		return apierrors.NewCreditsInsufficient(apierrors.CreditsInsufficientParams{Required: required, Balance: balance})
	}
	s.credits[id] = balance - required
	return writeJSON(w, http.StatusOK, map[string]any{"id": id, "balance": balance - required})
}

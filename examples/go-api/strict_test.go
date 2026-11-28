//go:build !release

package main

import (
	"strings"
	"testing"

	"github.com/Kentakoong/typedintl/examples/go-api/internal/apierrors"
)

func TestIntegersBeyond2Pow53AreRejected(t *testing.T) {
	err := apierrors.NewCreditsInsufficient(apierrors.CreditsInsufficientParams{Required: 1 << 53, Balance: 0})
	status, _, body := apierrors.RenderProblem(err, "req_1", apierrors.WriteOptions{})
	if status != 500 || !strings.Contains(string(body), `"code":"internal.unexpected"`) {
		t.Fatalf("%d %s", status, body)
	}
}

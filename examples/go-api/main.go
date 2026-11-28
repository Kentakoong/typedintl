// Command go-api serves the shop API's error contract from Go: the same endpoints and problem
// documents as examples/node-hono, built with code generated from examples/api-contract.
package main

import (
	"log"
	"net/http"
	"os"
	"time"
)

// newHTTPServer returns a server with timeouts, so slow clients cannot hold connections open.
func newHTTPServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
}

func main() {
	addr := ":8080"
	if port := os.Getenv("PORT"); port != "" {
		addr = ":" + port
	}
	log.Printf("listening on %s", addr)
	log.Fatal(newHTTPServer(addr, newServer().routes()).ListenAndServe())
}

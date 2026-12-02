package graphqlclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"

	"github.com/mashiro/otelop/internal/daemon"
	"github.com/mashiro/otelop/internal/netutil"
)

// Endpoint returns the GraphQL URL served under an otelop base URL. A base URL
// that already ends in /graphql is accepted as is.
func Endpoint(baseURL string) (string, error) {
	parsed, err := url.Parse(baseURL)
	if err != nil {
		// The raw text may carry a password, so it is not echoed.
		return "", errors.New("invalid URL: want the form http://host:port")
	}
	if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("invalid URL %q: want the form http://host:port", parsed.Redacted())
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("invalid URL %q: a query string or fragment is not supported", parsed.Redacted())
	}
	path := strings.TrimSuffix(strings.TrimRight(parsed.Path, "/"), "/graphql")
	parsed.Path = strings.TrimRight(path, "/") + "/graphql"
	parsed.RawPath = ""
	return parsed.String(), nil
}

// ResolveEndpoint returns the GraphQL URL for baseURL, or for the background
// instance on this machine when baseURL is empty. local reports that instance
// the way daemon.Running does.
func ResolveEndpoint(baseURL string, local func() (*daemon.Metadata, bool, error)) (string, error) {
	if baseURL != "" {
		return Endpoint(baseURL)
	}
	meta, running, err := local()
	if err != nil {
		return "", err
	}
	if meta == nil || !running {
		return "", errors.New("no background otelop instance found on this machine; pass --url http://host:port for a foreground, container, or hosted instance")
	}
	return LocalEndpoint(meta.HTTPAddr)
}

// LocalEndpoint returns the GraphQL URL of an instance on this machine that
// listens on listenAddr.
func LocalEndpoint(listenAddr string) (string, error) {
	host, err := netutil.Loopback(listenAddr)
	if err != nil {
		return "", err
	}
	return Endpoint("http://" + host)
}

// Redirects are reported instead of followed: most would resend the POST as a
// bodiless GET, and the caller should address the final URL directly.
var noRedirectClient = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// Post sends one GraphQL request and returns the raw response body. A response
// that carries GraphQL errors is still returned; check it with ResponseError.
func Post(ctx context.Context, endpoint, query string, variables map[string]any) ([]byte, error) {
	payload := map[string]any{"query": query}
	if variables != nil {
		payload["variables"] = variables
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := noRedirectClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if location := resp.Header.Get("Location"); resp.StatusCode >= 300 && resp.StatusCode < 400 && location != "" {
		if target, err := resp.Location(); err == nil {
			location = target.Redacted()
		}
		return nil, fmt.Errorf("%s redirects to %s; pass the final URL", req.URL.Redacted(), location)
	}
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: %s", resp.Status, strings.TrimSpace(string(raw)))
	}
	if mediaType, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type")); mediaType != "application/json" {
		return nil, fmt.Errorf("%s is not a GraphQL endpoint: the response is %q, not JSON", req.URL.Redacted(), mediaType)
	}
	return raw, nil
}

// Query sends one GraphQL request and decodes the response's data into data.
// GraphQL errors in the response are returned as an error.
func Query(ctx context.Context, endpoint, query string, variables map[string]any, data any) error {
	response, err := Post(ctx, endpoint, query, variables)
	if err != nil {
		return err
	}
	if err := ResponseError(response); err != nil {
		return err
	}
	envelope := struct {
		Data any `json:"data"`
	}{Data: data}
	if err := json.Unmarshal(response, &envelope); err != nil {
		return fmt.Errorf("decode graphql response: %w", err)
	}
	return nil
}

// ResponseError reports the GraphQL errors a response body carries, if any.
func ResponseError(response []byte) error {
	var envelope struct {
		Errors []struct {
			Message string `json:"message"`
		} `json:"errors"`
	}
	if err := json.Unmarshal(response, &envelope); err != nil {
		return fmt.Errorf("decode graphql response: %w", err)
	}
	if len(envelope.Errors) == 0 {
		return nil
	}
	messages := make([]string, len(envelope.Errors))
	for i, e := range envelope.Errors {
		messages[i] = e.Message
	}
	return fmt.Errorf("graphql: %s", strings.Join(messages, "; "))
}

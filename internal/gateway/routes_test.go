package gateway

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/obs"
	"github.com/kerolt/ask-shot/web"
)

type routeNative struct {
	capture contracts.CapturedImage
}

func (n routeNative) Permission() string { return "granted" }

func (n routeNative) Displays() []contracts.DisplayInfo {
	return []contracts.DisplayInfo{{ID: "1", Name: "屏幕 1", Width: 100, Height: 80, Primary: true}}
}

func (n routeNative) Capture(context.Context, string) (contracts.CapturedImage, error) {
	return n.capture, nil
}

type routeChat struct {
	mu             sync.Mutex
	ready          bool
	defaultModel   string
	current        string
	stopped        string
	lastProviderID string
	lastLog        []string
	blockStream    bool
	streamStarted  chan struct{}
}

func (c *routeChat) Ready() bool { return c.ready }

func (c *routeChat) Error() string { return "" }

func (c *routeChat) Models() []contracts.ModelSummary {
	return []contracts.ModelSummary{{ID: "provider.model", Name: "模型", ProviderName: "服务", Configured: true}}
}

func (c *routeChat) PromptList() []contracts.PromptInfo {
	return []contracts.PromptInfo{{ID: "prompt", Name: "提示词", Description: "说明", Custom: false}}
}

func (c *routeChat) List() []contracts.ConversationSummary {
	return []contracts.ConversationSummary{{ID: "conversation", Title: "测试对话"}}
}

func (c *routeChat) Create(title string) contracts.ConversationSummary {
	return contracts.ConversationSummary{ID: "created", Title: title}
}

func (c *routeChat) Remove(id string) error {
	if id == "" {
		return errors.New("对话不存在")
	}
	return nil
}

func (c *routeChat) Rename(id, title string) error {
	if id == "" || title == "" {
		return errors.New("标题不能为空")
	}
	return nil
}

func (c *routeChat) History(string) []contracts.ChatMessage {
	return []contracts.ChatMessage{{ID: "message", Role: "assistant", Content: "历史"}}
}

func (c *routeChat) DefaultModel() string { return c.defaultModel }

func (c *routeChat) SetDefaultModel(model string) error {
	c.defaultModel = model
	return nil
}

func (c *routeChat) SetCurrentConversation(id string) error {
	c.current = id
	return nil
}

func (c *routeChat) StopStream(id string) {
	c.mu.Lock()
	c.stopped = id
	c.mu.Unlock()
}

func (c *routeChat) Stream(ctx context.Context, request contracts.ChatRequest, emit EventEmitter) error {
	conversationID := request.ConversationID
	if conversationID == "" {
		conversationID = "created"
	}
	if err := emit(contracts.ChatStreamEvent{Type: "start", ConversationID: conversationID, UserMessageID: "user"}); err != nil {
		return err
	}
	if err := emit(contracts.ChatStreamEvent{Type: "delta", Text: "回答"}); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}
	if c.blockStream {
		close(c.streamStarted)
		<-ctx.Done()
		return ctx.Err()
	}
	return emit(contracts.ChatStreamEvent{Type: "done", AssistantID: "assistant"})
}

func (c *routeChat) ProvidersInfo() contracts.ProvidersInfo {
	return contracts.ProvidersInfo{VerifiedAt: "test", Providers: []contracts.ProviderInfo{{ID: "provider"}}}
}

func (c *routeChat) SaveProvider(id string, changes map[string]any) error {
	c.lastProviderID = id
	c.lastLog = []string{changes["name"].(string)}
	return nil
}

func newRouteServer(t *testing.T, chat Chat) *Server {
	t.Helper()
	directory := t.TempDir()
	logger, err := obs.Init(directory)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = logger.Close() })
	server, err := NewWithDependencies(
		config.Config{DataDir: directory},
		web.Assets,
		logger,
		routeNative{capture: contracts.CapturedImage{Image: "data:image/jpeg;base64,test", Width: 1, Height: 1, DisplayID: "1"}},
		chat,
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = server.Close(context.Background()) })
	return server
}

func pairRouteClient(t *testing.T, server *Server) string {
	t.Helper()
	baseURL := "http://127.0.0.1:" + portString(server)
	response, err := http.Post(
		baseURL+"/snap/api/pair",
		"application/json",
		strings.NewReader(`{"credential":"`+server.pairing.Info().Token+`","name":"测试手机"}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		// The first request intentionally omits the mobile marker and confirms
		// that pairing is restricted to the phone client.
		t.Fatalf("unmarked pairing status = %d", response.StatusCode)
	}
	request, err := http.NewRequest(http.MethodPost, baseURL+"/snap/api/pair", strings.NewReader(`{"credential":"`+server.pairing.Info().Token+`","name":"测试手机"}`))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Snap-Client", "mobile")
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("pairing status = %d", response.StatusCode)
	}
	return response.Cookies()[0].Name + "=" + response.Cookies()[0].Value
}

func portString(server *Server) string {
	return strconv.Itoa(server.Port())
}

func TestGatewayRoutesAndPolicies(t *testing.T) {
	chat := &routeChat{ready: true, defaultModel: "provider.model"}
	server := newRouteServer(t, chat)
	baseURL := "http://127.0.0.1:" + portString(server)

	for _, path := range []string{"/snap/pair", "/snap/vendor/cropper.js", "/snap/vendor/cropper.css", "/snap/assets/pair.js"} {
		response, err := http.Get(baseURL + path)
		if err != nil {
			t.Fatal(err)
		}
		if response.StatusCode != http.StatusOK {
			t.Fatalf("GET %s status = %d", path, response.StatusCode)
		}
		response.Body.Close()
	}
	pageRequest, err := http.NewRequest(http.MethodGet, baseURL+"/", nil)
	if err != nil {
		t.Fatal(err)
	}
	noRedirect := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := noRedirect.Do(pageRequest)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusFound || response.Header.Get("Location") != "/snap/pair" {
		t.Fatalf("unpaired page = %d %q", response.StatusCode, response.Header.Get("Location"))
	}
	response.Body.Close()
	response, err = http.Get(baseURL + "/api/models")
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unpaired API status = %d", response.StatusCode)
	}
	response.Body.Close()

	cookie := pairRouteClient(t, server)
	headers := map[string]string{"Cookie": cookie, "X-Snap-Client": "mobile", "Content-Type": "application/json"}
	request := func(method, path, body string) *http.Response {
		t.Helper()
		request, err := http.NewRequest(method, baseURL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		for key, value := range headers {
			request.Header.Set(key, value)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		return response
	}

	response = request(http.MethodGet, "/snap/api/status", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status API = %d", response.StatusCode)
	}
	response.Body.Close()
	for _, route := range []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/snap/api/capture", `{}`},
		{http.MethodGet, "/snap/api/providers", ""},
		{http.MethodPost, "/snap/api/providers/custom", `{"name":"测试服务"}`},
		{http.MethodGet, "/api/models", ""},
		{http.MethodGet, "/api/settings", ""},
		{http.MethodPost, "/api/settings", `{"model":"provider.model"}`},
		{http.MethodGet, "/api/prompts", ""},
		{http.MethodPost, "/api/current-conversation", `{"id":"conversation"}`},
		{http.MethodGet, "/api/conversations", ""},
		{http.MethodPost, "/api/conversations", `{"title":"新标题"}`},
		{http.MethodPatch, "/api/conversations/conversation", `{"title":"重命名"}`},
		{http.MethodDelete, "/api/conversations/conversation", ""},
		{http.MethodGet, "/api/conversations/conversation/messages", ""},
		{http.MethodPost, "/api/chat/stop", `{"conversationId":"conversation"}`},
	} {
		response = request(route.method, route.path, route.body)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("%s %s status = %d", route.method, route.path, response.StatusCode)
		}
		response.Body.Close()
	}
	if chat.lastProviderID != "custom" || len(chat.lastLog) != 1 {
		t.Fatalf("provider request was not forwarded")
	}

	response = request(http.MethodPost, "/api/chat", `{"conversationId":"conversation","model":"provider.model","content":"题目"}`)
	if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("chat SSE headers = %d %q", response.StatusCode, response.Header.Get("Content-Type"))
	}
	data, _ := io.ReadAll(response.Body)
	response.Body.Close()
	text := string(data)
	if !strings.Contains(text, `"t":"start"`) || !strings.Contains(text, `"t":"delta"`) || !strings.Contains(text, `"t":"done"`) || !strings.Contains(text, `"stopped":false`) {
		t.Fatalf("SSE frames = %s", text)
	}

	server.Pause(true)
	response = request(http.MethodGet, "/snap/api/status", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("paused status = %d", response.StatusCode)
	}
	response.Body.Close()
	response = request(http.MethodGet, "/api/models", "")
	if response.StatusCode != http.StatusLocked {
		t.Fatalf("paused API = %d", response.StatusCode)
	}
	response.Body.Close()
	pausedPage, err := http.NewRequest(http.MethodGet, baseURL+"/snap/models", nil)
	if err != nil {
		t.Fatal(err)
	}
	pausedPage.Header.Set("Cookie", cookie)
	response, err = noRedirect.Do(pausedPage)
	if err != nil {
		t.Fatal(err)
	}
	pausedBody, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusLocked || !strings.Contains(string(pausedBody), "等待电脑") {
		t.Fatalf("paused page = %d %s", response.StatusCode, pausedBody)
	}
	server.Pause(false)

	for index := 0; index < clientLogPerMinute; index++ {
		response = request(http.MethodPost, "/api/client-log", `{"level":"error","event":"ui.error","message":"failure"}`)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("client log %d status = %d", index, response.StatusCode)
		}
		response.Body.Close()
	}
	response = request(http.MethodPost, "/api/client-log", `{"level":"error","event":"ui.error","message":"failure"}`)
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("client log limit = %d", response.StatusCode)
	}
	response.Body.Close()

	deviceID := server.pairing.List()[0].ID
	left, right := net.Pipe()
	server.connectionsMu.Lock()
	server.connections[left] = deviceID
	server.connectionsMu.Unlock()
	if err := server.Revoke(deviceID); err != nil {
		t.Fatal(err)
	}
	if _, err := right.Write([]byte("probe")); err == nil {
		t.Fatal("revoked connection remained open")
	}
	_ = right.Close()
}

func TestChatStreamStopsWhenClientContextCloses(t *testing.T) {
	chat := &routeChat{ready: true, blockStream: true, streamStarted: make(chan struct{})}
	server := newRouteServer(t, chat)
	cookie := pairRouteClient(t, server)
	baseURL := "http://127.0.0.1:" + portString(server)
	ctx, cancel := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/api/chat", strings.NewReader(`{"conversationId":"conversation","model":"provider.model","content":"题目"}`))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Cookie", cookie)
	request.Header.Set("X-Snap-Client", "mobile")
	request.Header.Set("Content-Type", "application/json")
	responseDone := make(chan struct{})
	go func() {
		server.http.Handler.ServeHTTP(httptest.NewRecorder(), request)
		close(responseDone)
	}()
	<-chat.streamStarted
	cancel()
	select {
	case <-responseDone:
	case <-time.After(time.Second):
		t.Fatal("client cancellation did not finish the SSE handler")
	}
	chat.mu.Lock()
	stopped := chat.stopped
	chat.mu.Unlock()
	if stopped != "conversation" {
		t.Fatalf("stopped conversation = %q", stopped)
	}
}

func TestGatewayRejectsOriginAndExplicitPortCollision(t *testing.T) {
	chat := &routeChat{ready: true}
	server := newRouteServer(t, chat)
	baseURL := "http://127.0.0.1:" + portString(server)
	response, err := http.Get(baseURL + "/snap/pair")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()

	request, err := http.NewRequest(http.MethodGet, baseURL+"/snap/pair", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", "https://elsewhere.test")
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-origin status = %d", response.StatusCode)
	}
	response.Body.Close()

	request, err = http.NewRequest(http.MethodGet, baseURL+"/snap/pair", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Host = "evil.example"
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("invalid host status = %d", response.StatusCode)
	}
	response.Body.Close()

	port := server.Port()
	cfg := config.Config{DataDir: t.TempDir(), Port: port, ExplicitPort: true}
	logger, err := obs.Init(cfg.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer logger.Close()
	collision, err := NewWithDependencies(cfg, web.Assets, logger, routeNative{}, chat)
	if err != nil {
		t.Fatal(err)
	}
	if err := collision.Start(); err == nil {
		t.Fatal("explicit occupied port unexpectedly started")
	}
}

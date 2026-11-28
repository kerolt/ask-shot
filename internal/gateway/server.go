package gateway

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/device"
	"github.com/kerolt/ask-shot/internal/obs"
)

const (
	pairBodyLimit                = 2 << 10
	captureBodyLimit             = 2 << 10
	settingsBodyLimit            = 2 << 10
	conversationLimit            = 2 << 10
	currentConversationBodyLimit = 1 << 10
	providerBodyLimit            = 64 << 10
	chatBodyLimit                = 48 << 20
	clientLogBodyLimit           = 4 << 10
	clientLogPerMinute           = 20
	maxImages                    = 12
)

type connectionContextKey struct{}

// Server owns the LAN HTTP server, pairing state, and request-level policy.
type Server struct {
	mu       sync.RWMutex
	cfg      config.Config
	pairing  *device.Pairing
	assets   fs.FS
	logger   *obs.Logger
	native   Native
	chat     Chat
	http     *http.Server
	listener net.Listener
	port     int
	paused   bool
	selected string

	connectionsMu sync.Mutex
	connections   map[net.Conn]string
	clientLogsMu  sync.Mutex
	clientLogs    map[string][]time.Time

	qrMu  sync.Mutex
	qr    string
	qrURL string
}

// New constructs a gateway with placeholder capture and chat dependencies.
func New(cfg config.Config, assets fs.FS, logger *obs.Logger) (*Server, error) {
	return NewWithDependencies(cfg, assets, logger, unavailableNative{}, unavailableChat{})
}

// NewWithDependencies constructs a gateway for production or an isolated
// test; the Native and Chat interfaces keep HTTP behavior testable on its own.
func NewWithDependencies(cfg config.Config, assets fs.FS, logger *obs.Logger, native Native, chat Chat) (*Server, error) {
	if err := config.EnsureDirectories(cfg); err != nil {
		return nil, err
	}
	pairing, err := device.NewPairing(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	if native == nil {
		native = unavailableNative{}
	}
	if chat == nil {
		chat = unavailableChat{}
	}
	server := &Server{
		cfg:         cfg,
		pairing:     pairing,
		assets:      assets,
		logger:      logger,
		native:      native,
		chat:        chat,
		connections: make(map[net.Conn]string),
		clientLogs:  make(map[string][]time.Time),
	}
	server.http = &http.Server{
		Handler: server.routes(),
		ConnContext: func(ctx context.Context, connection net.Conn) context.Context {
			return context.WithValue(ctx, connectionContextKey{}, connection)
		},
		ConnState: func(connection net.Conn, state http.ConnState) {
			if state == http.StateClosed || state == http.StateHijacked {
				server.connectionsMu.Lock()
				delete(server.connections, connection)
				server.connectionsMu.Unlock()
			}
		},
	}
	return server, nil
}

// Handler returns the fully wrapped production handler. Callers that own the
// listener (for example the test-only E2E server) can compose it with extra
// transport routes without adding anything to the production route table.
func (s *Server) Handler() http.Handler {
	return s.routes()
}

// PairingInfo returns the active QR credential for callers that need to build
// the pairing URL for their own listener.
func (s *Server) PairingInfo() contracts.PairingInfo {
	return s.pairing.Info()
}

// Start binds the persisted port first, falls back only for a persisted-port
// collision, and never hides an explicitly requested SNAP_PORT failure.
func (s *Server) Start() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.listener != nil {
		return nil
	}

	preferred := s.cfg.Port
	if preferred == 0 {
		preferred = s.savedPort()
	}

	listener, err := net.Listen("tcp4", net.JoinHostPort("0.0.0.0", strconv.Itoa(preferred)))
	fallback := false
	if err != nil && !s.cfg.ExplicitPort && preferred != 0 && isAddressInUse(err) {
		listener, err = net.Listen("tcp4", "0.0.0.0:0")
		fallback = err == nil
	}
	if err != nil {
		return fmt.Errorf("listen on gateway port: %w", err)
	}

	tcpAddress, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		_ = listener.Close()
		return errors.New("gateway listener did not expose a TCP port")
	}
	if err := s.savePort(tcpAddress.Port); err != nil {
		_ = listener.Close()
		return fmt.Errorf("save gateway port: %w", err)
	}

	s.listener = listener
	s.port = tcpAddress.Port
	if s.logger != nil {
		s.logger.Info("gw", "gw.listen", "手机网关已监听", map[string]any{
			"port":     s.port,
			"fallback": fallback,
		})
	}
	go s.serve(listener)
	return nil
}

func (s *Server) serve(listener net.Listener) {
	if err := s.http.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) && s.logger != nil {
		s.logger.Error("gw", "gw.serve_error", "手机网关已停止", map[string]any{"err": err})
	}
}

// Close stops accepting requests and waits according to the caller's context.
func (s *Server) Close(ctx context.Context) error {
	s.mu.Lock()
	server := s.http
	s.listener = nil
	s.port = 0
	s.mu.Unlock()
	if server == nil {
		return nil
	}
	s.closeAllConnections()
	if err := server.Shutdown(ctx); err != nil {
		_ = server.Close()
		return err
	}
	return nil
}

// Port returns the currently bound TCP port, or zero before Start.
func (s *Server) Port() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.port
}

// RotatePairing creates a new QR credential without revoking devices.
func (s *Server) RotatePairing() { s.pairing.Rotate() }

// Pause controls new protected requests. Existing SSE requests keep running.
func (s *Server) Pause(value bool) {
	s.mu.Lock()
	s.paused = value
	s.mu.Unlock()
	if s.logger != nil {
		s.logger.Info("gw", "gw.paused", "手机访问状态已更新", map[string]any{"paused": value})
	}
}

// State returns the desktop-facing gateway state without exposing stored tokens.
func (s *Server) State() contracts.StateResult {
	s.mu.RLock()
	paused, selected, port := s.paused, s.selected, s.port
	s.mu.RUnlock()

	networks := networkAddresses()
	if selected == "" || !containsAddress(networks, selected) {
		if len(networks) > 0 {
			selected = networks[0].Address
		} else {
			selected = "127.0.0.1"
		}
		s.mu.Lock()
		s.selected = selected
		s.mu.Unlock()
	}

	pairing := s.pairing.Info()
	baseURL := "http://" + selected + ":" + strconv.Itoa(port)
	pairingURL := baseURL + "/snap/pair#token=" + pairing.Token
	return contracts.StateResult{
		Ready:               s.chat.Ready(),
		Error:               s.chat.Error(),
		Paused:              paused,
		Networks:            networks,
		SelectedAddress:     selected,
		BaseURL:             baseURL,
		PairingURL:          pairingURL,
		Code:                pairing.Code,
		ExpiresAt:           pairing.ExpiresAt,
		QR:                  s.qrCode(pairingURL),
		Devices:             s.pairing.List(),
		Permission:          s.native.Permission(),
		Platform:            runtime.GOOS,
		Harness:             "内置聊天服务",
		AppName:             "AskShot",
		BackgroundAvailable: true,
	}
}

// qrCode returns the data URL for a pairing URL, reusing the previous image
// while the URL (address, port and token) stays unchanged.
func (s *Server) qrCode(pairingURL string) string {
	s.qrMu.Lock()
	defer s.qrMu.Unlock()
	if s.qr != "" && s.qrURL == pairingURL {
		return s.qr
	}
	encoded, err := renderQRDataURL(pairingURL, qrTargetSize, qrMargin)
	if err != nil {
		if s.logger != nil {
			s.logger.Warn("gw", "gw.qr.fail", "配对二维码生成失败", map[string]any{"err": err})
		}
		return ""
	}
	s.qr = encoded
	s.qrURL = pairingURL
	return encoded
}

// SelectNetwork selects an address shown by the local interface enumeration.
func (s *Server) SelectNetwork(address string) error {
	if !containsAddress(networkAddresses(), address) {
		return errors.New("网络地址已失效，请刷新")
	}
	s.mu.Lock()
	s.selected = address
	s.mu.Unlock()
	return nil
}

// Revoke removes a device and closes every HTTP connection authenticated by it.
func (s *Server) Revoke(id string) error {
	if err := s.pairing.Revoke(id); err != nil {
		return err
	}
	s.closeDeviceConnections(id)
	if s.logger != nil {
		s.logger.Info("gw", "gw.device.revoke", "设备已移除", map[string]any{"device_id": devicePrefix(id)})
	}
	return nil
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/snap/assets/", s.assetHandler())
	mux.HandleFunc("/snap/vendor/cropper.js", s.cropperJS)
	mux.HandleFunc("/snap/vendor/cropper.css", s.cropperCSS)
	mux.HandleFunc("/snap/pair", s.pairPage)
	mux.HandleFunc("/snap/api/pair", s.pair)
	mux.HandleFunc("/snap/api/status", s.status)
	mux.HandleFunc("/snap/api/capture", s.capture)
	mux.HandleFunc("/snap/api/providers", s.providers)
	mux.HandleFunc("/snap/api/providers/", s.provider)
	mux.HandleFunc("/api/models", s.models)
	mux.HandleFunc("/api/settings", s.settings)
	mux.HandleFunc("/api/prompts", s.prompts)
	mux.HandleFunc("/api/current-conversation", s.currentConversation)
	mux.HandleFunc("/api/conversations", s.conversations)
	mux.HandleFunc("/api/conversations/", s.conversation)
	mux.HandleFunc("/api/chat", s.chatStream)
	mux.HandleFunc("/api/chat/stop", s.chatStop)
	mux.HandleFunc("/api/client-log", s.clientLog)
	mux.HandleFunc("/", s.protectedPage)
	return s.headers(s.hostCheck(mux))
}

func (s *Server) assetHandler() http.Handler {
	assets, err := fs.Sub(s.assets, "dist")
	if err != nil {
		return http.NotFoundHandler()
	}
	return http.StripPrefix("/snap/assets/", http.FileServer(http.FS(assets)))
}

func (s *Server) cropperJS(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	s.serveAsset(response, request, "vendor/cropper.js", "application/javascript")
}

func (s *Server) cropperCSS(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	s.serveAsset(response, request, "vendor/cropper.css", "text/css")
}

func (s *Server) pairPage(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	s.serveAsset(response, request, "pair.html", "text/html; charset=utf-8")
}

func (s *Server) pair(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if request.Header.Get("X-Snap-Client") != "mobile" {
		writeJSON(response, http.StatusForbidden, map[string]string{"error": "不接受该客户端"})
		return
	}
	if s.isPaused() {
		writeJSON(response, http.StatusLocked, map[string]string{"error": "电脑已暂停手机访问"})
		return
	}

	var body struct {
		Credential string `json:"credential"`
		Name       string `json:"name"`
	}
	if err := decodeJSON(response, request, pairBodyLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	if _, ok := s.authenticate(request); ok {
		writeJSON(response, http.StatusOK, map[string]bool{"success": true})
		return
	}

	token, err := s.pairing.Pair(body.Credential, body.Name, remoteAddress(request.RemoteAddr))
	if err != nil {
		writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	http.SetCookie(response, &http.Cookie{
		Name:     device.CookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int((30 * 24 * time.Hour) / time.Second),
	})
	if s.logger != nil {
		devices := s.pairing.List()
		s.logger.Info("gw", "gw.device.pair", "设备配对成功", map[string]any{
			"device_id": devicePrefix(devices[len(devices)-1].ID),
			"total":     len(devices),
			"ip":        remoteAddress(request.RemoteAddr),
		})
	}
	writeJSON(response, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) status(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if _, ok := s.require(request, response, true); !ok {
		return
	}
	state := s.State()
	writeJSON(response, http.StatusOK, contracts.StatusInfo{
		Ready:      state.Ready,
		Paused:     state.Paused,
		Error:      state.Error,
		Permission: state.Permission,
		Displays:   s.native.Displays(),
		MaxImages:  maxImages,
	})
}

func (s *Server) capture(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if _, ok := s.require(request, response, false); !ok {
		return
	}
	if request.Header.Get("X-Snap-Client") != "mobile" {
		writeJSON(response, http.StatusForbidden, map[string]string{"error": "不接受该客户端"})
		return
	}
	var body struct {
		DisplayID string `json:"displayId"`
	}
	if err := decodeJSON(response, request, captureBodyLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	image, err := s.native.Capture(request.Context(), body.DisplayID)
	if err != nil {
		writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(response, http.StatusOK, image)
}

func (s *Server) providers(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	writeJSON(response, http.StatusOK, s.chat.ProvidersInfo())
}

func (s *Server) provider(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	if request.Header.Get("X-Snap-Client") != "mobile" {
		writeJSON(response, http.StatusForbidden, map[string]string{"error": "不接受该客户端"})
		return
	}
	id, ok := pathSuffix(request.URL.Path, "/snap/api/providers/")
	if !ok || id == "" {
		writeJSON(response, http.StatusNotFound, map[string]string{"error": "没有这个地址"})
		return
	}
	var changes map[string]any
	if err := decodeJSON(response, request, providerBodyLimit, &changes); err != nil {
		writeDecodeError(response, err)
		return
	}
	if err := s.chat.SaveProvider(id, changes); err != nil {
		writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(response, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) models(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	writeJSON(response, http.StatusOK, map[string]any{"models": s.chat.Models()})
}

func (s *Server) settings(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet && request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	if request.Method == http.MethodGet {
		writeJSON(response, http.StatusOK, map[string]string{"model": s.chat.DefaultModel()})
		return
	}
	var body struct {
		Model string `json:"model"`
	}
	if err := decodeJSON(response, request, settingsBodyLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	if err := s.chat.SetDefaultModel(body.Model); err != nil {
		writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(response, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) prompts(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	writeJSON(response, http.StatusOK, map[string]any{"prompts": s.chat.PromptList()})
}

func (s *Server) currentConversation(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	var body struct {
		ID *string `json:"id"`
	}
	if err := decodeJSON(response, request, currentConversationBodyLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	id := ""
	if body.ID != nil {
		id = truncateString(*body.ID, 64)
	}
	if err := s.chat.SetCurrentConversation(id); err != nil {
		writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(response, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) conversations(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet && request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	if request.Method == http.MethodGet {
		writeJSON(response, http.StatusOK, map[string]any{"conversations": s.chat.List()})
		return
	}
	var body struct {
		Title string `json:"title"`
	}
	if err := decodeJSON(response, request, conversationLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	writeJSON(response, http.StatusOK, s.chat.Create(titleOrDefault(body.Title)))
}

func (s *Server) conversation(response http.ResponseWriter, request *http.Request) {
	id, ok := conversationID(request.URL.Path)
	if !ok {
		writeJSON(response, http.StatusNotFound, map[string]string{"error": "没有这个地址"})
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	switch request.Method {
	case http.MethodGet:
		if !strings.HasSuffix(request.URL.Path, "/messages") {
			writeJSON(response, http.StatusNotFound, map[string]string{"error": "没有这个地址"})
			return
		}
		writeJSON(response, http.StatusOK, map[string]any{"messages": s.chat.History(id)})
	case http.MethodPatch:
		if strings.HasSuffix(request.URL.Path, "/messages") {
			writeJSON(response, http.StatusNotFound, map[string]string{"error": "没有这个地址"})
			return
		}
		var body struct {
			Title string `json:"title"`
		}
		if err := decodeJSON(response, request, conversationLimit, &body); err != nil {
			writeDecodeError(response, err)
			return
		}
		if err := s.chat.Rename(id, truncateString(body.Title, 60)); err != nil {
			writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(response, http.StatusOK, map[string]bool{"success": true})
	case http.MethodDelete:
		if strings.HasSuffix(request.URL.Path, "/messages") {
			writeJSON(response, http.StatusNotFound, map[string]string{"error": "没有这个地址"})
			return
		}
		if err := s.chat.Remove(id); err != nil {
			writeJSON(response, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(response, http.StatusOK, map[string]bool{"success": true})
	default:
		response.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (s *Server) chatStop(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	if request.Header.Get("X-Snap-Client") != "mobile" {
		writeJSON(response, http.StatusForbidden, map[string]string{"error": "不接受该客户端"})
		return
	}
	var body struct {
		ConversationID string `json:"conversationId"`
	}
	if err := decodeJSON(response, request, settingsBodyLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	s.chat.StopStream(body.ConversationID)
	writeJSON(response, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) chatStream(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !s.requireChat(request, response) {
		return
	}
	if request.Header.Get("X-Snap-Client") != "mobile" {
		writeJSON(response, http.StatusForbidden, map[string]string{"error": "不接受该客户端"})
		return
	}
	var body contracts.ChatRequest
	if err := decodeJSON(response, request, chatBodyLimit, &body); err != nil {
		writeDecodeError(response, err)
		return
	}
	stream, err := NewSSEWriter(response)
	if err != nil {
		writeJSON(response, http.StatusInternalServerError, map[string]string{"error": "流式响应不可用"})
		return
	}
	defer stream.Close()

	events := make(chan contracts.ChatStreamEvent)
	result := make(chan error, 1)
	ctx := request.Context()
	go func() {
		err := s.chat.Stream(ctx, body, func(event contracts.ChatStreamEvent) error {
			select {
			case events <- event:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
		result <- err
	}()

	conversationID := body.ConversationID
	terminal := false
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case event := <-events:
			if event.Type == "start" {
				conversationID = event.ConversationID
			}
			if event.Type == "done" || event.Type == "error" {
				terminal = true
			}
			if err := stream.Send(event); err != nil {
				if conversationID != "" {
					s.chat.StopStream(conversationID)
				}
				return
			}
		case err := <-result:
			if ctx.Err() != nil && conversationID != "" {
				s.chat.StopStream(conversationID)
			}
			if err != nil && !terminal && !stream.Failed() && ctx.Err() == nil {
				_ = stream.Send(contracts.ChatStreamEvent{Type: "error", Error: err.Error()})
			}
			return
		case <-ctx.Done():
			if conversationID != "" {
				s.chat.StopStream(conversationID)
			}
			return
		case <-ticker.C:
			if err := stream.Heartbeat(); err != nil {
				if conversationID != "" {
					s.chat.StopStream(conversationID)
				}
				return
			}
		}
	}
}

func (s *Server) clientLog(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		response.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	identity, ok := s.require(request, response, false)
	if !ok {
		return
	}
	var entry contracts.LogEntry
	if err := decodeJSON(response, request, clientLogBodyLimit, &entry); err != nil {
		writeDecodeError(response, err)
		return
	}
	if !validClientLog(entry) {
		writeJSON(response, http.StatusBadRequest, map[string]string{"error": "诊断日志格式不正确"})
		return
	}
	if !s.allowClientLog(identity.ID) {
		response.Header().Set("Retry-After", "60")
		writeJSON(response, http.StatusTooManyRequests, map[string]string{"error": "上报过于频繁，请稍后再试"})
		return
	}
	if s.logger != nil {
		fields := map[string]any{"where": obs.Redact(entry.Where), "device_id": devicePrefix(identity.ID)}
		switch entry.Level {
		case "error":
			s.logger.Error("ui", obs.Redact(entry.Event), entry.Message, fields)
		case "warn":
			s.logger.Warn("ui", obs.Redact(entry.Event), entry.Message, fields)
		default:
			s.logger.Info("ui", obs.Redact(entry.Event), entry.Message, fields)
		}
	}
	writeJSON(response, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) protectedPage(response http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		if isAPIPath(request.URL.Path) {
			writeJSON(response, http.StatusNotFound, map[string]string{"error": "没有这个地址"})
		} else {
			response.WriteHeader(http.StatusMethodNotAllowed)
		}
		return
	}
	if _, ok := s.require(request, response, false); !ok {
		return
	}
	if s.isPaused() {
		s.serveAsset(response, request, "unavailable.html", "text/html; charset=utf-8")
		return
	}
	switch request.URL.Path {
	case "/", "/chat":
		s.serveAsset(response, request, "chat.html", "text/html; charset=utf-8")
	case "/snap/models":
		s.serveAsset(response, request, "models.html", "text/html; charset=utf-8")
	default:
		http.Redirect(response, request, "/", http.StatusFound)
	}
}

func (s *Server) require(request *http.Request, response http.ResponseWriter, allowPaused bool) (contracts.DeviceInfo, bool) {
	identity, ok := s.authenticate(request)
	if !ok {
		if request.Method == http.MethodGet && !isAPIPath(request.URL.Path) {
			http.Redirect(response, request, "/snap/pair", http.StatusFound)
		} else {
			writeJSON(response, http.StatusUnauthorized, map[string]string{"error": "请重新扫描电脑 App 上的二维码"})
		}
		return contracts.DeviceInfo{}, false
	}
	if !allowPaused && s.isPaused() {
		if request.Method == http.MethodGet && !isAPIPath(request.URL.Path) {
			// Keep the documented 423 status for page requests while still
			// rendering the actionable waiting page that browsers can show.
			response.WriteHeader(http.StatusLocked)
			s.serveAsset(response, request, "unavailable.html", "text/html; charset=utf-8")
		} else {
			writeJSON(response, http.StatusLocked, map[string]string{"error": "电脑已暂停手机访问"})
		}
		return contracts.DeviceInfo{}, false
	}
	return identity, true
}

func (s *Server) requireChat(request *http.Request, response http.ResponseWriter) bool {
	if _, ok := s.require(request, response, false); !ok {
		return false
	}
	if !s.chat.Ready() {
		errorText := s.chat.Error()
		if errorText == "" {
			errorText = "聊天服务尚未就绪"
		}
		writeJSON(response, http.StatusServiceUnavailable, map[string]string{"error": errorText})
		return false
	}
	return true
}

func (s *Server) authenticate(request *http.Request) (contracts.DeviceInfo, bool) {
	identity, ok := s.pairing.Authenticate(request.Header.Get("Cookie"))
	if !ok {
		if s.logger != nil {
			s.logger.Warn("gw", "gw.auth.fail", "设备鉴权失败", map[string]any{
				"reason": "no_cookie_or_bad_token",
				"ip":     remoteAddress(request.RemoteAddr),
			})
		}
		return contracts.DeviceInfo{}, false
	}
	if connection, ok := request.Context().Value(connectionContextKey{}).(net.Conn); ok {
		s.connectionsMu.Lock()
		s.connections[connection] = identity.ID
		s.connectionsMu.Unlock()
	}
	return identity, true
}

func (s *Server) serveAsset(response http.ResponseWriter, request *http.Request, name, contentType string) {
	assets, err := fs.Sub(s.assets, "dist")
	if err != nil {
		writeJSON(response, http.StatusInternalServerError, map[string]string{"error": "手机页面资源未就绪"})
		return
	}
	data, err := fs.ReadFile(assets, name)
	if err != nil {
		writeJSON(response, http.StatusNotFound, map[string]string{"error": "页面资源不存在"})
		return
	}
	response.Header().Set("Content-Type", contentType)
	if request.Method != http.MethodHead {
		_, _ = response.Write(data)
	}
}

func (s *Server) headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Referrer-Policy", "no-referrer")
		response.Header().Set("X-Content-Type-Options", "nosniff")
		response.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(response, request)
	})
}

func (s *Server) hostCheck(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		host := request.Host
		if hostName, _, err := net.SplitHostPort(request.Host); err == nil {
			host = hostName
		}
		if !validHost(host) {
			if s.logger != nil {
				s.logger.Warn("gw", "gw.auth.fail", "Host 校验失败", map[string]any{
					"reason": "host",
					"ip":     remoteAddress(request.RemoteAddr),
				})
			}
			writeJSON(response, http.StatusForbidden, map[string]string{"error": "请使用电脑 App 显示的局域网地址"})
			return
		}
		origin := request.Header.Get("Origin")
		if origin != "" && origin != "http://"+request.Host {
			if s.logger != nil {
				s.logger.Warn("gw", "gw.auth.fail", "Origin 校验失败", map[string]any{
					"reason": "origin",
					"ip":     remoteAddress(request.RemoteAddr),
				})
			}
			writeJSON(response, http.StatusForbidden, map[string]string{"error": "不接受来自其他网站的请求"})
			return
		}
		next.ServeHTTP(response, request)
	})
}

func (s *Server) isPaused() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.paused
}

func (s *Server) closeAllConnections() {
	s.connectionsMu.Lock()
	connections := make([]net.Conn, 0, len(s.connections))
	for connection := range s.connections {
		connections = append(connections, connection)
	}
	s.connectionsMu.Unlock()
	for _, connection := range connections {
		_ = connection.Close()
	}
}

func (s *Server) closeDeviceConnections(id string) {
	s.connectionsMu.Lock()
	connections := make([]net.Conn, 0)
	for connection, owner := range s.connections {
		if owner == id {
			connections = append(connections, connection)
		}
	}
	s.connectionsMu.Unlock()
	for _, connection := range connections {
		_ = connection.Close()
	}
}

func (s *Server) allowClientLog(id string) bool {
	now := time.Now()
	s.clientLogsMu.Lock()
	defer s.clientLogsMu.Unlock()
	values := s.clientLogs[id]
	kept := values[:0]
	for _, value := range values {
		if now.Sub(value) < time.Minute {
			kept = append(kept, value)
		}
	}
	if len(kept) >= clientLogPerMinute {
		s.clientLogs[id] = kept
		return false
	}
	s.clientLogs[id] = append(kept, now)
	return true
}

func (s *Server) savedPort() int {
	data, err := os.ReadFile(filepath.Join(s.cfg.DataDir, "network.json"))
	if err != nil {
		return 0
	}
	var value struct {
		Port int `json:"port"`
	}
	if json.Unmarshal(data, &value) != nil || value.Port < 1024 || value.Port > 65535 {
		return 0
	}
	return value.Port
}

func (s *Server) savePort(port int) error {
	data, err := json.MarshalIndent(map[string]int{"port": port}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.cfg.DataDir, "network.json"), data, 0o600)
}

func networkAddresses() []contracts.NetworkAddress {
	interfaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	result := []contracts.NetworkAddress{}
	for _, networkInterface := range interfaces {
		addresses, err := networkInterface.Addrs()
		if err != nil {
			continue
		}
		for _, address := range addresses {
			ip, _, err := net.ParseCIDR(address.String())
			if err == nil && ip.To4() != nil && !ip.IsLoopback() {
				result = append(result, contracts.NetworkAddress{Name: networkInterface.Name, Address: ip.String()})
			}
		}
	}
	sort.SliceStable(result, func(left, right int) bool { return result[left].Name < result[right].Name })
	return result
}

func validHost(host string) bool {
	if host == "localhost" || host == "127.0.0.1" {
		return true
	}
	for _, item := range networkAddresses() {
		if item.Address == host {
			return true
		}
	}
	return false
}

func containsAddress(values []contracts.NetworkAddress, address string) bool {
	for _, value := range values {
		if value.Address == address {
			return true
		}
	}
	return address == "127.0.0.1"
}

func decodeJSON(response http.ResponseWriter, request *http.Request, limit int64, target any) error {
	request.Body = http.MaxBytesReader(response, request.Body, limit)
	decoder := json.NewDecoder(request.Body)
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return errors.New("multiple JSON values")
		}
		return err
	}
	return nil
}

func writeDecodeError(response http.ResponseWriter, err error) {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeJSON(response, http.StatusRequestEntityTooLarge, map[string]string{"error": "请求内容过大"})
		return
	}
	writeJSON(response, http.StatusBadRequest, map[string]string{"error": "请求格式不正确"})
}

func writeJSON(response http.ResponseWriter, status int, value any) {
	response.Header().Set("Content-Type", "application/json")
	response.WriteHeader(status)
	_ = json.NewEncoder(response).Encode(value)
}

func remoteAddress(address string) string {
	if host, _, err := net.SplitHostPort(address); err == nil {
		return host
	}
	return strings.Trim(address, "[]")
}

func isAddressInUse(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }

func isAPIPath(path string) bool {
	return strings.HasPrefix(path, "/api/") || strings.HasPrefix(path, "/snap/api/")
}

func pathSuffix(path, prefix string) (string, bool) {
	if !strings.HasPrefix(path, prefix) {
		return "", false
	}
	value, err := url.PathUnescape(strings.Trim(strings.TrimPrefix(path, prefix), "/"))
	return value, err == nil
}

func conversationID(path string) (string, bool) {
	const prefix = "/api/conversations/"
	if !strings.HasPrefix(path, prefix) {
		return "", false
	}
	rest := strings.TrimPrefix(path, prefix)
	if strings.HasSuffix(rest, "/messages") {
		rest = strings.TrimSuffix(rest, "/messages")
	}
	value, err := url.PathUnescape(strings.Trim(rest, "/"))
	return value, err == nil && value != ""
}

func truncateString(value string, limit int) string {
	value = strings.TrimSpace(value)
	if len([]rune(value)) <= limit {
		return value
	}
	return string([]rune(value)[:limit])
}

func devicePrefix(id string) string {
	if len(id) <= 8 {
		return id
	}
	return id[:8]
}

func validClientLog(entry contracts.LogEntry) bool {
	if entry.Message == "" || len([]rune(entry.Message)) > 2048 || len(entry.Event) == 0 || len(entry.Event) > 80 || len(entry.Where) > 120 {
		return false
	}
	if entry.Level != "debug" && entry.Level != "info" && entry.Level != "warn" && entry.Level != "error" {
		return false
	}
	for _, character := range entry.Event {
		if !(character == '.' || character == '_' || character == '-' || character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z' || character >= '0' && character <= '9') {
			return false
		}
	}
	return true
}

func titleOrDefault(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return "新对话"
	}
	return truncateString(value, 60)
}

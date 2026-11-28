package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/kerolt/ask-shot/internal/contracts"
)

const (
	maxChatImages = 12
	maxImageSize  = 12_000_000
)

var (
	// ErrUnavailable reports that the chat runtime is not initialized.
	ErrUnavailable = errors.New("聊天服务不可用")
)

type serviceSettings struct {
	Model string `json:"model,omitempty"`
}

type activeStream struct {
	cancel context.CancelFunc
	done   chan struct{}
}

// Options configures the HTTP transport used for upstream model requests.
// Production uses the default client; tests inject their own.
type Options struct {
	HTTPClient *http.Client
}

// Service owns the chat runtime stores and active upstream streams.
type Service struct {
	mu           sync.RWMutex
	directory    string
	settingsFile string
	store        *Store
	providers    *ProviderStore
	prompts      *PromptStore
	upstream     *UpstreamClient
	settings     serviceSettings
	ready        bool
	error        string
	current      string

	activeMu sync.Mutex
	active   map[string]*activeStream
}

// New creates a service in the explicit unavailable state for isolated callers.
func New() *Service {
	return &Service{
		error:  ErrUnavailable.Error(),
		active: make(map[string]*activeStream),
	}
}

// OpenService opens the SQLite store, provider store, prompt store, and
// settings.json under userData.
func OpenService(directory string, options ...Options) (*Service, error) {
	var option Options
	if len(options) > 0 {
		option = options[0]
	}
	store, err := OpenStore(filepath.Join(directory, "chat", "chat.db"))
	if err != nil {
		return nil, err
	}
	providers, err := NewProviderStore(filepath.Join(directory, "providers"))
	if err != nil {
		_ = store.Close()
		return nil, err
	}
	prompts, err := NewPromptStore(filepath.Join(directory, "prompts"))
	if err != nil {
		_ = store.Close()
		return nil, err
	}

	settingsFile := filepath.Join(directory, "settings.json")
	var settings serviceSettings
	if err := readOptionalJSON(settingsFile, &settings); err != nil {
		_ = store.Close()
		return nil, err
	}
	if settings.Model != "" {
		if _, ok := providers.ResolveModel(settings.Model); !ok {
			settings.Model = ""
			_ = writeSettings(settingsFile, settings)
		}
	}
	return &Service{
		directory:    directory,
		settingsFile: settingsFile,
		store:        store,
		providers:    providers,
		prompts:      prompts,
		upstream:     NewUpstreamClient(option.HTTPClient),
		settings:     settings,
		ready:        true,
		active:       make(map[string]*activeStream),
	}, nil
}

// readOptionalJSON decodes an optional JSON file; a missing file is not an
// error.
func readOptionalJSON(file string, target any) error {
	data, err := os.ReadFile(file)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(data, target); err != nil {
		return errors.New("无法读取本地配置文件：" + filepath.Base(file) + "。请修复该文件后重启。")
	}
	return nil
}

// Ready reports whether the runtime stores are open.
func (s *Service) Ready() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.ready
}

// Error returns the user-facing reason for an unavailable service.
func (s *Service) Error() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.error
}

// Models returns the model selector list.
func (s *Service) Models() []contracts.ModelSummary {
	if s.providers == nil {
		return []contracts.ModelSummary{}
	}
	return s.providers.Models()
}

// PromptList returns built-in and custom prompt summaries.
func (s *Service) PromptList() []contracts.PromptInfo {
	if s.prompts == nil {
		return []contracts.PromptInfo{}
	}
	return s.prompts.List()
}

// PromptsDetail returns built-in and custom prompts with system content.
func (s *Service) PromptsDetail() []contracts.PromptDetail {
	if s.prompts == nil {
		return []contracts.PromptDetail{}
	}
	return s.prompts.Details()
}

// SavePrompt creates or updates a custom prompt.
func (s *Service) SavePrompt(id string, changes contracts.PromptChanges) ([]contracts.PromptDetail, error) {
	if s.prompts == nil {
		return nil, ErrUnavailable
	}
	return s.prompts.Save(id, changes)
}

// DeletePrompt deletes a custom prompt.
func (s *Service) DeletePrompt(id string) ([]contracts.PromptDetail, error) {
	if s.prompts == nil {
		return nil, ErrUnavailable
	}
	return s.prompts.Remove(id)
}

// List returns persisted conversation summaries.
func (s *Service) List() []contracts.ConversationSummary {
	if s.store == nil {
		return []contracts.ConversationSummary{}
	}
	result, err := s.store.List()
	if err != nil {
		return []contracts.ConversationSummary{}
	}
	return result
}

// Create persists a conversation with the supplied title.
func (s *Service) Create(title string) contracts.ConversationSummary {
	if s.store == nil {
		return contracts.ConversationSummary{}
	}
	conversation, err := s.store.Create(title)
	if err != nil {
		return contracts.ConversationSummary{}
	}
	return conversation
}

// Remove cancels any active stream for the conversation and deletes its rows.
func (s *Service) Remove(id string) error {
	if s.store == nil {
		return ErrUnavailable
	}
	s.StopStream(id)
	if err := s.store.Delete(id); err != nil {
		return err
	}
	s.mu.Lock()
	if s.current == id {
		s.current = ""
	}
	s.mu.Unlock()
	return nil
}

// Rename updates a persisted conversation title.
func (s *Service) Rename(id, title string) error {
	if s.store == nil {
		return ErrUnavailable
	}
	if strings.TrimSpace(title) == "" {
		return errors.New("标题不能为空")
	}
	return s.store.Rename(id, truncate(title, 60))
}

// History reads all messages for a conversation.
func (s *Service) History(id string) []contracts.ChatMessage {
	if s.store == nil {
		return []contracts.ChatMessage{}
	}
	messages, err := s.store.Messages(id)
	if err != nil {
		return []contracts.ChatMessage{}
	}
	return messages
}

// DefaultModel returns the persisted default model ID.
func (s *Service) DefaultModel() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.settings.Model
}

// SetDefaultModel validates and persists the phone's most recent model ID.
func (s *Service) SetDefaultModel(modelID string) error {
	if s.providers == nil {
		return ErrUnavailable
	}
	if modelID != "" {
		if _, ok := s.providers.ResolveModel(modelID); !ok {
			return errors.New("模型不存在")
		}
	}
	s.mu.Lock()
	previous := s.settings
	s.settings.Model = modelID
	err := writeSettings(s.settingsFile, s.settings)
	if err != nil {
		s.settings = previous
	}
	s.mu.Unlock()
	return err
}

// SetCurrentConversation records the phone's active conversation after checking
// that the ID exists in the SQLite store.
func (s *Service) SetCurrentConversation(id string) error {
	if s.store == nil {
		return ErrUnavailable
	}
	if id != "" {
		exists, err := s.store.Exists(id)
		if err != nil {
			return err
		}
		if !exists {
			return errors.New("对话不存在")
		}
	}
	s.mu.Lock()
	s.current = id
	s.mu.Unlock()
	return nil
}

// CurrentConversation returns the phone's active conversation if it still
// exists in storage.
func (s *Service) CurrentConversation() string {
	s.mu.RLock()
	current := s.current
	s.mu.RUnlock()
	if current == "" || s.store == nil {
		return ""
	}
	exists, err := s.store.Exists(current)
	if err != nil || !exists {
		return ""
	}
	return current
}

// StopStream cancels an active generation for the conversation ID.
func (s *Service) StopStream(conversationID string) {
	s.activeMu.Lock()
	stream := s.active[conversationID]
	s.activeMu.Unlock()
	if stream != nil {
		stream.cancel()
	}
}

// SendCapture appends a screenshot question to the phone's active conversation
// or starts a new conversation when the phone has none open.
func (s *Service) SendCapture(ctx context.Context, promptID, image string) (conversationID string, appended bool, err error) {
	modelID := s.DefaultModel()
	if modelID == "" || s.providers == nil {
		return "", false, errors.New("尚未选择可用模型，请先在手机上发起一次对话")
	}
	if _, ok := s.providers.ResolveModel(modelID); !ok {
		return "", false, errors.New("尚未选择可用模型，请先在手机上发起一次对话")
	}
	target := s.CurrentConversation()
	failure := ""
	err = s.Stream(ctx, contracts.ChatRequest{
		ConversationID: target,
		Model:          modelID,
		Images:         []string{image},
		PromptID:       promptID,
	}, func(event contracts.ChatStreamEvent) error {
		if event.Type == "start" {
			conversationID = event.ConversationID
		}
		if event.Type == "error" {
			failure = event.Error
		}
		return nil
	})
	if err != nil {
		return "", false, err
	}
	if failure != "" {
		return "", false, errors.New(failure)
	}
	return conversationID, target != "", nil
}

// Stream validates the request, persists the user message, streams upstream
// deltas, and stores the full or partial assistant message according to the
// mobile SSE contract.
func (s *Service) Stream(ctx context.Context, request contracts.ChatRequest, emit func(contracts.ChatStreamEvent) error) error {
	if !s.Ready() || s.store == nil || s.providers == nil || s.upstream == nil {
		return ErrUnavailable
	}
	modelID := strings.TrimSpace(request.Model)
	content := request.Content
	images := validImages(request.Images)
	if modelID == "" {
		return errors.New("请先选择模型")
	}
	if strings.TrimSpace(content) == "" && len(images) == 0 {
		return errors.New("请输入问题或添加截图")
	}
	if len(images) > maxChatImages {
		return fmt.Errorf("最多发送 %d 张图片", maxChatImages)
	}
	resolved, ok := s.providers.ResolveModel(modelID)
	if !ok {
		return errors.New("模型不存在，请在模型设置中检查")
	}

	conversationID, err := s.resolveConversation(request.ConversationID, content)
	if err != nil {
		return err
	}
	streamCtx, stream, err := s.registerStream(ctx, conversationID)
	if err != nil {
		return err
	}
	defer s.unregisterStream(conversationID, stream)

	userMessage, err := s.store.Append(conversationID, contracts.ChatMessage{
		Role:    "user",
		Content: content,
		Images:  images,
		Model:   modelID,
	})
	if err != nil {
		return err
	}
	if err := emit(contracts.ChatStreamEvent{
		Type:           "start",
		ConversationID: conversationID,
		UserMessageID:  userMessage.ID,
	}); err != nil {
		return err
	}

	messages, err := s.store.Messages(conversationID)
	if err != nil {
		return err
	}
	instructions := ""
	if s.prompts != nil && request.PromptID != "" {
		instructions = s.prompts.Content(request.PromptID)
	}

	var answer strings.Builder
	streamErr := s.upstream.Stream(streamCtx, resolved, messages, instructions, func(delta string) error {
		answer.WriteString(delta)
		return emit(contracts.ChatStreamEvent{Type: "delta", Text: delta})
	})
	stopped := streamCtx.Err() != nil || errors.Is(streamErr, context.Canceled)
	if streamErr != nil && !stopped {
		if answer.Len() > 0 {
			_, _ = s.store.Append(conversationID, contracts.ChatMessage{
				Role:    "assistant",
				Content: answer.String(),
				Model:   modelID,
			})
		}
		_ = emit(contracts.ChatStreamEvent{Type: "error", Error: streamErr.Error()})
		return nil
	}

	assistantID := ""
	if !stopped || answer.Len() > 0 {
		assistantMessage, err := s.store.Append(conversationID, contracts.ChatMessage{
			Role:    "assistant",
			Content: answer.String(),
			Model:   modelID,
		})
		if err != nil {
			return err
		}
		assistantID = assistantMessage.ID
	}
	_ = emit(contracts.ChatStreamEvent{
		Type:        "done",
		AssistantID: assistantID,
		Stopped:     stopped,
	})
	return nil
}

func (s *Service) resolveConversation(conversationID, content string) (string, error) {
	if conversationID != "" {
		exists, err := s.store.Exists(conversationID)
		if err != nil {
			return "", err
		}
		if exists {
			return conversationID, nil
		}
	}
	title := strings.Join(strings.Fields(strings.TrimSpace(content)), " ")
	title = truncate(title, 24)
	if title == "" {
		title = "截图对话"
	}
	created, err := s.store.Create(title)
	return created.ID, err
}

func (s *Service) registerStream(parent context.Context, conversationID string) (context.Context, *activeStream, error) {
	s.activeMu.Lock()
	defer s.activeMu.Unlock()
	if _, exists := s.active[conversationID]; exists {
		return nil, nil, errors.New("当前对话正在生成，请稍候")
	}
	ctx, cancel := context.WithCancel(parent)
	stream := &activeStream{cancel: cancel, done: make(chan struct{})}
	s.active[conversationID] = stream
	return ctx, stream, nil
}

func (s *Service) unregisterStream(conversationID string, stream *activeStream) {
	s.activeMu.Lock()
	if s.active[conversationID] == stream {
		delete(s.active, conversationID)
	}
	s.activeMu.Unlock()
	close(stream.done)
}

// ProvidersInfo returns the public provider catalog without secrets.
func (s *Service) ProvidersInfo() contracts.ProvidersInfo {
	if s.providers == nil {
		return contracts.ProvidersInfo{Providers: []contracts.ProviderInfo{}}
	}
	return s.providers.Info()
}

// SaveProvider validates and persists a built-in or custom provider.
func (s *Service) SaveProvider(id string, changes map[string]any) error {
	if s.providers == nil {
		return ErrUnavailable
	}
	if err := s.providers.Save(id, changes); err != nil {
		return err
	}
	s.mu.Lock()
	if s.settings.Model != "" {
		if _, ok := s.providers.ResolveModel(s.settings.Model); !ok {
			s.settings.Model = ""
			_ = writeSettings(s.settingsFile, s.settings)
		}
	}
	s.mu.Unlock()
	return nil
}

// Close stops accepting chat work, cancels active streams, waits for them to
// persist any partial answers, and closes the SQLite database.
func (s *Service) Close(ctx context.Context) error {
	s.mu.Lock()
	s.ready = false
	s.mu.Unlock()

	s.activeMu.Lock()
	streams := make([]*activeStream, 0, len(s.active))
	for _, stream := range s.active {
		stream.cancel()
		streams = append(streams, stream)
	}
	s.activeMu.Unlock()
	for _, stream := range streams {
		select {
		case <-stream.done:
		case <-ctx.Done():
			break
		}
	}

	s.mu.Lock()
	store := s.store
	s.store = nil
	s.mu.Unlock()
	if store == nil {
		return nil
	}
	return store.Close()
}

func validImages(images []string) []string {
	result := make([]string, 0, len(images))
	for _, image := range images {
		if strings.HasPrefix(image, "data:image/") && len(image) < maxImageSize {
			result = append(result, image)
		}
	}
	return result
}

func writeSettings(file string, settings serviceSettings) error {
	if file == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	temporary := file + ".tmp"
	if err := os.WriteFile(temporary, encoded, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, file)
}

func truncate(value string, limit int) string {
	value = strings.TrimSpace(value)
	runes := []rune(value)
	if len(runes) > limit {
		return string(runes[:limit])
	}
	return value
}

package gateway

import (
	"context"
	"errors"

	"github.com/kerolt/ask-shot/internal/contracts"
)

var (
	// ErrCaptureUnavailable reports a missing platform capture backend.
	ErrCaptureUnavailable = errors.New("截图模块不可用")

	// ErrChatUnavailable reports a missing chat runtime.
	ErrChatUnavailable = errors.New("聊天服务不可用")
)

// Native provides the small desktop capability surface required by the phone
// API. Platform-specific capture lives behind internal/capture.
type Native interface {
	Permission() string
	Displays() []contracts.DisplayInfo
	Capture(context.Context, string) (contracts.CapturedImage, error)
}

// EventEmitter writes one chat event to the active SSE response.
type EventEmitter = func(contracts.ChatStreamEvent) error

// Chat is the gateway-facing chat contract implemented by internal/chat.
type Chat interface {
	Ready() bool
	Error() string
	Models() []contracts.ModelSummary
	PromptList() []contracts.PromptInfo
	List() []contracts.ConversationSummary
	Create(string) contracts.ConversationSummary
	Remove(string) error
	Rename(string, string) error
	History(string) []contracts.ChatMessage
	DefaultModel() string
	SetDefaultModel(string) error
	SetCurrentConversation(string) error
	StopStream(string)
	Stream(context.Context, contracts.ChatRequest, EventEmitter) error
	ProvidersInfo() contracts.ProvidersInfo
	SaveProvider(string, map[string]any) error
}

// unavailableNative keeps the routes usable without a capture backend and
// reports explicit permission and display status to the phone UI.
type unavailableNative struct{}

func (unavailableNative) Permission() string { return "unknown" }

func (unavailableNative) Displays() []contracts.DisplayInfo { return nil }

func (unavailableNative) Capture(context.Context, string) (contracts.CapturedImage, error) {
	return contracts.CapturedImage{}, ErrCaptureUnavailable
}

// unavailableChat answers every chat call with an explicit error so routing
// and authentication stay testable on their own.
type unavailableChat struct{}

func (unavailableChat) Ready() bool { return false }

func (unavailableChat) Error() string { return "聊天服务不可用" }

func (unavailableChat) Models() []contracts.ModelSummary { return []contracts.ModelSummary{} }

func (unavailableChat) PromptList() []contracts.PromptInfo { return []contracts.PromptInfo{} }

func (unavailableChat) List() []contracts.ConversationSummary {
	return []contracts.ConversationSummary{}
}

func (unavailableChat) Create(string) contracts.ConversationSummary {
	return contracts.ConversationSummary{}
}

func (unavailableChat) Remove(string) error { return ErrChatUnavailable }

func (unavailableChat) Rename(string, string) error { return ErrChatUnavailable }

func (unavailableChat) History(string) []contracts.ChatMessage { return []contracts.ChatMessage{} }

func (unavailableChat) DefaultModel() string { return "" }

func (unavailableChat) SetDefaultModel(string) error { return ErrChatUnavailable }

func (unavailableChat) SetCurrentConversation(string) error { return ErrChatUnavailable }

func (unavailableChat) StopStream(string) {}

func (unavailableChat) Stream(context.Context, contracts.ChatRequest, EventEmitter) error {
	return ErrChatUnavailable
}

func (unavailableChat) ProvidersInfo() contracts.ProvidersInfo {
	return contracts.ProvidersInfo{Providers: []contracts.ProviderInfo{}}
}

func (unavailableChat) SaveProvider(string, map[string]any) error { return ErrChatUnavailable }

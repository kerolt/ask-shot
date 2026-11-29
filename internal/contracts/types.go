package contracts

import "encoding/json"

// NetworkAddress is a locally reachable IPv4 address.
type NetworkAddress struct {
	Name    string `json:"name"`
	Address string `json:"address"`
}

type DeviceInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
	LastSeen  int64  `json:"lastSeen"`
}

type PairingInfo struct {
	Token     string `json:"token"`
	Code      string `json:"code"`
	ExpiresAt int64  `json:"expiresAt"`
}

type DisplayInfo struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Width   int    `json:"width"`
	Height  int    `json:"height"`
	Primary bool   `json:"primary"`
}

// StateResult is the desktop-facing connection state rendered by the desktop
// window; every field is mirrored in desktop/src/contracts.ts.
type StateResult struct {
	Ready               bool             `json:"ready"`
	Error               string           `json:"error"`
	Paused              bool             `json:"paused"`
	Networks            []NetworkAddress `json:"networks"`
	SelectedAddress     string           `json:"selectedAddress"`
	BaseURL             string           `json:"baseUrl"`
	PairingURL          string           `json:"pairingUrl"`
	Code                string           `json:"code"`
	ExpiresAt           int64            `json:"expiresAt"`
	QR                  string           `json:"qr"`
	Devices             []DeviceInfo     `json:"devices"`
	Permission          string           `json:"permission"`
	Platform            string           `json:"platform"`
	Harness             string           `json:"harness"`
	AppName             string           `json:"appName"`
	AppPath             string           `json:"appPath"`
	Version             string           `json:"version"`
	Packaged            bool             `json:"packaged"`
	BackgroundAvailable bool             `json:"backgroundAvailable"`
}

// UpdateState is the desktop-facing self-update snapshot. The status is one
// of disabled, idle, checking, up-to-date, available, downloading, verifying,
// installing, ready or error; desktop/src/contracts.ts mirrors the values.
type UpdateState struct {
	CurrentVersion string `json:"currentVersion"`
	Status         string `json:"status"`
	Version        string `json:"version"`
	Notes          string `json:"notes"`
	PublishedAt    int64  `json:"publishedAt"`
	Progress       int    `json:"progress"`
	Downloaded     int64  `json:"downloaded"`
	Total          int64  `json:"total"`
	Error          string `json:"error"`
	CanUpdate      bool   `json:"canUpdate"`
	Revision       int64  `json:"revision"`
}

// HotkeyEvent is pushed to the desktop window after a global shortcut fires.
// Image bytes never travel through this event: only a short status line and
// an error flag reach the window.
type HotkeyEvent struct {
	Text  string `json:"text"`
	Error bool   `json:"error"`
}

// CaptureResult describes the dimensions returned by a capture probe.
type CaptureResult struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

// CapturedImage is the HTTP representation of a screenshot.
type CapturedImage struct {
	Image     string `json:"image"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	DisplayID string `json:"displayId"`
}

// StatusInfo is the compact status response polled by the phone pages.
type StatusInfo struct {
	Ready      bool          `json:"ready"`
	Paused     bool          `json:"paused"`
	Error      string        `json:"error"`
	Permission string        `json:"permission,omitempty"`
	Displays   []DisplayInfo `json:"displays,omitempty"`
	MaxImages  int           `json:"maxImages,omitempty"`
}

// ProviderInfo describes a built-in or custom model connection without secrets.
type ProviderInfo struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Models     []string `json:"models"`
	Source     string   `json:"source"`
	BaseURL    string   `json:"baseUrl"`
	Configured bool     `json:"configured"`
	Custom     bool     `json:"custom"`
	APIType    string   `json:"apiType"`
}

// ProvidersInfo contains the model connection catalog exposed to a phone.
type ProvidersInfo struct {
	VerifiedAt string         `json:"verifiedAt"`
	Providers  []ProviderInfo `json:"providers"`
}

// ModelSummary is a model selector entry exposed by the chat service.
type ModelSummary struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	ProviderName string `json:"providerName"`
	Configured   bool   `json:"configured"`
}

// ConversationSummary is the compact representation used by the history list.
type ConversationSummary struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

// ChatMessage is a stored user or assistant message.
type ChatMessage struct {
	ID        string   `json:"id"`
	Role      string   `json:"role"`
	Content   string   `json:"content"`
	Images    []string `json:"images"`
	Model     string   `json:"model"`
	CreatedAt int64    `json:"createdAt"`
}

// ChatRequest is the JSON body accepted by the streaming chat endpoint.
type ChatRequest struct {
	ConversationID string   `json:"conversationId"`
	Model          string   `json:"model"`
	Content        string   `json:"content"`
	Images         []string `json:"images"`
	PromptID       string   `json:"promptId"`
}

// ChatStreamEvent is one phone-compatible SSE payload.
type ChatStreamEvent struct {
	Type           string `json:"t"`
	ConversationID string `json:"conversationId,omitempty"`
	UserMessageID  string `json:"userMessageId,omitempty"`
	Text           string `json:"text,omitempty"`
	AssistantID    string `json:"assistantMessageId,omitempty"`
	Stopped        bool   `json:"stopped,omitempty"`
	Error          string `json:"error,omitempty"`
}

// MarshalJSON keeps each event shape aligned with the existing phone client.
func (e ChatStreamEvent) MarshalJSON() ([]byte, error) {
	switch e.Type {
	case "start":
		return json.Marshal(struct {
			Type           string `json:"t"`
			ConversationID string `json:"conversationId"`
			UserMessageID  string `json:"userMessageId"`
		}{e.Type, e.ConversationID, e.UserMessageID})
	case "delta":
		return json.Marshal(struct {
			Type string `json:"t"`
			Text string `json:"text"`
		}{e.Type, e.Text})
	case "done":
		return json.Marshal(struct {
			Type        string `json:"t"`
			AssistantID string `json:"assistantMessageId"`
			Stopped     bool   `json:"stopped"`
		}{e.Type, e.AssistantID, e.Stopped})
	default:
		return json.Marshal(struct {
			Type  string `json:"t"`
			Error string `json:"error"`
		}{e.Type, e.Error})
	}
}

type HotkeyBinding struct {
	ID       string `json:"id"`
	Hotkey   string `json:"hotkey"`
	PromptID string `json:"promptId"`
	Error    string `json:"error,omitempty"`
}

type PromptInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Custom      bool   `json:"custom"`
}

type PromptDetail struct {
	PromptInfo
	Content string `json:"content"`
}

type HotkeyState struct {
	Bindings []HotkeyBinding `json:"bindings"`
	Prompts  []PromptInfo    `json:"prompts"`
}

type PromptChanges struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Content     string `json:"content"`
}

type HotkeyChanges struct {
	ID       string `json:"id"`
	Hotkey   string `json:"hotkey"`
	PromptID string `json:"promptId"`
}

type LogEntry struct {
	Level   string `json:"level"`
	Event   string `json:"event"`
	Where   string `json:"where,omitempty"`
	Message string `json:"message"`
}

type DoctorReport struct {
	Checks []DoctorCheck `json:"checks"`
}

type DoctorCheck struct {
	Name       string `json:"name"`
	Status     string `json:"status"`
	Message    string `json:"message"`
	Suggestion string `json:"suggestion,omitempty"`
}

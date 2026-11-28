package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
)

func TestServiceStreamsChatAndPersistsStopAndResponses(t *testing.T) {
	var (
		mu       sync.Mutex
		requests []map[string]any
		block    bool
		started  = make(chan struct{})
	)
	upstream := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		raw, _ := io.ReadAll(request.Body)
		var payload map[string]any
		_ = json.Unmarshal(raw, &payload)
		mu.Lock()
		requests = append(requests, payload)
		shouldBlock := block
		mu.Unlock()

		if strings.HasSuffix(request.URL.Path, "/responses") {
			response.Header().Set("Content-Type", "application/json")
			_, _ = response.Write([]byte(`{"output":[{"content":[{"type":"output_text","text":"Responses 回答"}]}]}`))
			return
		}
		response.Header().Set("Content-Type", "text/event-stream")
		flusher := response.(http.Flusher)
		_, _ = fmt.Fprint(response, "data: {\"choices\":[{\"delta\":{\"content\":\"第一段\"}}]}\n\n")
		flusher.Flush()
		if shouldBlock {
			<-request.Context().Done()
			return
		}
		_, _ = fmt.Fprint(response, "data: {\"choices\":[{\"delta\":{\"content\":\"第二段\"}}]}\n\ndata: [DONE]\n\n")
		flusher.Flush()
	}))
	defer upstream.Close()

	service, err := OpenService(t.TempDir(), Options{HTTPClient: upstream.Client()})
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close(context.Background())

	if err := service.SaveProvider("custom", map[string]any{
		"name":    "测试服务",
		"baseUrl": upstream.URL + "/v1",
		"apiType": "chat",
		"models":  []string{"mock-chat"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := service.SaveProvider("custom", map[string]any{
		"name":    "Responses 服务",
		"baseUrl": upstream.URL + "/v1",
		"apiType": "responses",
		"models":  []string{"mock-responses"},
	}); err != nil {
		t.Fatal(err)
	}

	var chatModel, responsesModel string
	for _, model := range service.Models() {
		if strings.HasSuffix(model.ID, ".mock-chat") {
			chatModel = model.ID
		}
		if strings.HasSuffix(model.ID, ".mock-responses") {
			responsesModel = model.ID
		}
	}
	if err := service.SetDefaultModel(chatModel); err != nil {
		t.Fatal(err)
	}

	var events []contracts.ChatStreamEvent
	if err := service.Stream(context.Background(), contracts.ChatRequest{
		Model:    chatModel,
		Content:  "第一问",
		PromptID: "xingce",
	}, func(event contracts.ChatStreamEvent) error {
		events = append(events, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(events) < 3 || events[0].Type != "start" || events[len(events)-1].Type != "done" || events[len(events)-1].Stopped {
		t.Fatalf("events = %#v", events)
	}
	conversationID := events[0].ConversationID
	history := service.History(conversationID)
	if len(history) != 2 || history[1].Content != "第一段第二段" {
		t.Fatalf("history = %#v", history)
	}

	if err := service.SetCurrentConversation(conversationID); err != nil {
		t.Fatal(err)
	}
	captureConversation, appended, err := service.SendCapture(context.Background(), "pattern_reasoning", "data:image/png;base64,iVBORw0KGgo=")
	if err != nil {
		t.Fatal(err)
	}
	if !appended || captureConversation != conversationID || len(service.History(conversationID)) != 4 {
		t.Fatalf("SendCapture() = %q, %v, len=%d", captureConversation, appended, len(service.History(conversationID)))
	}

	// A custom prompt must reach the upstream as the system message exactly
	// like a built-in prompt.
	prompts, err := service.SavePrompt("", contracts.PromptChanges{
		Name:        "自定义提示",
		Description: "测试用",
		Content:     "请只输出最终答案，不要解释。",
	})
	if err != nil {
		t.Fatal(err)
	}
	customPrompt := prompts[len(prompts)-1]
	if !customPrompt.Custom {
		t.Fatalf("custom prompt = %#v", customPrompt)
	}
	if _, _, err := service.SendCapture(context.Background(), customPrompt.ID, "data:image/png;base64,iVBORw0KGgo="); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	customRequest := requests[len(requests)-1]
	mu.Unlock()
	if !strings.Contains(fmt.Sprint(customRequest["messages"]), "请只输出最终答案") {
		t.Fatalf("custom prompt was not forwarded: %#v", customRequest["messages"])
	}

	if err := service.Stream(context.Background(), contracts.ChatRequest{
		Model:   responsesModel,
		Content: "多模态",
		Images:  []string{"data:image/png;base64,iVBORw0KGgo="},
	}, func(contracts.ChatStreamEvent) error { return nil }); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	lastRequest := requests[len(requests)-1]
	block = true
	mu.Unlock()
	if !strings.Contains(fmt.Sprint(lastRequest["input"]), "input_image") {
		t.Fatalf("responses input = %#v", lastRequest["input"])
	}

	slowConversation := service.Create("慢速").ID
	done := make(chan error, 1)
	var slowEvents []contracts.ChatStreamEvent
	go func() {
		done <- service.Stream(context.Background(), contracts.ChatRequest{
			ConversationID: slowConversation,
			Model:          chatModel,
			Content:        "慢速测试",
		}, func(event contracts.ChatStreamEvent) error {
			slowEvents = append(slowEvents, event)
			if event.Type == "delta" {
				select {
				case <-started:
				default:
					close(started)
				}
			}
			return nil
		})
	}()
	<-started
	service.StopStream(slowConversation)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("StopStream did not cancel the active stream")
	}
	slowHistory := service.History(slowConversation)
	if len(slowHistory) != 2 || slowHistory[1].Content != "第一段" || !slowEvents[len(slowEvents)-1].Stopped {
		t.Fatalf("slowHistory = %#v, events = %#v", slowHistory, slowEvents)
	}
}

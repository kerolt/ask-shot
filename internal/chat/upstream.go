package chat

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/kerolt/ask-shot/internal/contracts"
	"github.com/kerolt/ask-shot/internal/obs"
)

const (
	upstreamConnectTimeout = 30 * time.Second
	upstreamReadLimit      = 8 << 20
)

// UpstreamClient sends chat or responses requests to an OpenAI-compatible
// endpoint without exposing API keys in returned errors.
type UpstreamClient struct {
	http *http.Client
}

// NewUpstreamClient creates an upstream client with a bounded HTTP client.
func NewUpstreamClient(client *http.Client) *UpstreamClient {
	if client == nil {
		client = &http.Client{}
	}
	return &UpstreamClient{http: client}
}

// Stream sends conversation history to the resolved provider and calls onDelta
// for every non-empty text fragment.
func (c *UpstreamClient) Stream(ctx context.Context, model ResolvedModel, messages []contracts.ChatMessage, instructions string, onDelta func(string) error) error {
	if model.APIType == "responses" {
		return c.streamResponses(ctx, model, messages, instructions, onDelta)
	}
	return c.streamChatCompletions(ctx, model, messages, instructions, onDelta)
}

func (c *UpstreamClient) streamChatCompletions(ctx context.Context, model ResolvedModel, messages []contracts.ChatMessage, instructions string, onDelta func(string) error) error {
	payload := map[string]any{
		"model":    model.ModelName,
		"stream":   true,
		"messages": buildChatMessages(messages, instructions),
	}
	response, err := c.do(ctx, model, "/chat/completions", payload)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return upstreamStatusError(response)
	}
	return consumeSSE(response.Body, func(data string) error {
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return nil
		}
		for _, choice := range chunk.Choices {
			if choice.Delta.Content == "" {
				continue
			}
			if err := onDelta(choice.Delta.Content); err != nil {
				return err
			}
		}
		return nil
	})
}

func (c *UpstreamClient) streamResponses(ctx context.Context, model ResolvedModel, messages []contracts.ChatMessage, instructions string, onDelta func(string) error) error {
	payload := map[string]any{
		"model":  model.ModelName,
		"stream": true,
		"input":  buildResponseInput(messages),
	}
	if strings.TrimSpace(instructions) != "" {
		payload["instructions"] = instructions
	}
	response, err := c.do(ctx, model, "/responses", payload)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return upstreamStatusError(response)
	}
	if strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
		return consumeSSE(response.Body, func(data string) error {
			var event struct {
				Type  string `json:"type"`
				Delta string `json:"delta"`
				Text  string `json:"text"`
			}
			if err := json.Unmarshal([]byte(data), &event); err != nil {
				return nil
			}
			if event.Delta != "" {
				return onDelta(event.Delta)
			}
			if event.Type == "response.output_text.done" && event.Text != "" {
				return nil
			}
			return nil
		})
	}

	raw, err := io.ReadAll(io.LimitReader(response.Body, upstreamReadLimit))
	if err != nil {
		return err
	}
	text := extractResponseText(raw)
	if text == "" {
		return nil
	}
	return onDelta(text)
}

func (c *UpstreamClient) do(ctx context.Context, model ResolvedModel, suffix string, payload any) (*http.Response, error) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(model.BaseURL, "/")+suffix, bytes.NewReader(encoded))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	if model.APIKey != "" {
		request.Header.Set("Authorization", "Bearer "+model.APIKey)
	}
	return c.http.Do(request)
}

func consumeSSE(reader io.Reader, handle func(string) error) error {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64<<10), upstreamReadLimit)
	var dataLines []string
	flush := func() error {
		if len(dataLines) == 0 {
			return nil
		}
		data := strings.Join(dataLines, "\n")
		dataLines = dataLines[:0]
		if data == "[DONE]" {
			return io.EOF
		}
		return handle(data)
	}
	for scanner.Scan() {
		line := strings.TrimRight(scanner.Text(), "\r")
		if line == "" {
			if err := flush(); err != nil {
				if errors.Is(err, io.EOF) {
					return nil
				}
				return err
			}
			continue
		}
		if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	if err := flush(); err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}

func buildChatMessages(messages []contracts.ChatMessage, instructions string) []map[string]any {
	result := make([]map[string]any, 0, len(messages)+1)
	if strings.TrimSpace(instructions) != "" {
		result = append(result, map[string]any{
			"role":    "system",
			"content": instructions,
		})
	}
	for _, message := range messages {
		if message.Role == "user" && len(message.Images) > 0 {
			parts := make([]map[string]any, 0, len(message.Images)+1)
			if message.Content != "" {
				parts = append(parts, map[string]any{
					"type": "text",
					"text": message.Content,
				})
			}
			for _, image := range message.Images {
				parts = append(parts, map[string]any{
					"type": "image_url",
					"image_url": map[string]string{
						"url": image,
					},
				})
			}
			result = append(result, map[string]any{
				"role":    "user",
				"content": parts,
			})
			continue
		}
		result = append(result, map[string]any{
			"role":    message.Role,
			"content": message.Content,
		})
	}
	return result
}

func buildResponseInput(messages []contracts.ChatMessage) []map[string]any {
	result := make([]map[string]any, 0, len(messages))
	for _, message := range messages {
		if message.Role == "assistant" {
			result = append(result, map[string]any{
				"role": "assistant",
				"content": []map[string]any{{
					"type": "output_text",
					"text": message.Content,
				}},
			})
			continue
		}
		parts := make([]map[string]any, 0, len(message.Images)+1)
		if message.Content != "" {
			parts = append(parts, map[string]any{
				"type": "input_text",
				"text": message.Content,
			})
		}
		for _, image := range message.Images {
			parts = append(parts, map[string]any{
				"type":      "input_image",
				"image_url": image,
			})
		}
		result = append(result, map[string]any{
			"role":    "user",
			"content": parts,
		})
	}
	return result
}

func extractResponseText(raw []byte) string {
	var parsed struct {
		OutputText string `json:"output_text"`
		Output     []struct {
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
	}
	if json.Unmarshal(raw, &parsed) != nil {
		return ""
	}
	if parsed.OutputText != "" {
		return parsed.OutputText
	}
	var builder strings.Builder
	for _, item := range parsed.Output {
		for _, content := range item.Content {
			if content.Text != "" {
				builder.WriteString(content.Text)
			}
		}
	}
	return builder.String()
}

func upstreamStatusError(response *http.Response) error {
	raw, _ := io.ReadAll(io.LimitReader(response.Body, 512))
	var payload struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(raw, &payload)
	detail := strings.TrimSpace(payload.Error.Message)
	if detail == "" {
		detail = strings.TrimSpace(payload.Message)
	}
	if detail == "" && len(raw) > 0 {
		detail = strings.TrimSpace(string(raw))
	}
	detail = truncate(obs.Redact(detail), 200)
	if detail != "" {
		return fmt.Errorf("模型服务请求失败（%d）：%s", response.StatusCode, detail)
	}
	return fmt.Errorf("模型服务请求失败（%d）", response.StatusCode)
}

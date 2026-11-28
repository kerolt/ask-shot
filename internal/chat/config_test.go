package chat

import (
	"strings"
	"testing"

	"github.com/kerolt/ask-shot/internal/contracts"
)

func TestPromptStoreValidatesAndPersistsCustomPrompts(t *testing.T) {
	directory := t.TempDir()
	store, err := NewPromptStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	if len(store.List()) != len(builtinPromptOrder) {
		t.Fatalf("built-in prompt count = %d", len(store.List()))
	}

	details, err := store.Save("", contracts.PromptChanges{
		Name:        "  面试   算法题 ",
		Description: " 给面试用 ",
		Content:     " 请给出最优解 ",
	})
	if err != nil {
		t.Fatal(err)
	}
	created := details[len(details)-1]
	if !created.Custom || !IsCustomPromptID(created.ID) || created.Name != "面试 算法题" {
		t.Fatalf("created prompt = %#v", created)
	}

	reopened, err := NewPromptStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Content(created.ID) != "请给出最优解" {
		t.Fatalf("Content() = %q", reopened.Content(created.ID))
	}
	if _, err := reopened.Save("", contracts.PromptChanges{Name: "", Content: "内容"}); err == nil {
		t.Fatal("empty name was accepted")
	}
	if _, err := reopened.Save("", contracts.PromptChanges{Name: "名称", Content: strings.Repeat("x", 8001)}); err == nil {
		t.Fatal("overlong content was accepted")
	}
	if _, err := reopened.Remove(created.ID); err != nil {
		t.Fatal(err)
	}
	if reopened.Content(created.ID) != "" {
		t.Fatal("deleted custom prompt remained present")
	}
}

func TestProviderStoreValidatesAndPersistsProvidersWithoutEnvPollution(t *testing.T) {
	directory := t.TempDir()
	store, err := NewProviderStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	if store.Info().Providers[0].Configured {
		t.Fatal("deepseek unexpectedly started configured")
	}

	if err := store.Save("deepseek", map[string]any{
		"apiKey":  " sk-test ",
		"baseUrl": "https://dsproxy.example/v1/",
	}); err != nil {
		t.Fatal(err)
	}
	entry, ok := store.Entry("deepseek")
	if !ok || entry.APIKey != "sk-test" || entry.BaseURL != "https://dsproxy.example/v1" {
		t.Fatalf("deepseek entry = %#v, %v", entry, ok)
	}

	if err := store.Save("custom", map[string]any{
		"name":    "实验室",
		"baseUrl": "http://127.0.0.1:9000/v1",
		"apiKey":  "custom-key",
		"apiType": "chat",
		"models":  []string{"first-model", "second-model"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.Save("custom", map[string]any{
		"baseUrl": "http://127.0.0.1:9000/v1",
		"models":  []string{"first-model", "second-model"},
	}); err != nil {
		t.Fatal(err)
	}
	info := store.Info()
	var customID string
	for _, provider := range info.Providers {
		if provider.Custom {
			if customID != "" {
				t.Fatal("duplicate custom provider was created")
			}
			customID = provider.ID
		}
	}
	if customID == "" {
		t.Fatal("custom provider was not created")
	}
	if _, ok := store.ResolveModel(customID + ".first-model"); !ok {
		t.Fatal("custom model could not be resolved")
	}

	reopened, err := NewProviderStore(directory)
	if err != nil {
		t.Fatal(err)
	}
	entry, _ = reopened.Entry("deepseek")
	if entry.APIKey != "sk-test" {
		t.Fatalf("reopened deepseek key = %q", entry.APIKey)
	}
	if err := reopened.Save(customID, map[string]any{"remove": true}); err != nil {
		t.Fatal(err)
	}
	if _, ok := reopened.ResolveModel(customID + ".first-model"); ok {
		t.Fatal("removed custom model remained resolvable")
	}
}

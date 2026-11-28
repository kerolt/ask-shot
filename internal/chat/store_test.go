package chat

import (
	"context"
	"path/filepath"
	"sync"
	"testing"

	"github.com/kerolt/ask-shot/internal/contracts"
)

func TestStoreCreatesWALSchemaAndRoundTripsMessages(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "chat", "chat.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	var journalMode string
	if err := store.db.QueryRow("PRAGMA journal_mode").Scan(&journalMode); err != nil {
		t.Fatal(err)
	}
	if journalMode != "wal" && journalMode != "WAL" {
		t.Fatalf("journal_mode = %q", journalMode)
	}

	conversation, err := store.Create("测试对话")
	if err != nil {
		t.Fatal(err)
	}
	message, err := store.Append(conversation.ID, contracts.ChatMessage{
		Role:    "user",
		Content: "题目",
		Images:  []string{"data:image/jpeg;base64,test"},
		Model:   "provider.model",
	})
	if err != nil {
		t.Fatal(err)
	}
	messages, err := store.Messages(conversation.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 1 || messages[0].ID != message.ID || messages[0].Images[0] != "data:image/jpeg;base64,test" {
		t.Fatalf("messages = %#v", messages)
	}

	if err := store.Rename(conversation.ID, "重命名"); err != nil {
		t.Fatal(err)
	}
	listed, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 1 || listed[0].Title != "重命名" {
		t.Fatalf("conversations = %#v", listed)
	}
}

func TestStoreSerializesConcurrentAppends(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "chat.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	conversation, err := store.Create("并发")
	if err != nil {
		t.Fatal(err)
	}

	const count = 24
	var group sync.WaitGroup
	errors := make(chan error, count)
	for index := 0; index < count; index++ {
		group.Add(1)
		go func(index int) {
			defer group.Done()
			_, err := store.Append(conversation.ID, contracts.ChatMessage{
				Role:    "assistant",
				Content: "回答 " + string(rune('a'+index)),
			})
			if err != nil {
				errors <- err
			}
		}(index)
	}
	group.Wait()
	close(errors)
	for err := range errors {
		t.Fatal(err)
	}

	messages, err := store.Messages(conversation.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != count {
		t.Fatalf("message count = %d, want %d", len(messages), count)
	}
}

func TestStoreDeleteUsesConversationTransaction(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "chat.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	conversation, err := store.Create("删除")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Append(conversation.ID, contracts.ChatMessage{Role: "user", Content: "内容"}); err != nil {
		t.Fatal(err)
	}
	if err := store.Delete(conversation.ID); err != nil {
		t.Fatal(err)
	}
	if exists, err := store.Exists(conversation.ID); err != nil || exists {
		t.Fatalf("Exists() = %v, %v", exists, err)
	}
	if messages, err := store.Messages(conversation.ID); err != nil || len(messages) != 0 {
		t.Fatalf("Messages() = %#v, %v", messages, err)
	}
}

func TestServicePersistsConversationsAndValidatesCurrentConversation(t *testing.T) {
	service, err := OpenService(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close(context.Background())

	created := service.Create("当前对话")
	if created.ID == "" {
		t.Fatal("created conversation has an empty ID")
	}
	if err := service.SetCurrentConversation(created.ID); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCurrentConversation("missing"); err == nil {
		t.Fatal("missing conversation was accepted")
	}
	if err := service.Rename(created.ID, "更新后标题"); err != nil {
		t.Fatal(err)
	}
	if len(service.List()) != 1 || service.List()[0].Title != "更新后标题" {
		t.Fatalf("List() = %#v", service.List())
	}
	if err := service.Remove(created.ID); err != nil {
		t.Fatal(err)
	}
	if len(service.List()) != 0 {
		t.Fatalf("List() after Remove = %#v", service.List())
	}
}

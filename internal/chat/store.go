package chat

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/kerolt/ask-shot/internal/contracts"
	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  images TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conversation
  ON messages(conversation_id, created_at);
`

// Store persists conversations and messages in userData/chat/chat.db.
type Store struct {
	mu sync.RWMutex
	db *sql.DB
}

// OpenStore opens a SQLite store and applies the shared WAL schema.
func OpenStore(file string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return nil, fmt.Errorf("create chat directory: %w", err)
	}
	database, err := sql.Open("sqlite", file)
	if err != nil {
		return nil, fmt.Errorf("open chat database: %w", err)
	}
	database.SetMaxOpenConns(1)
	database.SetMaxIdleConns(1)
	store := &Store{db: database}
	if err := store.configure(); err != nil {
		_ = database.Close()
		return nil, err
	}
	return store, nil
}

func (s *Store) configure() error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := s.db.ExecContext(ctx, "PRAGMA busy_timeout = 5000"); err != nil {
		return fmt.Errorf("set sqlite busy timeout: %w", err)
	}
	var journalMode string
	if err := s.db.QueryRowContext(ctx, "PRAGMA journal_mode = WAL").Scan(&journalMode); err != nil {
		return fmt.Errorf("set sqlite journal mode: %w", err)
	}
	if journalMode != "wal" && journalMode != "WAL" {
		return fmt.Errorf("sqlite journal mode is %q, want WAL", journalMode)
	}
	if _, err := s.db.ExecContext(ctx, schema); err != nil {
		return fmt.Errorf("create chat schema: %w", err)
	}
	return nil
}

// Close closes the database after all operations already holding the store
// lock have completed.
func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}
	err := s.db.Close()
	s.db = nil
	return err
}

// List returns conversations ordered by most recent activity.
func (s *Store) List() ([]contracts.ConversationSummary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rows, err := s.db.Query(
		"SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC",
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []contracts.ConversationSummary{}
	for rows.Next() {
		var conversation contracts.ConversationSummary
		if err := rows.Scan(&conversation.ID, &conversation.Title, &conversation.CreatedAt, &conversation.UpdatedAt); err != nil {
			return nil, err
		}
		result = append(result, conversation)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return result, nil
}

// Create inserts a new conversation and returns its persisted summary.
func (s *Store) Create(title string) (contracts.ConversationSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UnixMilli()
	conversation := contracts.ConversationSummary{
		ID:        uuid.NewString(),
		Title:     title,
		CreatedAt: now,
		UpdatedAt: now,
	}
	_, err := s.db.Exec(
		"INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
		conversation.ID,
		conversation.Title,
		conversation.CreatedAt,
		conversation.UpdatedAt,
	)
	return conversation, err
}

// Exists reports whether a conversation ID is present.
func (s *Store) Exists(id string) (bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var marker int
	err := s.db.QueryRow("SELECT 1 FROM conversations WHERE id = ?", id).Scan(&marker)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// Rename updates a conversation title and activity timestamp atomically.
func (s *Store) Rename(id, title string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	result, err := s.db.Exec(
		"UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
		title,
		time.Now().UnixMilli(),
		id,
	)
	if err != nil {
		return err
	}
	return requireAffected(result, "conversation does not exist")
}

// Delete removes a conversation and its messages in one transaction.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	transaction, err := s.db.Begin()
	if err != nil {
		return err
	}
	if _, err := transaction.Exec("DELETE FROM messages WHERE conversation_id = ?", id); err != nil {
		_ = transaction.Rollback()
		return err
	}
	result, err := transaction.Exec("DELETE FROM conversations WHERE id = ?", id)
	if err != nil {
		_ = transaction.Rollback()
		return err
	}
	if err := requireAffected(result, "conversation does not exist"); err != nil {
		_ = transaction.Rollback()
		return err
	}
	return transaction.Commit()
}

// Messages reads one conversation's messages in creation order.
func (s *Store) Messages(id string) ([]contracts.ChatMessage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rows, err := s.db.Query(
		"SELECT id, role, content, images, model, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid",
		id,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []contracts.ChatMessage{}
	for rows.Next() {
		var message contracts.ChatMessage
		var images string
		if err := rows.Scan(&message.ID, &message.Role, &message.Content, &images, &message.Model, &message.CreatedAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(images), &message.Images); err != nil {
			return nil, fmt.Errorf("decode message images: %w", err)
		}
		result = append(result, message)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return result, nil
}

// Append inserts a message and updates the conversation timestamp in one
// transaction so history readers never observe only half of the operation.
func (s *Store) Append(id string, message contracts.ChatMessage) (contracts.ChatMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if message.ID == "" {
		message.ID = uuid.NewString()
	}
	if message.CreatedAt == 0 {
		message.CreatedAt = time.Now().UnixMilli()
	}
	if message.Images == nil {
		message.Images = []string{}
	}
	images, err := json.Marshal(message.Images)
	if err != nil {
		return contracts.ChatMessage{}, err
	}
	transaction, err := s.db.Begin()
	if err != nil {
		return contracts.ChatMessage{}, err
	}
	if _, err := transaction.Exec(
		`INSERT INTO messages (id, conversation_id, role, content, images, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
		message.ID,
		id,
		message.Role,
		message.Content,
		string(images),
		message.Model,
		message.CreatedAt,
	); err != nil {
		_ = transaction.Rollback()
		return contracts.ChatMessage{}, err
	}
	result, err := transaction.Exec(
		"UPDATE conversations SET updated_at = ? WHERE id = ?",
		message.CreatedAt,
		id,
	)
	if err != nil {
		_ = transaction.Rollback()
		return contracts.ChatMessage{}, err
	}
	if err := requireAffected(result, "conversation does not exist"); err != nil {
		_ = transaction.Rollback()
		return contracts.ChatMessage{}, err
	}
	if err := transaction.Commit(); err != nil {
		return contracts.ChatMessage{}, err
	}
	return message, nil
}

func requireAffected(result sql.Result, message string) error {
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return errors.New(message)
	}
	return nil
}

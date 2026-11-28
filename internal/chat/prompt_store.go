package chat

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	catalog "github.com/kerolt/ask-shot/config"
	"github.com/kerolt/ask-shot/internal/contracts"
)

const (
	promptNameMax        = 60
	promptDescriptionMax = 200
	promptContentMax     = 8000
)

var customPromptID = regexp.MustCompile(`^custom-[0-9a-f]{8}$`)

var builtinPromptOrder = []string{
	"ACM_hard",
	"a_default",
	"single_choice",
	"multiple_choice",
	"programming",
	"pattern_reasoning",
	"chart_calculation",
	"coding",
	"xingce",
}

type promptSeed struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Content     string `json:"content"`
}

type customPrompt struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Content     string `json:"content"`
}

// PromptStore merges the read-only prompt seed with custom prompts persisted
// under userData/prompts/prompts.json.
type PromptStore struct {
	mu       sync.RWMutex
	file     string
	builtins []contracts.PromptDetail
	custom   []customPrompt
}

// NewPromptStore loads the built-in seed and persisted custom prompts.
func NewPromptStore(directory string) (*PromptStore, error) {
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return nil, err
	}
	builtins, err := loadPromptSeed()
	if err != nil {
		return nil, err
	}
	store := &PromptStore{
		file:     filepath.Join(directory, "prompts.json"),
		builtins: builtins,
		custom:   []customPrompt{},
	}
	data, err := os.ReadFile(store.file)
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	if err == nil {
		var saved struct {
			Custom []customPrompt `json:"custom"`
		}
		if err := json.Unmarshal(data, &saved); err != nil {
			return nil, errors.New("无法读取本地配置文件：prompts.json。请修复该文件后重启。")
		}
		for _, item := range saved.Custom {
			if IsCustomPromptID(item.ID) && item.Name != "" && item.Content != "" {
				store.custom = append(store.custom, item)
			}
		}
	}
	return store, nil
}

// IsCustomPromptID reports whether an ID uses the custom-xxxxxxxx format.
func IsCustomPromptID(id string) bool {
	return customPromptID.MatchString(id)
}

// List returns public prompt summaries in seed-first order.
func (s *PromptStore) List() []contracts.PromptInfo {
	details := s.Details()
	result := make([]contracts.PromptInfo, 0, len(details))
	for _, item := range details {
		result = append(result, item.PromptInfo)
	}
	return result
}

// Details returns built-in and custom prompts with their system instructions.
func (s *PromptStore) Details() []contracts.PromptDetail {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := make([]contracts.PromptDetail, 0, len(s.builtins)+len(s.custom))
	result = append(result, s.builtins...)
	for _, item := range s.custom {
		result = append(result, contracts.PromptDetail{
			PromptInfo: contracts.PromptInfo{
				ID:          item.ID,
				Name:        item.Name,
				Description: item.Description,
				Custom:      true,
			},
			Content: item.Content,
		})
	}
	return result
}

// Content returns the system prompt content for an ID, or an empty string.
func (s *PromptStore) Content(id string) string {
	for _, item := range s.Details() {
		if item.ID == id {
			return item.Content
		}
	}
	return ""
}

// Save creates or updates a custom prompt and returns the merged prompt list.
func (s *PromptStore) Save(id string, changes contracts.PromptChanges) ([]contracts.PromptDetail, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	name, err := parsePromptName(changes.Name)
	if err != nil {
		return nil, err
	}
	description, err := parsePromptDescription(changes.Description)
	if err != nil {
		return nil, err
	}
	content, err := parsePromptContent(changes.Content)
	if err != nil {
		return nil, err
	}

	original := append([]customPrompt(nil), s.custom...)
	if id == "" {
		nextID, err := s.newCustomIDLocked()
		if err != nil {
			return nil, err
		}
		s.custom = append(s.custom, customPrompt{
			ID:          nextID,
			Name:        name,
			Description: description,
			Content:     content,
		})
	} else {
		index := s.findIndexLocked(id)
		if index == -1 {
			return nil, errors.New("提示词不存在，请刷新页面")
		}
		s.custom[index] = customPrompt{
			ID:          id,
			Name:        name,
			Description: description,
			Content:     content,
		}
	}
	if err := s.persistLocked(); err != nil {
		s.custom = original
		return nil, err
	}
	return s.detailsLocked(), nil
}

// Remove deletes a custom prompt and returns the merged prompt list.
func (s *PromptStore) Remove(id string) ([]contracts.PromptDetail, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	index := s.findIndexLocked(id)
	if index == -1 {
		return nil, errors.New("提示词不存在，请刷新页面")
	}
	original := append([]customPrompt(nil), s.custom...)
	s.custom = append(s.custom[:index], s.custom[index+1:]...)
	if err := s.persistLocked(); err != nil {
		s.custom = original
		return nil, err
	}
	return s.detailsLocked(), nil
}

func (s *PromptStore) detailsLocked() []contracts.PromptDetail {
	result := make([]contracts.PromptDetail, 0, len(s.builtins)+len(s.custom))
	result = append(result, s.builtins...)
	for _, item := range s.custom {
		result = append(result, contracts.PromptDetail{
			PromptInfo: contracts.PromptInfo{
				ID:          item.ID,
				Name:        item.Name,
				Description: item.Description,
				Custom:      true,
			},
			Content: item.Content,
		})
	}
	return result
}

func (s *PromptStore) findIndexLocked(id string) int {
	for index, item := range s.custom {
		if item.ID == id {
			return index
		}
	}
	return -1
}

func (s *PromptStore) newCustomIDLocked() (string, error) {
	for {
		buffer := make([]byte, 4)
		if _, err := rand.Read(buffer); err != nil {
			return "", err
		}
		id := "custom-" + hex.EncodeToString(buffer)
		if s.findIndexLocked(id) == -1 {
			return id, nil
		}
	}
}

func (s *PromptStore) persistLocked() error {
	payload, err := json.MarshalIndent(map[string]any{"custom": s.custom}, "", "  ")
	if err != nil {
		return err
	}
	temporary := s.file + ".tmp"
	if err := os.WriteFile(temporary, payload, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, s.file)
}

func loadPromptSeed() ([]contracts.PromptDetail, error) {
	data, err := catalog.Files.ReadFile("prompts.json")
	if err != nil {
		return nil, err
	}
	var raw map[string]promptSeed
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, err
	}
	result := make([]contracts.PromptDetail, 0, len(raw))
	for _, id := range builtinPromptOrder {
		seed, ok := raw[id]
		if !ok {
			return nil, fmt.Errorf("missing built-in prompt %s", id)
		}
		result = append(result, contracts.PromptDetail{
			PromptInfo: contracts.PromptInfo{
				ID:          id,
				Name:        seed.Name,
				Description: seed.Description,
				Custom:      false,
			},
			Content: seed.Content,
		})
	}
	return result, nil
}

func parsePromptName(value string) (string, error) {
	name := strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
	if name == "" {
		return "", errors.New("请填写提示词名称")
	}
	if len([]rune(name)) > promptNameMax {
		return "", fmt.Errorf("提示词名称不能超过 %d 个字符", promptNameMax)
	}
	return name, nil
}

func parsePromptDescription(value string) (string, error) {
	description := strings.TrimSpace(value)
	if len([]rune(description)) > promptDescriptionMax {
		return "", fmt.Errorf("提示词说明不能超过 %d 个字符", promptDescriptionMax)
	}
	return description, nil
}

func parsePromptContent(value string) (string, error) {
	content := strings.TrimSpace(value)
	if content == "" {
		return "", errors.New("请填写提示词内容")
	}
	if len([]rune(content)) > promptContentMax {
		return "", fmt.Errorf("提示词内容不能超过 %d 个字符", promptContentMax)
	}
	return content, nil
}

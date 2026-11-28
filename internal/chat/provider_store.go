package chat

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	catalog "github.com/kerolt/ask-shot/config"
	"github.com/kerolt/ask-shot/internal/contracts"
)

const (
	customProviderLimit = 32
	customModelMax      = 240
	customNameMax       = 60
	apiKeyMax           = 4096
)

var customProviderID = regexp.MustCompile(`^custom-[0-9a-f]{8}$`)

// CatalogProvider is one built-in provider definition from config/providers.json.
type CatalogProvider struct {
	ID      string            `json:"id"`
	Name    string            `json:"name"`
	BaseURL string            `json:"baseUrl"`
	APIType string            `json:"apiType"`
	Models  []string          `json:"models"`
	Source  string            `json:"source"`
	Labels  map[string]string `json:"labels"`
}

// Catalog holds the curated provider metadata shipped with the binary.
type Catalog struct {
	VerifiedAt string            `json:"verifiedAt"`
	Providers  []CatalogProvider `json:"providers"`
}

// CatalogEntry stores user-configured credentials for a built-in provider.
type CatalogEntry struct {
	APIKey  string `json:"apiKey"`
	BaseURL string `json:"baseUrl"`
}

// CustomService stores a user-defined OpenAI-compatible provider.
type CustomService struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	BaseURL string   `json:"baseUrl"`
	APIKey  string   `json:"apiKey"`
	APIType string   `json:"apiType"`
	Models  []string `json:"models"`
}

// ResolvedModel contains the upstream connection settings for a model ID.
type ResolvedModel struct {
	ID           string
	ProviderID   string
	ProviderName string
	ModelName    string
	Label        string
	BaseURL      string
	APIKey       string
	APIType      string
	Custom       bool
}

type providerStoreData struct {
	Catalog map[string]CatalogEntry `json:"catalog"`
	Custom  []CustomService         `json:"custom"`
}

// ProviderStore manages userData/providers/providers.json without ever
// returning secrets in its public ProvidersInfo response.
type ProviderStore struct {
	mu      sync.RWMutex
	file    string
	catalog Catalog
	data    providerStoreData
}

// NewProviderStore loads or initializes providers.json under the given
// providers directory.
func NewProviderStore(directory string) (*ProviderStore, error) {
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return nil, err
	}
	loadedCatalog, err := LoadCatalog()
	if err != nil {
		return nil, err
	}
	store := &ProviderStore{
		file:    filepath.Join(directory, "providers.json"),
		catalog: loadedCatalog,
		data:    emptyProviderData(loadedCatalog),
	}
	if _, err := store.loadExisting(); err != nil {
		return nil, err
	}
	if err := store.persistLocked(); err != nil {
		return nil, err
	}
	return store, nil
}

// LoadCatalog reads the embedded providers.json catalog.
func LoadCatalog() (Catalog, error) {
	data, err := catalog.Files.ReadFile("providers.json")
	if err != nil {
		return Catalog{}, err
	}
	var result Catalog
	if err := json.Unmarshal(data, &result); err != nil {
		return Catalog{}, err
	}
	return result, nil
}

// IsCustomProviderID reports whether an ID matches custom-xxxxxxxx.
func IsCustomProviderID(id string) bool {
	return customProviderID.MatchString(id)
}

func emptyProviderData(loadedCatalog Catalog) providerStoreData {
	entries := make(map[string]CatalogEntry, len(loadedCatalog.Providers))
	for _, provider := range loadedCatalog.Providers {
		entries[provider.ID] = CatalogEntry{BaseURL: provider.BaseURL}
	}
	return providerStoreData{Catalog: entries, Custom: []CustomService{}}
}

func (s *ProviderStore) loadExisting() (bool, error) {
	raw, err := os.ReadFile(s.file)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var stored providerStoreData
	if err := json.Unmarshal(raw, &stored); err != nil {
		return false, errors.New("无法读取本地配置文件：providers.json。请修复该文件后重启。")
	}
	for id, entry := range stored.Catalog {
		current, exists := s.data.Catalog[id]
		if !exists {
			continue
		}
		if entry.BaseURL != "" {
			current.BaseURL = entry.BaseURL
		}
		current.APIKey = entry.APIKey
		s.data.Catalog[id] = current
	}
	if stored.Custom != nil {
		s.data.Custom = stored.Custom
	}
	return true, nil
}

// Info returns the public provider catalog without API keys.
func (s *ProviderStore) Info() contracts.ProvidersInfo {
	s.mu.RLock()
	defer s.mu.RUnlock()
	providers := make([]contracts.ProviderInfo, 0, len(s.catalog.Providers)+len(s.data.Custom))
	for _, provider := range s.catalog.Providers {
		entry := s.data.Catalog[provider.ID]
		baseURL := entry.BaseURL
		if baseURL == "" {
			baseURL = provider.BaseURL
		}
		providers = append(providers, contracts.ProviderInfo{
			ID:         provider.ID,
			Name:       provider.Name,
			Models:     append([]string(nil), provider.Models...),
			Source:     provider.Source,
			BaseURL:    baseURL,
			Configured: entry.APIKey != "",
			Custom:     false,
			APIType:    provider.APIType,
		})
	}
	for _, service := range s.data.Custom {
		providers = append(providers, contracts.ProviderInfo{
			ID:         service.ID,
			Name:       service.Name,
			Models:     append([]string(nil), service.Models...),
			Source:     "",
			BaseURL:    service.BaseURL,
			Configured: len(service.Models) > 0,
			Custom:     true,
			APIType:    service.APIType,
		})
	}
	return contracts.ProvidersInfo{VerifiedAt: s.catalog.VerifiedAt, Providers: providers}
}

// Models returns the phone model selector list in catalog-first order.
func (s *ProviderStore) Models() []contracts.ModelSummary {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := []contracts.ModelSummary{}
	for _, provider := range s.catalog.Providers {
		entry := s.data.Catalog[provider.ID]
		configured := entry.APIKey != ""
		for _, model := range provider.Models {
			label := provider.Labels[model]
			if label == "" {
				label = model
			}
			result = append(result, contracts.ModelSummary{
				ID:           provider.ID + "." + model,
				Name:         label,
				ProviderName: provider.Name,
				Configured:   configured,
			})
		}
	}
	for _, service := range s.data.Custom {
		for _, model := range service.Models {
			result = append(result, contracts.ModelSummary{
				ID:           service.ID + "." + model,
				Name:         model,
				ProviderName: service.Name,
				Configured:   true,
			})
		}
	}
	return result
}

// ResolveModel validates a providerId.model identifier and returns its
// connection metadata.
func (s *ProviderStore) ResolveModel(modelID string) (ResolvedModel, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	providerID, modelName, ok := strings.Cut(modelID, ".")
	if !ok || providerID == "" || modelName == "" {
		return ResolvedModel{}, false
	}
	for _, provider := range s.catalog.Providers {
		if provider.ID != providerID {
			continue
		}
		if !containsString(provider.Models, modelName) {
			return ResolvedModel{}, false
		}
		entry := s.data.Catalog[provider.ID]
		baseURL := entry.BaseURL
		if baseURL == "" {
			baseURL = provider.BaseURL
		}
		label := provider.Labels[modelName]
		if label == "" {
			label = modelName
		}
		return ResolvedModel{
			ID:           modelID,
			ProviderID:   provider.ID,
			ProviderName: provider.Name,
			ModelName:    modelName,
			Label:        label,
			BaseURL:      baseURL,
			APIKey:       entry.APIKey,
			APIType:      provider.APIType,
			Custom:       false,
		}, true
	}
	for _, service := range s.data.Custom {
		if service.ID != providerID || !containsString(service.Models, modelName) {
			continue
		}
		return ResolvedModel{
			ID:           modelID,
			ProviderID:   service.ID,
			ProviderName: service.Name,
			ModelName:    modelName,
			Label:        modelName,
			BaseURL:      service.BaseURL,
			APIKey:       service.APIKey,
			APIType:      service.APIType,
			Custom:       true,
		}, true
	}
	return ResolvedModel{}, false
}

// Entry returns one built-in provider's stored configuration for tests and
// upstream model resolution.
func (s *ProviderStore) Entry(id string) (CatalogEntry, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	entry, ok := s.data.Catalog[id]
	return entry, ok
}

// CustomService returns a stored custom service by ID.
func (s *ProviderStore) CustomService(id string) (CustomService, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, service := range s.data.Custom {
		if service.ID == id {
			return service, true
		}
	}
	return CustomService{}, false
}

// Save validates and persists changes to a built-in or custom provider.
func (s *ProviderStore) Save(id string, changes map[string]any) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	backup := cloneProviderData(s.data)
	if err := s.writeLocked(id, changes); err != nil {
		s.data = backup
		return err
	}
	if err := s.persistLocked(); err != nil {
		s.data = backup
		return err
	}
	return nil
}

func (s *ProviderStore) writeLocked(id string, changes map[string]any) error {
	custom := id == "custom" || IsCustomProviderID(id)
	if custom {
		return s.writeCustomLocked(id, changes)
	}
	var catalogProvider *CatalogProvider
	for index := range s.catalog.Providers {
		if s.catalog.Providers[index].ID == id {
			catalogProvider = &s.catalog.Providers[index]
			break
		}
	}
	entry, exists := s.data.Catalog[id]
	if catalogProvider == nil || !exists {
		return errors.New("未知的模型服务")
	}
	apiKey, err := ParseAPIKey(changes["apiKey"], false)
	if err != nil {
		return err
	}
	baseURL, err := ParseBaseURL(changes["baseUrl"], catalogProvider.BaseURL)
	if err != nil {
		return err
	}
	entry.BaseURL = baseURL
	if remove, _ := changes["remove"].(bool); remove {
		entry.APIKey = ""
	} else if apiKey != "" {
		entry.APIKey = apiKey
	}
	s.data.Catalog[id] = entry
	return nil
}

func (s *ProviderStore) writeCustomLocked(id string, changes map[string]any) error {
	if id == "custom" {
		models, err := ParseCustomModels(changes["models"])
		if err != nil {
			return err
		}
		baseURL, err := ParseBaseURL(changes["baseUrl"], "")
		if err != nil {
			return err
		}
		for _, existing := range s.data.Custom {
			if existing.BaseURL == baseURL && sameStrings(existing.Models, models) {
				return nil
			}
		}
		name, err := ParseCustomName(changes["name"], models[0])
		if err != nil {
			return err
		}
		apiKey, err := ParseAPIKey(changes["apiKey"], true)
		if err != nil {
			return err
		}
		apiType, err := ParseAPIType(changes["apiType"], "chat")
		if err != nil {
			return err
		}
		customID, err := s.createCustomIDLocked()
		if err != nil {
			return err
		}
		s.data.Custom = append(s.data.Custom, CustomService{
			ID:      customID,
			Name:    name,
			BaseURL: baseURL,
			APIKey:  apiKey,
			APIType: apiType,
			Models:  models,
		})
		return nil
	}

	index := -1
	for currentIndex, service := range s.data.Custom {
		if service.ID == id {
			index = currentIndex
			break
		}
	}
	if index == -1 {
		return errors.New("自定义服务不存在，请刷新页面")
	}
	if remove, _ := changes["remove"].(bool); remove {
		s.data.Custom = append(s.data.Custom[:index], s.data.Custom[index+1:]...)
		return nil
	}
	service := s.data.Custom[index]
	models, err := ParseCustomModels(changes["models"])
	if err != nil {
		return err
	}
	name, err := ParseCustomName(changes["name"], service.Name)
	if err != nil {
		return err
	}
	baseURL, err := ParseBaseURL(changes["baseUrl"], service.BaseURL)
	if err != nil {
		return err
	}
	apiKey, err := ParseAPIKey(changes["apiKey"], true)
	if err != nil {
		return err
	}
	if apiKey == "" {
		apiKey = service.APIKey
	}
	apiType, err := ParseAPIType(changes["apiType"], service.APIType)
	if err != nil {
		return err
	}
	s.data.Custom[index] = CustomService{
		ID:      service.ID,
		Name:    name,
		BaseURL: baseURL,
		APIKey:  apiKey,
		APIType: apiType,
		Models:  models,
	}
	return nil
}

func (s *ProviderStore) createCustomIDLocked() (string, error) {
	for {
		buffer := make([]byte, 4)
		if _, err := rand.Read(buffer); err != nil {
			return "", err
		}
		id := "custom-" + hex.EncodeToString(buffer)
		exists := false
		for _, service := range s.data.Custom {
			if service.ID == id {
				exists = true
				break
			}
		}
		if !exists {
			return id, nil
		}
	}
}

func (s *ProviderStore) persistLocked() error {
	encoded, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	temporary := s.file + ".tmp"
	if err := os.WriteFile(temporary, encoded, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, s.file)
}

// ParseBaseURL validates an HTTP(S) provider base URL without credentials,
// query parameters, or fragments.
func ParseBaseURL(value any, fallback string) (string, error) {
	raw := ""
	switch typed := value.(type) {
	case nil:
		raw = fallback
	case string:
		raw = strings.TrimSpace(typed)
		if raw == "" {
			raw = fallback
		}
	default:
		raw = strings.TrimSpace(fmt.Sprint(typed))
	}
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("请填写 API 基础地址")
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" {
		return "", errors.New("服务地址格式不正确")
	}
	if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", errors.New("请填写不含账号密码的 HTTP(S) 服务地址")
	}
	return strings.TrimRight(parsed.String(), "/"), nil
}

// ParseAPIKey validates an API key string while keeping it out of error text.
func ParseAPIKey(value any, optional bool) (string, error) {
	if value == nil && optional {
		return "", nil
	}
	text, ok := value.(string)
	if !ok || len(text) > apiKeyMax {
		return "", errors.New("API Key 格式不正确")
	}
	return strings.TrimSpace(text), nil
}

// ParseCustomModels normalizes and validates a non-empty list of model names.
func ParseCustomModels(value any) ([]string, error) {
	rawList, err := stringSlice(value)
	if err != nil {
		return nil, err
	}
	models := []string{}
	for _, item := range rawList {
		model := strings.TrimSpace(item)
		if model == "" {
			continue
		}
		if strings.ContainsAny(model, " \t\r\n") {
			return nil, errors.New("模型名不能包含空格：" + model)
		}
		if len([]rune(model)) > customModelMax {
			return nil, fmt.Errorf("模型名不能超过 %d 个字符", customModelMax)
		}
		if !containsString(models, model) {
			models = append(models, model)
		}
	}
	if len(models) == 0 {
		return nil, errors.New("请填写至少一个模型名")
	}
	if len(models) > customProviderLimit {
		return nil, fmt.Errorf("每个自定义服务最多 %d 个模型", customProviderLimit)
	}
	return models, nil
}

// ParseCustomName normalizes a display name for a custom service.
func ParseCustomName(value any, fallback string) (string, error) {
	name := ""
	if value != nil {
		typed, ok := value.(string)
		if !ok {
			return "", errors.New("服务名称格式不正确")
		}
		name = strings.Join(strings.Fields(strings.TrimSpace(typed)), " ")
	}
	if name == "" {
		name = fallback
	}
	if name == "" {
		return "", errors.New("请填写服务名称")
	}
	if len([]rune(name)) > customNameMax {
		return "", fmt.Errorf("服务名称不能超过 %d 个字符", customNameMax)
	}
	return name, nil
}

// ParseAPIType validates the OpenAI-compatible protocol selector.
func ParseAPIType(value any, fallback string) (string, error) {
	if value == nil {
		if fallback == "responses" {
			return "responses", nil
		}
		return "chat", nil
	}
	text, ok := value.(string)
	if !ok || (text != "chat" && text != "responses") {
		return "", errors.New("接口协议不正确")
	}
	return text, nil
}

func stringSlice(value any) ([]string, error) {
	switch typed := value.(type) {
	case []string:
		return typed, nil
	case []any:
		result := make([]string, 0, len(typed))
		for _, item := range typed {
			text, ok := item.(string)
			if !ok {
				return nil, errors.New("模型名格式不正确")
			}
			result = append(result, text)
		}
		return result, nil
	default:
		return nil, errors.New("请填写至少一个模型名")
	}
}

func cloneProviderData(data providerStoreData) providerStoreData {
	catalogCopy := make(map[string]CatalogEntry, len(data.Catalog))
	for key, value := range data.Catalog {
		catalogCopy[key] = value
	}
	customCopy := make([]CustomService, len(data.Custom))
	for index, service := range data.Custom {
		service.Models = append([]string(nil), service.Models...)
		customCopy[index] = service
	}
	return providerStoreData{Catalog: catalogCopy, Custom: customCopy}
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func sameStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

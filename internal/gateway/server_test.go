package gateway

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/kerolt/ask-shot/internal/config"
	"github.com/kerolt/ask-shot/internal/obs"
	"github.com/kerolt/ask-shot/web"
)

func TestPairingPageAndPairingAPI(t *testing.T) {
	directory := t.TempDir()
	cfg := config.Config{DataDir: directory}
	logger, err := obs.Init(directory)
	if err != nil {
		t.Fatal(err)
	}
	server, err := New(cfg, web.Assets, logger)
	if err != nil {
		t.Fatal(err)
	}
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = server.Close(context.Background())
		_ = logger.Close()
	})

	baseURL := "http://127.0.0.1:" + strconv.Itoa(server.Port())
	response, err := http.Get(baseURL + "/snap/pair")
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK {
		t.Fatalf("pair page status = %d", response.StatusCode)
	}
	body, _ := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if !strings.Contains(string(body), "<div id=\"root\"></div>") || !strings.Contains(string(body), "pair.js") {
		t.Fatal("pair page did not contain the Vite entry")
	}

	info := server.pairing.Info()
	encoded, _ := json.Marshal(map[string]string{"credential": info.Token, "name": "测试手机"})
	request, _ := http.NewRequest(http.MethodPost, baseURL+"/snap/api/pair", strings.NewReader(string(encoded)))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Snap-Client", "mobile")
	pairResponse, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	if pairResponse.StatusCode != http.StatusOK {
		t.Fatalf("pair API status = %d", pairResponse.StatusCode)
	}
	cookie := pairResponse.Cookies()[0]
	_ = pairResponse.Body.Close()

	statusRequest, _ := http.NewRequest(http.MethodGet, baseURL+"/snap/api/status", nil)
	statusRequest.AddCookie(cookie)
	statusResponse, err := http.DefaultClient.Do(statusRequest)
	if err != nil {
		t.Fatal(err)
	}
	if statusResponse.StatusCode != http.StatusOK {
		t.Fatalf("status API status = %d", statusResponse.StatusCode)
	}
	_ = statusResponse.Body.Close()
	if len(server.pairing.List()) != 1 {
		t.Fatal("pairing device was not persisted")
	}
}

func TestProductionRoutesDoNotExposeTestEndpoints(t *testing.T) {
	server := newRouteServer(t, &routeChat{ready: true})
	baseURL := "http://127.0.0.1:" + strconv.Itoa(server.Port())
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	response, err := client.Get(baseURL + "/__test__/state")
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusFound || response.Header.Get("Location") != "/snap/pair" {
		t.Fatalf("GET /__test__/state = %d %q", response.StatusCode, response.Header.Get("Location"))
	}

	request, err := http.NewRequest(http.MethodPost, baseURL+"/__test__/pause", strings.NewReader(`{"paused":true}`))
	if err != nil {
		t.Fatal(err)
	}
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("POST /__test__/pause = %d", response.StatusCode)
	}
}

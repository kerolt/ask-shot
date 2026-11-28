SHELL := /bin/sh

GO ?= go
WAILS ?= wails3
VITE ?= ./node_modules/.bin/vite
NODE ?= node
TSC ?= ./node_modules/.bin/tsc
GO_TAGS ?= purego
GOFLAGS ?=
GO_LDFLAGS ?=
RACE ?= -race

UNAME_S := $(shell uname -s)
VERSION := $(shell sed -n 's/^  version: "\([^"]*\)"/\1/p' build/config.yml | head -1)

ifeq ($(strip $(VERSION)),)
$(error build/config.yml 缺少 info.version)
endif

ifneq (,$(filter Darwin,$(UNAME_S)))
STAGE_OS := darwin
STAGE_ARCH := $(shell uname -m)
else ifneq (,$(filter MINGW% MSYS% CYGWIN%,$(UNAME_S)))
STAGE_OS := windows
STAGE_ARCH := amd64
else
STAGE_OS := linux
STAGE_ARCH := $(shell uname -m)
endif

ifeq ($(STAGE_OS),windows)
GO_OUTPUT := build/bin/AskShot.exe
else
GO_OUTPUT := build/bin/AskShot
endif

.PHONY: dev build check test doctor package package-dir package-mac package-win clean \
	frontend vendor bindings go-test go-build

frontend:
	mkdir -p desktop/dist web/dist
	$(VITE) build --config ./desktop/vite.config.ts
	$(VITE) build --config ./web/vite.config.ts

vendor: frontend
	mkdir -p web/dist/vendor
	cp node_modules/cropperjs/dist/cropper.min.js web/dist/vendor/cropper.js
	cp node_modules/cropperjs/dist/cropper.min.css web/dist/vendor/cropper.css

bindings:
	mkdir -p desktop/src/generated
	$(WAILS) generate bindings -ts -i -b -clean -d desktop/src/generated ./internal/shell

# Static checks: generated bindings, both frontends, the repository guard rails,
# then go vet and the Go test suite. Use RACE= on platforms without a race
# detector (Windows).
check: bindings frontend vendor
	$(TSC) -p desktop/tsconfig.json --noEmit
	$(TSC) -p web/tsconfig.json --noEmit
	$(TSC) -p tsconfig.json --noEmit
	$(NODE) scripts/check.ts
	CGO_ENABLED=0 $(GO) vet -tags $(GO_TAGS) ./...
	$(GO) test $(RACE) ./...

test: frontend vendor
	$(GO) test $(RACE) -count=1 ./...

go-test:
	$(GO) test $(RACE) ./...

# Production order is kept explicit so go:embed always sees complete frontend output.
build: frontend vendor bindings go-test go-build

go-build:
	mkdir -p build/bin
	CGO_ENABLED=0 $(GO) build $(GOFLAGS) -tags $(GO_TAGS) $(if $(strip $(GO_LDFLAGS)),-ldflags "$(GO_LDFLAGS)") -o $(GO_OUTPUT) .

dev:
	WAILS_PUREGO=1 $(WAILS) dev -config ./build/config.yml -tags $(GO_TAGS)

doctor: frontend vendor bindings
	CGO_ENABLED=0 $(GO) run -tags $(GO_TAGS) . --doctor

# Staged, unsigned local artifact. macOS produces AskShot.app, Windows a folder
# next to the exe; both carry LICENSE / NOTICE.
package-dir: build
	$(GO) run ./scripts/release stage -os $(STAGE_OS) -arch $(STAGE_ARCH) \
		-out build/dist -binary $(GO_OUTPUT) -version $(VERSION) -licenses .
ifeq ($(STAGE_OS),darwin)
	xattr -cr build/dist/AskShot.app
	codesign --force --deep --sign - build/dist/AskShot.app
	codesign --verify --deep --strict build/dist/AskShot.app
endif

package: package-dir

package-mac:
	@test "$(UNAME_S)" = "Darwin" || { echo "make package-mac requires macOS"; exit 2; }
	$(MAKE) package-dir
	rm -f build/dist/AskShot.dmg
	$(WAILS) tool package --format dmg --name AskShot --out build/dist \
		--background build/darwin/dmg-background.png \
		--volume-icon build/darwin/icons.icns \
		--file-icon build/darwin/icons.icns
	mv build/dist/AskShot.dmg build/dist/AskShot-$(VERSION)-mac-$(STAGE_ARCH).dmg
	$(GO) run ./scripts/release zip -src build/dist/AskShot.app \
		-out build/dist/AskShot-$(VERSION)-mac-$(STAGE_ARCH).zip
	$(GO) run ./scripts/release verify -path build/dist/AskShot.app \
		-zip build/dist/AskShot-$(VERSION)-mac-$(STAGE_ARCH).zip -version $(VERSION)

package-win:
	@case "$(UNAME_S)" in MINGW*|MSYS*|CYGWIN*) ;; *) echo "make package-win requires Windows"; exit 2;; esac
	$(MAKE) frontend vendor bindings
	mkdir -p build/bin
	cd build/windows && $(WAILS) generate syso -arch amd64 -icon icon.ico \
		-manifest wails.exe.manifest -info info.json -out ../wails_windows_amd64.syso
	CGO_ENABLED=0 GOOS=windows GOARCH=amd64 $(GO) build -tags $(GO_TAGS) \
		-ldflags "-H windowsgui" -o build/bin/AskShot.exe .
	rm -f wails_windows_amd64.syso
	$(GO) run ./scripts/release stage -os windows -arch amd64 \
		-out build/dist -binary build/bin/AskShot.exe -version $(VERSION) -licenses .
	$(WAILS) generate webview2bootstrapper -dir build/windows/nsis
	cd build/windows/nsis && makensis \
		-DARG_WAILS_AMD64_BINARY="$$(cygpath -w "$(CURDIR)/build/bin/AskShot.exe" 2>/dev/null || echo "$(CURDIR)/build/bin/AskShot.exe")" \
		project.nsi
	test -f build/dist/AskShot-$(VERSION)-win-amd64-setup.exe
	$(GO) run ./scripts/release zip -src build/dist/AskShot \
		-out build/dist/AskShot-$(VERSION)-win-amd64.zip
	$(GO) run ./scripts/release verify -path build/dist/AskShot \
		-zip build/dist/AskShot-$(VERSION)-win-amd64.zip

clean:
	rm -rf build/bin build/dist desktop/dist web/dist
	mkdir -p desktop/dist web/dist
	touch desktop/dist/.gitkeep web/dist/.gitkeep

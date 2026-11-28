package desktop

import "embed"

// Assets contains the Vite output used by the Wails desktop window.
// The Makefile creates dist before any Go build so this embed is valid in a
// clean checkout as well as in the source tree.
//
//go:embed all:dist
var Assets embed.FS

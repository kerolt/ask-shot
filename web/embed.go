package web

import "embed"

// Assets contains the phone pages served by internal/gateway.
//
//go:embed all:dist
var Assets embed.FS

package catalog

import "embed"

// Files embeds the curated model catalog and read-only prompt seed.
//
//go:embed providers.json prompts.json product-scope.json
var Files embed.FS

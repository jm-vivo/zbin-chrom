package main

import "embed"

//go:embed extension/*
var embeddedExtensionFS embed.FS

//go:embed fixtures/sample-library.json
var embeddedSampleLibraryJSON []byte

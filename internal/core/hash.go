package core

import "fmt"

// FNV1aHex computes a deterministic 32-bit FNV-1a lowercase 8-char hex hash
// matching the JavaScript UTF-16 code unit hash for stable cross-version IDs.
func FNV1aHex(input string) string {
	var hash uint32 = 0x811c9dc5
	for _, r := range input {
		hash ^= uint32(r)
		hash *= 0x01000193
	}
	return fmt.Sprintf("%08x", hash)
}

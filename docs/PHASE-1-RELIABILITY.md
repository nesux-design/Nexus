# Phase 1 — Reliability core

**Rule:** harden without breaking existing base (model IDs, chains, search order, non-stream MCP).

## Already on main (do not regress)
- Code chain: `taskType === "code"` → mimo → gemini → groq → …
- Non-stream MCP force overrides `web_search` (DAY46)
- OAuth bridge + `resolveMcpAuthorizeUrl` (Pillar1)
- Global time zones in master prompt
- Web search Gemini-first

## Phase 1 slice applied
- **Stream OAuth parity:** stream path uses `resolveMcpAuthorizeUrl` (clickable HTTPS), never `mcp_oauth_start` dead text
- **Stream whoami hard-force:** same DAY46 behavior as non-stream for named connector + whoami

## Acceptance curls
```bash
# MCP
curl -s -X POST "$URL/api" -H "Content-Type: application/json" -H "X-API-Key: akhil-123" -H "X-User-ID: test_user1" \
  -d '{"action":"chat","message":"cloudflare whoami"}' | jq -r '.intent, .mcp.authorize_url // empty'

# Code
curl -s -X POST "$URL/api" -H "Content-Type: application/json" -H "X-API-Key: akhil-123" -H "X-User-ID: test_user1" \
  -d '{"action":"chat","message":"write a python function to reverse a linked list"}' | jq -r '.intent, .model'

# Time
curl -s -X POST "$URL/api" -H "Content-Type: application/json" -H "X-API-Key: akhil-123" -H "X-User-ID: test_user1" \
  -d '{"action":"chat","message":"what is the current time in UTC and IST"}' | head -c 400
```

## Non-goals this phase
- New features, billing, deep research, artifacts
- Model ID changes
- Search provider reorder

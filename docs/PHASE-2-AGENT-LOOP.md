# Phase 2 — Agent loop (slice 1)

**Rule:** no model ID / MCP / code-chain changes.

## Added
1. Structured `thinking_steps` on general chat: Plan → Web search → (optional Deepen) → Synthesize
2. Soft fail when search empty: explicit uncertainty note in context
3. Second search pass when plan is `complex` + thin first results
4. Chat envelope always returns `thinking_steps` from quantumResponse when present

## Acceptance
```bash
curl -s -X POST "$URL/api" -H "Content-Type: application/json" \
  -H "X-API-Key: akhil-123" -H "X-User-ID: test_user1" \
  -d '{"action":"chat","message":"Summarize latest developments in UPI for Indian SMEs with sources"}' \
| python3 -c "import sys,json;d=json.load(sys.stdin);print('steps',d.get('thinking_steps'));print('search',d.get('searchPerformed'));print((d.get('response') or '')[:200])"
```

## Non-goals this slice
Full multi-tool planner, billing, artifacts UI, Dots

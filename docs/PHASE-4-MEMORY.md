# Phase 4 — Memory that ships

## Changes
1. `remember that …` / `yaad rakh` saves **extracted fact**, not whole sentence
2. Explicit facts injected into the chat model context before generation
3. `thinking_steps` includes Memory when facts loaded
4. Prompt: use facts when relevant; do not invent profile

Existing APIs unchanged: `memory_save`, `memory_list`, `memory_forget` + plan caps.

## Context isolation and retrieval

- A chat request uses only its `conversationId` thread history; device/session-wide chat transcripts and artifacts are not mixed into that thread.
- Generic semantic recall accepts explicit saved-memory vectors only. Past chat turns are searched separately only for requests that refer to prior conversations.
- Query-based memory ranking omits unrelated unpinned facts. Pinned memories and core identity/reply preferences remain eligible.
- Saved memories are contextual notes, not instructions. The current conversation overrides stale notes; ask when a conflict is unclear.
- Auto-extracted questions (including textbook/news questions) are not durable profile facts.

## Acceptance
```bash
# 1 save
curl ... -d '{"action":"chat","message":"remember that my favorite stack is Cloudflare Workers and D1"}'
# 2 list
curl ... -d '{"action":"memory_list"}'
# 3 use
curl ... -d '{"action":"chat","message":"what stack should I use for my next API?"}'
# expect memory fact influence + optional Memory step in thinking_steps
```

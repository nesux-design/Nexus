# Phase 4 — Memory that ships

## Changes
1. `remember that …` / `yaad rakh` saves **extracted fact**, not whole sentence
2. Explicit facts injected in **quantumResponse** (not only sessionContext)
3. `thinking_steps` includes Memory when facts loaded
4. Prompt: use facts when relevant; do not invent profile

Existing APIs unchanged: `memory_save`, `memory_list`, `memory_forget` + plan caps.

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

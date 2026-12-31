# Phase A / Day 17 — Explicit memory → model context

During chat context assembly:

1. `listExplicitMemories()` for the user
2. Cap by plan (`getExplicitMemoryLimit`, max 50 lines in prompt)
3. Append to `sessionContext`:

```
**Relevant saved user context:**
- fact1
- fact2
```

Works across chats (not only `conversationId` resume). The active chat uses its own `conversationId` history; generic vector recall must not inject other chat transcripts. Only explicit saved-memory vectors are eligible for ordinary memory recall.

## Test
```bash
# save
curl ... -d '{"action":"memory_save","fact":"User favorite color is blue"}'
# new chat (no conversationId)
curl ... -d '{"action":"chat","message":"What is my favorite color?"}'
```
Expect answer blue from memory block, not only thread history.

# Phase 9 — Stream parity

## Goals
Match non-stream quality on SSE path without parallel search.

## Changes
1. Stream injects explicit **memory** into context
2. Stream uses **fetchLiveWeather** for weather queries
3. Stream forces search for news/live keywords even if planner skips
4. `quantumStreaming` done event includes **artifact**, **thinking_steps**, **searchPerformed**, **presentation**

## Acceptance
```bash
curl -N ... -H 'X-Stream-Mode: typing' -d '{"action":"chat","message":"Prayagraj temperature"}'
# SSE done.metadata.searchPerformed / thinking_steps / sources
```

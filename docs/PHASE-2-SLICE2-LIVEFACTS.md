# Phase 2 Slice 2 — Live facts

## Problem
Weather/temp queries sometimes returned empty search → AI refused real numbers.

## Fix
1. `fetchLiveWeather` via Open-Meteo geocoding + current conditions
2. Force `needsSearch` for weather/time/news patterns
3. Prefer Open-Meteo before LLM web search (skip search if weather already filled)

## Acceptance
```bash
curl ... -d '{"action":"chat","message":"Prayagraj current temperature right now"}'
# expect: numeric °C + thinking_steps with search/weather done
```

No model ID / MCP / code-chain changes.

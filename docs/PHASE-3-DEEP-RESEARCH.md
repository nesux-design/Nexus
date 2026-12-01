# Phase 3 — Deep Research

## Behavior
- Explicit: messages containing deep research / comprehensive report / with citations
- Auto: complex + needsSearch + query length > 50
- Multi-angle web search (overview, stats, challenges)
- Report format: executive summary → sections → inline [n] → Sources

## Acceptance
```bash
curl ... -d '{"action":"chat","message":"deep research: impact of UPI on Indian SMEs 2025-2026 with citations"}'
# expect thinking_steps with Research angle N, sources[], structured report
```

No model ID / MCP / code-chain changes.

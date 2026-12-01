# Phase 5 — Artifacts

## Shape
```json
{
  "id": "art_…",
  "type": "code|report|outline|document",
  "language": "python|markdown|…",
  "title": "…",
  "content": "…"
}
```

## Changes
1. Stronger `extractArtifact` (lower code threshold, better titles, report/outline)
2. `code_help` returns `artifact` + `presentation`
3. General chat already returned artifact via quantumResponse — improved extractor

## Acceptance
```bash
curl ... -d '{"action":"chat","message":"write a python function to reverse a linked list"}'
# expect artifact.type == code, artifact.content with reverse logic
```

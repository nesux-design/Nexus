# Phase 10 — Media (voice + image)

## Voice
- `POST /api` `{ "action":"voice", "text":"Hello", "language":"en" }` → audio bytes
- Fixes body-already-used when JSON body was parsed before STT path
- Multipart STT+chat still via `/voice-chat` or multipart when no text field

## Image
- Default: PNG binary (unchanged)
- `{ "format":"json" }` → `{ success, imageId, provider, base64 }`
- Optional `engine` / size hints passed through

## Acceptance
```bash
curl ... -d '{"action":"voice","text":"Namaste","language":"hi"}' -o out.mp3
curl ... -d '{"action":"image_generate","prompt":"red circle","format":"json"}'
```

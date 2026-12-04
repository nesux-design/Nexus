# Phase 12 — self_test

```bash
curl -sS -X POST https://nexus-a1.apikeyakhilka.workers.dev/api \
  -H 'Content-Type: application/json' -H 'X-API-Key: akhil-123' -H 'X-User-ID: test_user1' \
  -d '{"action":"self_test"}'
```

Returns sequential probes: weather, wiki, real_photo, billing, agents, TTS/image fn presence.

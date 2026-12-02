# Phase 7 — DX polish

## Changes
1. `health` returns phases map, feature flags, billing method availability, schemaVersion
2. `apiError` / `jsonResponse` set `X-Request-Id` + `X-Schema-Version`
3. Unknown-action list includes billing_* and message_*

## Acceptance
```bash
curl ... -d '{"action":"health"}'
# phases.phase7_dx true, billingMethods.manual_upi true
```

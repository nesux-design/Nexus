# Phase 6 — Billing (3 methods)

## Actions
- `billing_plans` / `premium_plans` — plans + methods
- `billing_create` `{ plan, method }` — start checkout
- `billing_confirm` — Play/Razorpay hooks (501 until keys wired)
- Existing: `premium_request`, `premium_verify`, `premium_status`

## Methods
| id | Status |
|----|--------|
| `manual_upi` | **Live** (pending request + UPI instructions) |
| `razorpay` | Live order create **when** `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` set; else NOT_CONFIGURED |
| `play_billing` | Stub until `PLAY_BILLING_ENABLED=1` + purchase verify |

## Keys (later)
```
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
PLAY_BILLING_ENABLED=1
PLAY_PACKAGE_NAME=
```

## Acceptance
```bash
curl ... -d '{"action":"billing_plans"}'
curl ... -d '{"action":"billing_create","plan":"plus","method":"manual_upi"}'
curl ... -d '{"action":"billing_create","plan":"plus","method":"razorpay"}'
# razorpay → 503 NOT_CONFIGURED until secrets set
```

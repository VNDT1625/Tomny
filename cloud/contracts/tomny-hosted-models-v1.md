# Tomny-hosted model API contract — v1

Status: **proposed implementation contract; endpoint paths frozen for Desktop-1 on 2026-12-07**.
This is code/mock preparation only. It does not enable a provider, mint TOM, or process real payments.

## Frozen endpoints

All three endpoints require the caller's Supabase access token in `Authorization: Bearer <access-token>`.
All errors use JSON `{ "ok": false, "error": "ERROR_CODE" }` with optional documented fields.
Responses are `application/json; charset=utf-8` and `Cache-Control: no-store`.

| Method and path | Purpose |
|---|---|
| `GET /v1/models/tomny-hosted` | Return the versioned Tomny-hosted model catalog |
| `GET /v1/billing/tom-balance` | Return the account's currently available TOM balance |
| `POST /v1/models/tomny-hosted/{id}/invoke` | Invoke one hosted model with an idempotency key |

Do not rename or prefix these paths. They are already consumed by the Desktop-1 client.

## 1. Versioned catalog

The catalog is loaded from Cloud configuration at `cloud/config/tomny-hosted-models.json`, not duplicated in route code.
The initial committed production configuration intentionally has an empty `models` array: no production model, provider, or rate was approved in this round. Add models only with an operator-approved provider/model and rate card, then increment `version`.

Response:

```json
{
  "version": 1,
  "currency": "TOM",
  "pricingUnit": "TOM/1K_TOTAL_TOKENS",
  "rounding": "CEIL_TO_0.000001_TOM",
  "models": [
    {
      "id": "tomny-hosted-fast",
      "name": "Tomny Hosted Fast",
      "capabilities": { "thinking": false, "vision": true, "tools": true },
      "pricing": { "unit": "TOM/1K_TOTAL_TOKENS", "priceTOM": 0.012345 }
    }
  ]
}
```

The example model and price above are **fixture-only**; they are not a production offer.
Each model has a stable lowercase `id`, display `name`, three explicit boolean capability flags, and a price.
The per-model `pricing.unit` must equal the catalog `pricingUnit`.

### Pricing unit and rounding

v1 uses **TOM per 1,000 total tokens**. Total tokens are provider-reported input plus output tokens.
`priceTOM` is the price for 1,000 total tokens and supports at most six decimal places.
The ledger stores integer microTOM: **1 TOM = 1,000,000 ledger minor units**.
For a usage count `n`, charge minor units are:

```text
ceil(n * priceTOM_micro / 1000)
```

Convert minor units to TOM by dividing by 1,000,000. This always rounds the user's charge upward to the next microTOM; never round down.
No token count or price supplied by Desktop is trusted for settlement.

## 2. Available balance

`GET /v1/billing/tom-balance` returns only spendable/available funds; already reserved funds are not included.

Success:

```json
{
  "balanceTOM": 42.5,
  "currency": "TOM",
  "updatedAt": "2026-12-07T12:00:00.000Z"
}
```

- `balanceTOM`: non-negative number, rounded to six decimal places.
- `currency`: always `TOM`.
- `updatedAt`: UTC ISO-8601 timestamp of the ledger account's last update.
- No ledger account for the authenticated user: HTTP 404, `TOM_ACCOUNT_NOT_FOUND`.
- Missing/invalid Bearer or rejected identity: HTTP 401, `UNAUTHORIZED`.

## 3. Invoke, reserve, settle, and replay

Request:

```http
POST /v1/models/tomny-hosted/tomny-hosted-fast/invoke
Authorization: Bearer <access-token>
Content-Type: application/json
Idempotency-Key: 8b90e4b1-2d48-4f7b-8db5-123456789abc
```

```json
{
  "messages": [
    { "role": "user", "content": "Summarize this note." }
  ],
  "maxOutputTokens": 2048
}
```

- `messages`: 1–64 entries; roles are `system`, `user`, or `assistant`; content is plain text in v1.
- `maxOutputTokens`: integer 1–8192. Server enforces it at the provider.
- `Idempotency-Key`: required, 8–128 printable non-space ASCII characters. Scope is per authenticated account.
- Server estimates input tokens using the selected provider's trusted tokenizer; client estimates are ignored.

Success:

```json
{
  "ok": true,
  "model": { "id": "tomny-hosted-fast" },
  "output": { "role": "assistant", "content": "A concise summary." },
  "usage": { "inputTokens": 120, "outputTokens": 40, "totalTokens": 160 },
  "charge": {
    "currency": "TOM",
    "unit": "TOM/1K_TOTAL_TOKENS",
    "reservedTOM": 0.025284,
    "chargedTOM": 0.001976,
    "refundedTOM": 0.023308,
    "balanceTOM": 42.498024
  }
}
```

### Chosen debit mechanism: reserve first, settle actual usage, refund remainder

1. Authenticate and validate the model, request, and idempotency key.
2. In one database transaction, lock the user's ledger row, calculate the maximum reservation from server-estimated input tokens plus `maxOutputTokens`, and check available funds **before** calling the provider.
3. If funds are insufficient, do not call the provider; return HTTP 402 `TOM_INSUFFICIENT_BALANCE` with current `balanceTOM` and `estimatedPriceTOM`.
4. If sufficient, move the estimated amount from available to reserved and persist an invocation row before calling the provider.
5. On successful provider response with valid usage, settle the actual amount and refund the unused reservation in one transaction.
6. If the provider errors, times out, or returns invalid usage before a successful result, release the full reservation and persist a replayable failure. Tomny absorbs any provider-side cost that may already have occurred; the user's TOM balance is not charged.
7. Never automatically retry a provider call whose outcome is uncertain. A new user attempt requires a new idempotency key. If the provider succeeds but the ledger settlement transaction fails, return a ledger error and leave the reservation for reconciliation; do not call the provider again or silently release a possibly chargeable result.

### Idempotency

The durable uniqueness key is `(owner_id, Idempotency-Key)`, where `owner_id` is the authenticated Supabase account UUID used by `hub_credit_accounts`.

- Same key + same model + same canonical request: return the stored status/body; never call the provider or debit again.
- Same key + different model/request: HTTP 409 `IDEMPOTENCY_KEY_REUSED`.
- Same key while the original invocation is reserved/in progress: HTTP 409 `IDEMPOTENCY_IN_PROGRESS`; do not start a second provider call.
- Successful and failed results are both retained for replay. v1 does not expire idempotency records.

### Canonical request hash

The request identity is the lowercase hexadecimal SHA-256 digest of the UTF-8 bytes of `JSON.stringify({modelId, messages, maxOutputTokens})`, with object properties inserted in exactly that order. `messages` retains the array order and each message retains the `role`/`content` property order supplied by the client; validation rejects extra properties without reordering the accepted fields. The ledger compares both this `requestHash` and `modelId` for an existing `(owner_id, Idempotency-Key)`.

A replay returns the exact previously stored HTTP status and JSON response body. It does not reconstruct the response, call the provider, settle again, or debit again. The success replay fixture is `cloud/test/fixtures/tomny-hosted/invoke-success.json`.

## Error codes

| HTTP | `error` | Meaning |
|---:|---|---|
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | Missing or malformed header |
| 400 | `INVALID_MODEL_REQUEST` | Invalid messages or output-token limit |
| 401 | `UNAUTHORIZED` | Missing/invalid Bearer or identity rejected |
| 404 | `TOM_ACCOUNT_NOT_FOUND` | No TOM ledger account for balance request |
| 404 | `HOSTED_MODEL_NOT_FOUND` | Model ID is not in the current catalog |
| 402 | `TOM_INSUFFICIENT_BALANCE` | Available TOM is below estimated reservation; includes `balanceTOM` and `estimatedPriceTOM` |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Key already belongs to a different request |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | Matching key has an active reservation |
| 503 | `HOSTED_PROVIDER_UNAVAILABLE` | Provider is disabled/unavailable; full reservation is released |
| 503 | `LEDGER_UNAVAILABLE` | Credit ledger/migration unavailable; no automatic provider retry |
| 503 | `IDENTITY_UNAVAILABLE` | Identity service cannot verify the caller |
| 502 | `PROVIDER_USAGE_INVALID` | Provider returned invalid/missing usage; full reservation is released |

Example insufficient-balance response:

```json
{
  "ok": false,
  "error": "TOM_INSUFFICIENT_BALANCE",
  "balanceTOM": 0.001,
  "estimatedPriceTOM": 0.002
}
```

## Desktop-1 integration notes

- Use the frozen paths exactly as listed above.
- Read catalog `version`; do not assume model IDs or prices are hard-coded.
- Render only the capability flags returned by the catalog.
- Send a fresh UUID `Idempotency-Key` for each user-initiated invocation and reuse it only when retrying the exact same request.
- Parse `ok:false` and `error`; show the additional balance/estimate fields for `TOM_INSUFFICIENT_BALANCE`.
- Mock responses from `cloud/test/fixtures/tomny-hosted/`. Fixture prices/balance are synthetic and must never be displayed as a live offer.

### Desktop error mapping

Desktop-1 normalizes the Cloud error contract as follows. Codes marked unchanged are preserved verbatim; any code not listed here is also passed through unchanged until a versioned mapping is agreed.

| HTTP | Cloud `error` | Desktop error |
|---:|---|---|
| 400 | `INVALID_MODEL_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED` | `TOMNY_HOSTED_REQUEST_INVALID` |
| 401 | `UNAUTHORIZED` | `TOMNY_HOSTED_AUTH_REQUIRED` |
| 404 | `TOM_ACCOUNT_NOT_FOUND` | `TOMNY_HOSTED_ACCOUNT_NOT_FOUND` |
| 404 | `HOSTED_MODEL_NOT_FOUND` | `TOMNY_HOSTED_MODEL_NOT_FOUND` |
| 402 | `TOM_INSUFFICIENT_BALANCE` | `TOM_INSUFFICIENT_BALANCE` (unchanged) |
| 409 | `IDEMPOTENCY_KEY_REUSED` | `TOMNY_HOSTED_IDEMPOTENCY_CONFLICT` |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | `IDEMPOTENCY_IN_PROGRESS` (unchanged) |
| 503 | `HOSTED_PROVIDER_UNAVAILABLE`, `LEDGER_UNAVAILABLE`, `IDENTITY_UNAVAILABLE` | `TOMNY_HOSTED_PROVIDER_UNAVAILABLE` |
| 502 | `PROVIDER_USAGE_INVALID` | `TOMNY_HOSTED_PROVIDER_USAGE_INVALID` |

## TEST THẬT — later acceptance only

The default server provider adapter is deliberately disabled; the endpoint contract and ledger flow are testable with an injected mock provider. This round does not register a provider, configure provider credentials, call a real model, mint TOM, charge a real account, or perform billing.
The final TEST THẬT pass must verify the approved catalog/rate, identity integration, database migration and ledger update timestamp, provider usage reporting, reserve/refund behavior, concurrent invocations, idempotency replay across process restart, and a real test account's balance before/after a successful and failed invocation.

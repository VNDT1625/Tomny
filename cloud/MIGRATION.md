# Tomny Cloud repository extraction and migration

## Source and target

- Source repository: `VNDT1625/TomniHubOS`, subtree path `cloud/`.
- Hosted-model checkpoint 274: `c37ac2688f87863398bee0b47d6c645274fc9c3c` (`feat(cloud): add hosted model invocation and TOM ledger`).
- Docker packaging follow-up: `af7c20b0ee196af5a65f961acd3b1a3054a60bce` (`fix(cloud): include hosted catalog in API image`).
- Source backup branch: `backup/cloud-20261207`.
- Intended standalone repository: `https://github.com/VNDT1625/tomny-cloud`, branch `main`. The target was checked with `git ls-remote` and returned no refs at preparation time; re-check immediately before the first push.
- This document is preparation for extraction. No production deployment, public-origin acceptance, database migration, provider activation, TOM minting, or real billing is authorized by this file.

## Repository boundary

The `cloud/` directory is the standalone Cloud application. It contains the Cloud API, runtime, migrations, web assets, public-site sources, configuration, and Cloud-owned tests. Desktop and Mobile are API clients; they are not runtime dependencies of this package.

Keep the original `TomniHubOS/cloud/` directory in the monorepo after extraction. Do not delete it or move Desktop, Mobile, Web Host, Store API, Social, or shared Core code into `tomny-cloud`. The subtree split must use the reviewed source revision above (plus any separately reviewed Cloud-only follow-up commits), not the current monorepo `main` HEAD, which contains unrelated work from parallel lanes.

## Desktop integration contract

Cloud and Desktop share an HTTP contract, not source-code imports. The canonical contract is `contracts/tomny-hosted-models-v1.md`; the machine-readable schema is `contracts/tomny-hosted-models-v1.schema.json` and fixtures live under `test/fixtures/tomny-hosted/`.

| Cloud surface | Desktop consumer / rule |
|---|---|
| `GET /v1/models/tomny-hosted` | Desktop hosted-model catalog client; model IDs, capability flags, version, and pricing come from the response |
| `GET /v1/billing/tom-balance` | Desktop balance display; only available TOM is spendable |
| `POST /v1/models/tomny-hosted/:modelId/invoke` | Desktop sends Bearer auth and a per-attempt `Idempotency-Key`; exact retries reuse the same key |
| Contract error table and Desktop error mapping | Keep normalized Desktop error codes aligned with `contracts/tomny-hosted-models-v1.md` |
| Schema and JSON fixtures | Use as the shared request/response and mock compatibility reference; fixture prices and balances are synthetic |

The Desktop implementation is maintained in the monorepo (currently under `packages/desktop/src/process/services/tomnyHostedModelSource.ts`, with its tests under `tests/unit/tomni-gateway/`). It must call Cloud over HTTP and must not import files from this repository. Cloud must not import Desktop source. When changing endpoint paths, payloads, error codes, or idempotency behavior, update the Cloud contract/schema/fixtures and coordinate the matching Desktop client and tests in the same reviewed change.

## Configuration, identity, and billing boundary

- `config/tomny-hosted-models.json` is the production catalog source. At the checkpoint it intentionally has `models: []`; no production model or rate is approved.
- The server uses a disabled provider adapter by default. Do not enable a provider or add credentials as part of extraction.
- Hosted invocation uses the authenticated Supabase account UUID and the existing TOM ledger. Do not trust an account ID supplied by Desktop.
- Migration `migrations/023_hosted_model_invocations.sql` depends on the existing credit-authority migration `014_credit_authority.sql`. It adds the account timestamp trigger and durable account-scoped invocation/idempotency records. Apply it only through the separately approved database migration lane and an authorized database owner.
- No production secrets belong in Git, this document, fixtures, or the extracted repository. Use `.env.example` as the variable-name reference; inject actual values only through the approved secret-management process.
- Reserve/settle/refund and replay behavior are contract-tested with mocks. They are not evidence of real TOM deduction or provider billing.

## Install, test, and build

Run commands from the standalone repository root (the former `cloud/` directory):

```sh
bun install --frozen-lockfile
bun run test
node --check src/server.mjs
```

`package.json` defines `test` as Node's built-in test runner over `test/*.test.mjs`. The Dockerfile uses Bun 1.3.9 only for the locked production-dependency stage and Node 22 for the runtime image. The API image must copy `config/` because `src/hosted-models.mjs` loads `config/tomny-hosted-models.json` during server startup. The production catalog must remain empty until a provider and rate are explicitly approved.

For a later isolated package verification, build the image and run the disposable-database tests only in the approved test environment. This preparation does not authorize a Docker build, live database connection, deployment, or public endpoint check tonight.

## Demo-only preparation

The demo catalog is kept in `config/tomny-hosted-models.demo.json`, wrapped with an explicit `demoOnly: true` marker and a visible synthetic-price notice. The server selects it only when the dedicated demo environment sets `TOMNY_DEMO_MODE=1`; the normal production path continues to load the empty `config/tomny-hosted-models.json`. Never set the demo flag on the production origin.

`tools/seed-demo-credit.mjs` delegates to the existing signed `mintVerifiedCredit` authority. It requires `--apply`, `TOMNY_DEMO_SEED_APPROVED=YES`, a dedicated demo database URL, account/run/amount inputs, an externally signed grant envelope and its public key file. It does not embed or generate a private key and does not directly update balances. The stable `demo-seed:<runId>` event/reference pair makes retries idempotent; an expired envelope may be reissued with the same signed claims. Unit tests use an in-memory ledger only. No database write is performed during preparation.

The scheduled demo milestones and evidence are in `tools/DEPLOY-CHECK.md` (D1–D4 on 08/12/2026). They are not authorization to deploy, seed, charge TOM, stop Desktop, or run the rehearsal before their scheduled approvals.

## 07/12/2026 extraction gate — 21:45 +07

- Source backup branch was re-fetched and verified at `eb13165887638504ef5883f16cf8091ee16f3e05` (`fix(cloud): include isolated migration guard helper`). The chain from `4efddb43a` through `c37ac2688` (274), `af7c20b0e` (Docker config context), `73f77a701` (migration guide), `438ccdf0e` (demo prep), `fd0597a81` (Bun lock alignment), `842caab88` (test helpers), and `eb1316588` (migration guard) is preserved on the remote backup branch.
- A detached clean checkout at `eb1316588` passed `bun install --frozen-lockfile` (138 packages), `bun run test` (318 passed, 3 skipped, 0 failed; 321 total), and syntax checks for the server, hosted-model module, and demo seed script. The three skipped cases require a PostgreSQL test database, which was not provisioned in this preparation window.
- The package currently has no `build` script. Its scripts are `start`, `worker`, `test`, `test:site`, and `migrate`. A Docker image build was deliberately not run because the 07/12 instruction explicitly prohibited a real Docker build in this window. Therefore the required isolated build gate is **NOT YET VERIFIED**.
- `git ls-remote https://github.com/VNDT1625/tomny-cloud.git` returned no refs at 21:45 +07. No subtree split was pushed and the target repository remains untouched/empty.
- Extraction decision: **HOLD** until a build method is explicitly approved (Docker build in an approved environment, or a defined non-Docker build command). Do not infer build success from unit tests or syntax checks. Re-run the clean checkout and verify `ls-remote` immediately before any first push.
- The monorepo worktree `main` now has a local mirror commit `c49a6317e84b3650968354cf531a3d961abe2176` for the nine hosted-model/ledger/contract files. It is not an ancestor of the backup branch; its selected file contents were compared with `eb1316588` and are identical. The canonical 274 commit remains `c37ac2688` on `backup/cloud-20261207`; the later backup commits remain intact. Do not merge the monorepo's 121 unrelated ahead commits into the Cloud backup or standalone repository.

## Extraction and verification procedure

1. Re-fetch `backup/cloud-20261207` and verify its remote hash includes checkpoint 274 and the reviewed Cloud-only follow-ups.
2. Run `git subtree split --prefix=cloud <reviewed-source-commit>` and record the resulting subtree commit.
3. Confirm `https://github.com/VNDT1625/tomny-cloud` is still empty. Push the split commit to `refs/heads/main` with a normal non-force push. If the repository is no longer empty or the push is not a fast-forward, stop and reconcile; never force-push.
4. Clone the standalone repository into a clean directory. Verify the root contains the former `cloud/` contents, `MIGRATION.md`, `package.json`, and `bun.lock`; verify no monorepo Desktop/Mobile paths were included.
5. Run the install, unit-test, and syntax-check commands above in the clean clone. Record exact exit codes and test counts. Do not infer success from the subtree push alone.
6. Verify `git ls-remote --heads https://github.com/VNDT1625/tomny-cloud.git main` matches the locally verified split commit, and separately verify the source backup branch still points to its expected commit.
7. Keep `TomniHubOS/cloud/` intact. Future synchronization back into the monorepo must be an explicit reviewed subtree operation targeting only `cloud/`; do not replace unrelated monorepo history or paths.

## Remaining acceptance after extraction

Standalone checkout and unit tests are not production acceptance. Still required on a separately scheduled pass: approved production catalog/rate, identity integration, authorized migration and rollback proof, real provider usage reporting, concurrent reservation safety, replay across process restart, real test-account balance before/after success and failure, deployment origin, and monitoring. These remain blocked until their own approvals and test windows are granted.

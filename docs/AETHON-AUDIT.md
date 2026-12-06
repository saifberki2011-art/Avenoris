# Aethon Agency OS — audit for the Avenoris port

**Audited revision:** `vendor/aethon` at `9a0fbc8` (`Update README.md`, default branch `main`).
**Method:** static source audit of the cloned repository. No application code was changed. Aethon was **not** executed: this host has Bun and Git but no Python, Docker, PostgreSQL or Redis, and the stack requires all four.
**Question:** which parts of Aethon are real, which are claims, what is unsafe, and what should be ported into a Cloudflare Workers + D1 + Workers AI Avenoris?

---

## 1. Executive verdict

Aethon is **not a demo frontend or a toy single-agent app**. It is a large, real FastAPI/React product with a genuine workflow executor, an agent runtime, approvals, files, memory, marketplace templates, a client portal and 315 backend test functions. Its MIT license makes reuse possible.

It is also **not a drop-in Avenoris foundation**:

- It is a **10-service Docker Compose stack** with PostgreSQL, Redis, Celery, Flower, Garage S3, Hocuspocus, Nginx, two FastAPI replicas and a React frontend (`docker-compose.yml:1-196`). It cannot run on Cloudflare Workers or any €0 serverless platform as-is.
- It has **no public Avenoris website, no customer login/workspace and no platform-owner Agency Center**. Its "client portal" is a read-only token page (`backend/api/clients.py:501-664`), not a tenant workspace.
- It contains **real cross-tenant security defects** (WebSocket channel subscription, global audit-log query, org-viewer authorization) and **fake-data paths** (demo executions, testing API) that directly conflict with the "real work, not simulated activity" requirement.
- Its Python image pulls **Torch, Chroma, sentence-transformers, Playwright and PyMuPDF** (`backend/requirements.txt:36-38,50-51,81`), which makes a free, low-memory deployment unrealistic.

**Recommendation:** keep Avenoris's existing Worker/D1 tenant and onboarding model. Port Aethon's **domain model and workflow/approval/memory concepts**, not its runtime. Fix the defects below in the port rather than reproducing them. The only realistic €0 production path is the Cloudflare-native Avenoris; the only plausible full-stack Aethon host is Oracle Always Free, with a card, capacity risk and a trimmed stack — not a guaranteed permanent free tier.

---

## 2. Architecture and dependency inventory

| Layer | Reality | Evidence |
|---|---|---|
| Backend | FastAPI + SQLAlchemy async + Alembic + Pydantic; ~63,560 Python LOC | `backend/Dockerfile:1-24`; `backend/requirements.txt:1-13`; `backend/database/db.py:1-62` |
| Frontend | React 18 + TypeScript + Vite 5 + Tailwind + Radix + ReactFlow + TipTap/Yjs | `frontend/package.json:1-70`; `frontend/Dockerfile:1-16` |
| Runtime | LangGraph `create_react_agent`, workflow graph executor, HITL approval waits, Celery/BackgroundTasks | `backend/runtime/agent_runner.py:2,205`; `backend/runtime/graph_builder.py:37,688`; `backend/runtime/workflow_engine.py:21` |
| Data | PostgreSQL 16, Redis 7, Chroma persistent vector store, Garage S3, local file fallback | `docker-compose.yml:119-196`; `backend/services/memory_service.py:17-30`; `backend/services/storage_service.py:48-62` |
| Scale/ops | 2 backend replicas, Nginx load balancer, Celery worker, Flower, Hocuspocus, health checks | `docker-compose.yml:4-118`; `docs/DEPLOYMENT.md:7-31` |
| Python | 3.11 only; pinned Torch 2.2.2, Chroma 0.4.24, sentence-transformers 2.7.0, Playwright 1.44, Docker SDK 7 | `backend/Dockerfile:1`; `backend/requirements.txt:36-38,50-51` |
| Testing | 53 backend test files / 315 test functions; 29 Playwright specs / 74 `test()` calls | `backend/tests/`; `frontend/e2e/` |
| License | MIT for Aethon itself | `LICENSE:1-3`; `README.md:396-398` |

### Scale of the codebase (static counts)

- Backend: **63,560** Python LOC across `backend/`.
- Frontend: **33,918** TypeScript/TSX LOC across `frontend/src/`.
- Backend tests: **53** files, **315** test functions.
- Browser tests: **29** spec files, **74** `test()` calls.
- Marketplace: **9** usable templates plus `base.py`/`__init__.py` (`backend/marketplace/templates/`), matching the README's "9 prebuilt" claim (`README.md:37`).

This is enough code that a "rewrite it all" approach is the wrong move. The port should be a **selective domain port**, not a line-by-line translation.

---

## 3. The twelve Avenoris capabilities: implemented, partial or missing

Status is about Aethon as it exists, not about what the README promises.

| # | Avenoris capability | Status | Evidence | What is actually there / what is missing |
|---|---|---|---|---|
| 1 | Public Avenoris website | **Missing** | `frontend/src/App.tsx:270-349` | Public routes are `login`, `register`, `invite`, `intake`, `portal`, `marketplace`, `marketplace/:slug`; the root is a protected dashboard. There is no Home/Services/How it works/Contact/Apply marketing site. |
| 2 | Private customer workspaces with strict tenant isolation | **Partial / different model** | `backend/auth/org_context.py:18-56`; `backend/api/clients.py:501-520` | Aethon isolates **agency organizations** (`org_id`), not customer-owned workspaces. A "client" is a record inside an agency; the client gets a read-only token portal, not a login. Tenant enforcement is generally present but see S1/S2/S3. |
| 3 | Private Agency Center for platform owners | **Missing** | `backend/api/agency_overview.py:29` | Agency overview is scoped by `get_org_context`; there is no cross-tenant platform-owner console. The first registrant gets global `admin` (`backend/api/auth.py:107-109`), but that is a bootstrap role, not an Agency Center. |
| 4 | Business knowledge and memory | **Partial / working** | `backend/runtime/agent_runner.py:1010-1124`; `backend/services/memory_service.py:17-110`; `backend/database/models.py:854,1649` | `ClientKnowledge`, `AgentMemoryEntry`, `OrgVariable`, `OrgFile` are injected into the system prompt. Vector memory uses Chroma + sentence-transformers per agent. Weakness: the Chroma collection has no `org_id` metadata; isolation depends on callers verifying the agent (`backend/api/memory.py:25-28`). Heavy local model, no D1 story. |
| 5 | Specialized AI agents | **Implemented** | `backend/database/models.py:18-64`; `backend/api/agents.py:338-343`; `backend/marketplace/templates/` | Persisted agents with role, persona, prompt, model, tools, memory config, contract and trust score. Nine marketplace templates. The model is real; the UI and runtime are substantial. |
| 6 | Intelligent agent orchestrator | **Implemented, partial reliability** | `backend/runtime/agent_runner.py:2,205`; `backend/runtime/graph_builder.py:550-692` | LangGraph ReAct agent plus a plan/execute/synthesize orchestrator and sequential/condition/parallel workflow execution. Complex and coupled to LangGraph; it has repeated recovery/stability caveats in `STABILITY_AUDIT.md:9-25`. |
| 7 | Real executable workflows | **Implemented** | `backend/runtime/workflow_engine.py:21-40`; `backend/runtime/graph_builder.py:37,688`; `backend/api/executions.py:1287-1343` | The run endpoint creates an `Execution`, enqueues Celery or falls back to `BackgroundTasks` (`backend/api/executions.py:1196-1210`), and the executor really calls agents/tools. This is the strongest part of Aethon to port conceptually. It is not serverless-friendly: in-process background tasks and Celery are both tied to long-lived Python. |
| 8 | Business integrations | **Partial** | `backend/api/integrations.py:472-603`; `backend/tools/` | Real Gmail and Slack OAuth start/callback, GitHub token tools, SMTP email, Google Docs/Sheets HTTP tools, Telegram. There is no broad connector catalog (no HubSpot/Calendar/Teams/WhatsApp in the tool tree). Credentials are encrypted, but with the JWT secret (S6). |
| 9 | Customer onboarding and configuration | **Implemented, but self-service** | `backend/api/onboarding.py:289-567`; `backend/api/auth.py:93-140` | Company identity, marketplace hire, first-run demo, intake forms and org invites exist. Registration **auto-creates an organization** and makes the first user global admin. This is the opposite of Avenoris's request → approval → invitation model and must not be ported. |
| 10 | Monitoring, task history, approvals, error handling | **Implemented, with integrity gaps** | `backend/api/executions.py`; `backend/api/approvals.py`; `backend/api/monitoring.py`; `backend/onboarding/demo_seeder.py:14-149` | Execution steps, live WebSocket monitoring, HITL approvals, retries/timeouts and stale-run cleanup are real. But onboarding seeds **fake completed executions** (S4), the testing API can create more fake runs (S5), and the audit endpoint is not tenant-scoped (S3). |
| 11 | Secure authentication and authorization | **Partial** | `backend/auth/security.py:1-65`; `backend/auth/org_context.py:18-74`; `backend/api/audit_logs.py:17-55` | JWT HS256, bcrypt, org membership resolution, owner/admin roles, rate limiting, security headers. Defects: org-viewer role is bypassed on domain mutations (S2), audit logs are global (S3), WebSocket tokens travel in the query string (S9), and the JWT secret doubles as the credential-encryption key (S6). |
| 12 | Persistent databases and storage | **Implemented, Docker-bound** | `docker-compose.yml:162-196`; `backend/services/storage_service.py`; `backend/api/files.py` | PostgreSQL, Redis, Garage S3, persistent volumes, file metadata and quotas. The local fallback is not durable across hosts. No D1/R2 adapter exists. |

**Summary:** Aethon genuinely implements 5, 6, 7, 9 and 12; partially implements 2, 4, 8, 10 and 11; and does not implement 1 or 3. For Avenoris, the missing 1 and 3 already exist in the current Avenoris repository, so the port should **keep them** and import Aethon's best 5/7/8/10 mechanics.

---

## 4. README claims vs. code

| Claim | Verdict | Evidence |
|---|---|---|
| "This repository is the full product, not a demo frontend" | **Mostly true, with a caveat** | The codebase is real (`README.md:32`), but onboarding deliberately creates fake execution history (`backend/onboarding/demo_seeder.py:14-149`), and the testing API creates fake runs/approvals (`backend/api/testing.py:117-375`). "Full product" is fair; "all activity is real" is not. |
| "9 prebuilt marketplace templates" | **True** | Nine template modules plus base/init in `backend/marketplace/templates/`; seeded by `backend/marketplace/seed.py:98-149`. |
| "Shared client memory across agents" | **True, narrowly** | `ClientKnowledge` is client-scoped and injected for any agent with an `execution_client_id` (`backend/runtime/agent_runner.py:1065-1081`). The vector "living memory" is per-agent (`backend/services/memory_service.py:62-110`). |
| "Public client intake forms that can trigger workflow runs" | **True** | `backend/api/intake.py:179-226` exposes a public GET/POST and creates a real `Execution` + background workflow run. |
| "White-label client portals" | **True, read-only** | Token-only portal at `backend/api/clients.py:501-664`; it returns activity previews, mission reports, files and agent summaries. It is not an authenticated workspace. |
| "Audit-friendly execution history, tool logging, and org isolation" | **Overstated** | Execution history and tool logging exist, but `/api/audit-logs` is not org-scoped (`backend/api/audit_logs.py:17-55`) and WebSocket channel subscriptions are not tenant-safe (S1). |
| "Approval flows for high-risk tool usage" | **True** | `PermissionEngine` returns `REQUIRES_APPROVAL`/`FORBIDDEN` and the runner waits for a decision (`backend/services/permission_engine.py:15-165`; `backend/runtime/agent_runner.py` approval path). |
| "Trust scores and permission engine support" | **True** | `AgentContract`, `AgentTrustScore`, `AgentApprovalRequest` (`backend/database/models.py:1501,1522,1552`); thresholds and fail-safe approval in `backend/services/permission_engine.py:54-165`. |
| "Live execution streaming" | **True when Redis/Celery are healthy** | WebSocket manager with Redis pub/sub and local fallback (`backend/services/websocket_manager.py`); the deployment doc requires Redis/Celery checks (`docs/DEPLOYMENT.md:134-141`). |
| "Collaborative document editing backed by Hocuspocus + Yjs" | **True but operationally heavy** | `docker-compose.yml:134-153`; `backend/requirements.txt` includes `y-py`; frontend uses TipTap collaboration packages. No free serverless equivalent. |

---

## 5. Security and tenancy findings

These are the findings that matter for Avenoris. Severity is my assessment for a multi-tenant SaaS, not Aethon's own rating.

### S1 — Critical: any org member can subscribe to another org's realtime channel

`backend/api/monitoring.py:59-75` validates only channels that start with `execution:`. Any other channel name is passed to `subscribe_to_channel` without an organization check. `backend/services/websocket_manager.py:229-239` sends channel messages directly to every subscriber and **does not call `_should_deliver`** (the org check used for non-channel broadcasts at `:253-260`).

Impact: an authenticated member of org A can send:

```json
{"action":"subscribe","channel":"org:<org B id>"}
```

and receive events broadcast to `org:<org B id>` — including agent output previews and execution details from `backend/runtime/graph_builder.py` and `backend/api/executions.py:1074-1165`. This is a direct cross-tenant data leak. The only WebSocket tests check invalid/expired tokens (`backend/tests/test_security.py:697-725`); there is no cross-org subscription test.

**Port rule:** never accept an arbitrary channel string. Use a server-issued room ID bound to the session's `business_id`, verify membership on every join, and route through a Durable Object that checks the tenant claim.

### S2 — High: the organization `viewer` role is ignored by domain mutations

Aethon has two role systems:

- global `UserRole` = `admin` / `editor` / `viewer` (`backend/database/models.py:77-80`);
- per-organization `OrgMemberRole` = `owner` / `admin` / `member` / `viewer` (`backend/database/models.py:213-217`).

`require_editor` checks only the **global** role (`backend/auth/dependencies.py:108-114`). New users default to global `editor` (`backend/database/models.py:783`), and accepting an invite only creates an `OrgMember` with the invited org role (`backend/api/organizations.py:394-426`); it does not demote the global role. Therefore an invited `OrgMemberRole.viewer` can still call `POST /api/agents` (`backend/api/agents.py:338-343`), `POST /api/workflows` (`backend/api/workflows.py:368-375`), client mutations, file mutations and the rest of the `require_editor` surface.

The existing test `test_vertical_privilege_escalation` creates a **global** `UserRole.viewer` (`backend/tests/test_security.py:360-415`), so it passes without exercising the org-viewer case. This is a real authorization hole, not a test gap only.

**Port rule:** authorize against the session's active membership role and permission set, never a global account role. Make `viewer` read-only for every tenant mutation.

### S3 — High: the audit-log endpoint is global, not tenant-scoped

`backend/api/audit_logs.py:17-55` requires the global `admin` role but accepts an arbitrary `org_id` query parameter and returns matching rows. It does not depend on `get_org_context` and does not force `org_id` to the caller's organization. The first registered user is global admin (`backend/api/auth.py:107-109`), so on any deployment with more than one organization that account can read every tenant's audit records, including IP address, user agent and action details.

There is no test for `/api/audit-logs` in `backend/tests/` (grep found none). This directly contradicts the README's "org isolation" claim (`README.md:47`).

**Port rule:** audit queries are always filtered by `business_id` from the session; platform-owner audit aggregation is a separate, explicitly gated endpoint with its own tests.

### S4 — High (product integrity): fake executions are shown as real completed work

`backend/onboarding/demo_seeder.py:14-149` inserts two completed executions with fabricated tool logs and report text, marked `is_demo=True` at `:149`. It is called automatically from onboarding completion and skip when the org has no executions (`backend/api/onboarding.py:529-536,561-567`).

The API response model does **not** expose `is_demo` (`backend/api/executions.py:97-128`), and the frontend never reads it (grep for `is_demo` finds only backend/model/migration references). A new customer therefore sees a completed "Market Intelligence Report" and a completed "Competitor Pricing Summary" that were never executed.

This is exactly the failure mode the Avenoris brief forbids: "Agents must be able to perform actual work, not just display fake activity or simulated results."

**Port rule:** delete demo seeding; if sample content is ever needed, store it separately, label it in every API and UI surface, and never mix it into execution history.

### S5 — Medium/high: the testing API is enabled in the documented Docker stack

`backend/api/testing.py:105-114` enables the E2E fixtures when `ENABLE_TESTING_API` is true outside production. The endpoints create executions, override statuses, create approvals and missions (`:117-375`); they depend on `get_current_user` + `get_org_context`, not `require_editor`, so any authenticated member of an organization can use them. `docker-compose.yml:18,53` sets `ENABLE_TESTING_API: "true"` for both backends, and `.env.example:15` defaults `ENVIRONMENT=development`. The documented `docker compose up` therefore exposes a way for any member to fabricate "completed" work and approvals.

**Port rule:** no testing/mutation fixture endpoints in any Avenoris environment. Tests should use a separate in-process harness, not production routes.

### S6 — Medium: the JWT signing secret is also the credential-encryption key

`backend/services/integration_crypto.py:9-13` derives the Fernet key from `settings.jwt_secret_key`. Consequences:

- rotating the JWT secret makes every stored Gmail/Slack/GitHub credential undecryptable;
- a JWT-secret leak also decrypts stored provider tokens;
- there is no key versioning or KMS separation.

**Port rule:** separate `SESSION_SIGNING_KEY` from `INTEGRATION_ENCRYPTION_KEY`; use Worker secrets, key versioning and re-encryption on rotation.

### S7 — Medium: Docker socket is mounted into both backends

`docker-compose.yml:25,60` mounts `/var/run/docker.sock` into the application containers so the code executor can start sandbox containers. The executor itself is well hardened (`backend/tools/implementations/code_executor.py:150-170`: no network, read-only root, `cap_drop: ALL`, memory/CPU limits), but the socket gives the backend host-level Docker control. An application compromise becomes a host compromise.

**Port rule:** never expose Docker or a container socket from the Avenoris Worker. Code execution requires a separate sandbox service (Cloudflare Sandbox/Containers or a dedicated VM) and is not part of a €0 Workers deployment.

### S8 — Medium: vector memory is not tenant-partitioned at the store layer

`MemoryService` creates one Chroma collection (`backend/services/memory_service.py:17-26`) and filters only by `agent_id` (`:62-110`). The HTTP API verifies that the agent belongs to the caller's org before calling the service (`backend/api/memory.py:25-28`), so the current API path is scoped. But the vector store itself has no `org_id` metadata and no collection-per-tenant boundary; a future caller, a bug, or an agent-ID collision can cross tenants. Defense in depth is missing.

**Port rule:** store `business_id` on every memory row and filter on it; in D1 use a composite key and an index; in Vectorize use tenant metadata and a server-side filter, never a client-supplied one.

### S9 — Medium: access tokens in WebSocket query strings

`backend/api/monitoring.py:22` takes the JWT from `?token=`. Query strings are routinely captured by proxies, access logs and browser history. A long-lived access token in a URL is a credential leak waiting to happen.

**Port rule:** issue a single-use, short-lived WebSocket ticket from an authenticated POST, or use a subprotocol/header; never put a session or access token in a URL.

### S10 — Medium: public self-registration + first-user global admin

`backend/api/auth.py:93-140` lets anyone create an account; the first account becomes global `admin` (`:107-109`) and every account gets an organization. This is reasonable for a self-hosted single-agency install, but it is incompatible with Avenoris's gated onboarding and dangerous on a public multi-tenant deployment: the first registrant owns the platform's admin role.

**Port rule:** keep Avenoris's request → platform-owner approval → single-use invitation flow. Do not port self-service tenant creation or first-user admin bootstrapping.

### Lower-priority observations

- API-key authentication verifies bcrypt against every active key (`backend/auth/dependencies.py:39-51`), which is O(keys) expensive per request; use a keyed hash/index instead.
- `check_plan_limit` is a no-op (`backend/auth/org_context.py:77-78`), so "unlimited" is true but there is no abuse ceiling.
- CORS allows credentials with configured origins (`backend/main.py:311`); keep the allowlist exact and never `*`.
- Client portal tokens are 32-byte URL-safe values and disabled tokens return 404 (`backend/api/clients.py:501-514,683-712`); the portal response redacts system prompts but includes full mission reports and file downloads. Treat every portal field as public and review it before sharing.

---

## 6. Tests: coverage, runnability and blind spots

### What exists

- **315** backend test functions across **53** files.
- **74** Playwright `test()` calls across **29** spec files.
- Security-focused tests for JWT forgery/algorithm confusion, org-header spoofing, SQL injection, XSS storage, Docker network/memory/FS isolation, rate limits and the testing API (`backend/tests/test_security.py`).
- Org-scoping tests for agents, executions, analytics and storage metrics (`backend/tests/test_org_scoping.py`).

### Can they run without Docker/Postgres/Redis?

**Mostly yes for the API tests, with caveats.**

`backend/tests/conftest.py:18` uses `sqlite+aiosqlite:///:memory:`; the `db_engine` fixture creates all tables with `Base.metadata.create_all` (`:48-61`); `get_db` is overridden (`:78-83`); the rate limiter is disabled (`:85-87`); and the scheduler is replaced by `DummyScheduler` (`:21-43`). CI starts PostgreSQL and Redis services (`.github/workflows/test.yml:13-37`) and runs migrations against Postgres (`:61-67`), but the smoke test itself sets SQLite (`:82-86`). Several OAuth/HITL tests monkeypatch Redis (`backend/tests/test_integrations_oauth.py:70-71`; `backend/tests/test_integration.py:102-110`).

So the suite is **designed** to avoid Docker/Postgres for most tests. It still needs the full Python dependency set to import the app — including `torch`, `chromadb`, `sentence-transformers`, `playwright` and `docker` (`backend/requirements.txt:36-38,50-51`). That is a multi-GB install and a Python 3.11 environment; it cannot be validated on this host (no Python/Docker installed).

### What CI actually runs

CI runs **four** backend test files (`test_agents.py`, `test_agents_api.py`, `test_auth.py`, `test_security.py`) and the frontend build; it does **not** run the other 49 test files or any Playwright spec (`.github/workflows/test.yml:69-89`). The `pytest.ini` has a 70% coverage gate (`backend/pytest.ini:9`), but CI passes `--cov-fail-under=0` (`test.yml:81`), overriding it.

### Blind spots that matter

- No test for `/api/audit-logs` cross-tenant access.
- No test for WebSocket `org:`/arbitrary channel subscription.
- No test for `OrgMemberRole.viewer` combined with the default global `editor` role.
- No test that demo executions are labelled or excluded from customer views.
- No test for the default Docker Compose enabling the testing API.
- E2E specs require a running full stack with seeded users; there is no free, reproducible hosted target for them.

**Verdict:** the tests are a useful asset and several security scenarios are genuinely covered, but the suite does not prove the tenancy claims. Do not cite "315 tests" as proof of production readiness.

---

## 7. Licensing

- Aethon itself is **MIT** (`LICENSE:1-3`), so its code can be reused, modified and hosted commercially with attribution.
- The repository's `NOTICE` file only says "Copyright 2026 AETHON contributors"; it does **not** enumerate third-party licenses.
- **PyMuPDF 1.24.9** (`backend/requirements.txt:81`) is dual-licensed **AGPL-3.0 or Artifex commercial**. PyMuPDF's own licensing page states that SaaS/hosted use needs a commercial license to avoid AGPL source-disclosure obligations (PyPI metadata: "GNU AFFERO GPL 3.0"; <https://pymupdf.io/licensing>). This is a real licensing risk for a closed Avenoris SaaS.
- The rest of the immediate stack is broadly permissive (FastAPI/MIT, SQLAlchemy/MIT, LangChain/MIT, LangGraph/MIT, Chroma/Apache-2.0, Torch/BSD, sentence-transformers/Apache-2.0, Playwright/Apache-2.0, Docker SDK/Apache-2.0), but each dependency still needs a NOTICE/attribution review before distribution.
- **Action:** either buy an Artifex license, replace PyMuPDF with a permissive PDF library, or isolate PDF parsing as an optional non-shipped tool. Do not ship PyMuPDF in a proprietary hosted Avenoris without legal review.

---

## 8. €0 hosting: what is actually possible

### The full Aethon stack cannot be free-and-permanent in any guaranteed way

It needs **10 always-on services**, persistent Postgres and Redis volumes, a Celery worker, a Docker socket for code execution, a Chroma disk with Torch/sentence-transformers, Garage object storage and a Hocuspocus WebSocket service (`docker-compose.yml:1-196`). That is a small VPS, not a serverless app.

| Option | Real 2026 terms | Can it host Aethon? |
|---|---|---|
| **Oracle Cloud Always Free** | 2 AMD micro VMs (1 GB each) or 2 Arm OCPUs / 12 GB total, 200 GB block storage, home region only; payment method required in practice; capacity errors are common; idle instances can be reclaimed (<https://docs.oracle.com/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm>) | **Only plausible full-stack candidate**, and only trimmed: one backend, one worker, Postgres, Redis, local storage; drop Flower, Garage, Hocuspocus, Nginx, the second backend. 12 GB is tight with Torch/Chroma. Not guaranteed, not no-card, not "production for life". |
| **Render Free** | Free web services + free Postgres/Key Value; 750 instance-hours/month; idle web services spin down; no free always-on background worker (<https://render.com/docs/free>) | **No** for Celery/Chroma/WebSocket collaboration. Suitable for a static site or a demo web process, not the stack. |
| **Fly.io Free** | $5 of usage/month with a card; up to 3 Machines; cheapest always-on 256 MB Machine is $2.19/30 days; no-card credit is $1 for 7 days (<https://fly.io/docs/about/free-plan>; <https://fly.io/pricing>) | **No** for 10 services. Maybe one small API + managed Postgres, no Redis/Celery/Chroma. |
| **Cloudflare Workers Free** | 100,000 requests/day, 10 ms CPU/invocation, 128 MB memory, 64 env vars (<https://developers.cloudflare.com/workers/platform/limits>); D1/R2/Queues/Workers AI have free allowances | **No** for Python/FastAPI/Docker/Redis/Celery. **Yes** for a Workers-native Avenoris rewrite — the current Avenoris architecture. |

### Honest conclusion

- **Best €0 development setup:** run Aethon locally with Docker Compose on a development machine, or run only the React frontend against a mocked API. This is development, not hosting; the brief explicitly does not want Aethon permanently on the laptop.
- **Best €0 production setup:** **do not run Aethon's stack.** Build Avenoris on Cloudflare Workers + D1 + R2 + Queues + Workers AI + Durable Objects. That is the only architecture here with a real free tier, no card, no sleeping container and no Docker socket.
- **If the Aethon stack must run for €0:** Oracle Always Free is the only candidate, and it is a *best-effort* free VM with a card, capacity risk, idle reclamation and a trimmed service list. Do not promise "permanent free production" on it.
- **AI inference:** Aethon requires an OpenAI/Anthropic/Groq/Ollama key (`backend/config.py:13-24`; `docs/DEPLOYMENT.md:34-47`). Groq's free tier is rate-limited; Cloudflare Workers AI has a free allowance and is the natural fit for the rewrite. No paid trial should be activated.

---

## 9. Port map: Aethon → Cloudflare Workers + D1 + Workers AI

The target is the existing Avenoris Worker, not a new stack. Keep Avenoris's public site, gated onboarding, sessions, CSRF, `__Host-` cookies and Agency Center; port Aethon's domain mechanics.

### P0 — security and product-integrity gates (before any feature port)

1. **Tenant identity is always server-derived.** `business_id` comes from `sessions.active_business_id`; never from a header, body or URL. Aethon's `X-Org-Id` is acceptable only because `get_org_context` verifies membership (`backend/auth/org_context.py:18-56`); Avenoris should not introduce a client-supplied tenant header at all.
2. **Authorize by membership role, not global account role.** Port `owner/admin/member/viewer` semantics but enforce them on every mutation. A viewer must be read-only for agents, workflows, files, clients, integrations and executions.
3. **Realtime rooms are tenant-bound.** Use a Durable Object per business or a room ticket that embeds `business_id`; reject arbitrary channel names. Do not port `execution:`/`org:` string subscriptions.
4. **Audit queries are tenant-scoped.** Every row carries `business_id`; the platform-owner view is a separate endpoint. Log agent/tool actions, approvals, integration changes and admin actions.
5. **No demo or testing data paths.** Delete `demo_seeder` and `testing.py` equivalents. If sample data is needed for onboarding, mark it `source='sample'` and exclude it from execution counts, approvals and customer-visible history.
6. **Secrets are separated.** Session signing key ≠ integration encryption key; use Worker secrets and versioned encryption. Never derive one from the other.
7. **No Docker socket or arbitrary code execution in the Worker.** Use a dedicated sandbox only if the budget later allows it; otherwise omit code execution and say so.

### P1 — core domain port (the real Avenoris differentiator)

8. **D1 schema.** Add tenant-scoped tables:
   - `agents` (config, role, prompt, model, tools, enabled)
   - `agent_contracts` / `agent_trust` (permissions, trust score, autonomy)
   - `workflows` (definition JSON: nodes, edges, input schema, execution mode)
   - `workflow_runs` (status, input, output, error, tokens, cost, timestamps)
   - `workflow_steps` (run id, node id, agent id, type, content, tool input/output, success, duration)
   - `approval_requests` (run id, step id, risk, status, decided_by, decided_at, expires_at)
   - `knowledge_entries` (client/business scope, content, source, confidence)
   - `memory_entries` (agent/business scope, content, kind, pinned)
   - `files` (R2 key, size, type, status, client)
   - `integrations` (provider, status, encrypted token reference)
   - `audit_log` (business id, actor, action, target, metadata)
9. **Workflow executor.** Port the node vocabulary from `backend/runtime/graph_builder.py` (agent, condition, parallel_group, approval) into a deterministic Worker executor. Persist a cursor per run, cap steps/time/tokens, and resume after approval by re-reading the cursor. Use Workers AI for each agent node; do not port LangGraph.
10. **Business memory.** Port `ClientKnowledge` + `AgentMemoryEntry` + `OrgVariable` semantics into D1. Inject a bounded top-k block into the system prompt. Use D1 FTS5 for keyword retrieval; add Vectorize + Workers AI embeddings only when the free quota supports it. Never copy Chroma/sentence-transformers.
11. **Approvals and trust.** Port the `PermissionEngine` policy table (`backend/services/permission_engine.py:32-165`): always-forbidden actions, always-approval actions, tool trust thresholds, contract allow/deny lists, fail-closed on error. Store decisions in D1 and resume the run.
12. **Files and deliverables.** Use R2 with signed, short-lived URLs; metadata and quotas in D1; no public bucket. Port the "approved output" concept, not Garage.
13. **Monitoring.** Write every step to D1; stream with SSE or a Durable Object WebSocket. No Redis pub/sub. Add run cancellation, timeout and stale-run cleanup via Cron Triggers.
14. **Marketplace templates.** Convert the nine Aethon templates into JSON/TS constants with explicit input schemas; install atomically into D1 (agent + workflow + contract). Do not execute arbitrary template code.

### P2 — integrations and polish

15. **Integrations.** Start with Gmail and Slack OAuth using `fetch`, encrypted tokens and CSRF-safe state. Add GitHub via a fine-grained token. Use Queues/Cron for webhooks and scheduled runs. Do not port SMTP or local Playwright.
16. **Client portal.** Keep Avenoris's authenticated customer workspace as the primary customer surface. If a shareable portal is added, make it read-only, token-scoped, expiring and explicitly redacted; do not reuse Aethon's "full mission report + all files" payload without review (`backend/api/clients.py:642-664`).
17. **Analytics/evals.** Derive metrics from D1 runs/steps; no Prometheus/Flower. Store eval cases and scores as D1 rows.
18. **AI controls.** Keep a model allowlist, per-tenant rate limits, token/cost accounting, timeout and output caps. Workers AI free quota is the budget boundary; a provider key must never enter the browser.

### What **not** to port

| Do not port | Why |
|---|---|
| FastAPI, SQLAlchemy, Alembic | No Python runtime on Workers; D1 replaces it. |
| PostgreSQL, Redis, Celery, Flower | No always-on containers; D1 + Queues/Cron replace them. |
| Chroma, sentence-transformers, Torch | Multi-GB dependency; D1 FTS5/Vectorize replace them. |
| Hocuspocus/Yjs, Garage, Nginx | Extra services with no free serverless equivalent; R2 and a Durable Object editor are the alternatives. |
| Docker socket and code executor | Host-level risk and impossible on Workers. |
| `demo_seeder.py`, `testing.py` | Fake execution/approval paths conflict with the product requirement. |
| JWT-in-query WebSocket auth | Credential leakage; use a short-lived ticket. |
| Self-registration/first-user admin | Conflicts with gated Avenoris onboarding. |

---

## 10. Recommended target shape for Avenoris

```text
Public website (existing Avenoris)
  → application request (D1, inert)
  → platform-owner review (Agency Center)
  → approval + single-use invitation
  → customer owner account + active tenant

Customer workspace (existing Avenoris shell)
  ├─ Mission control / agents (D1, Workers AI)
  ├─ Workflows (D1 definition + run + steps)
  ├─ Knowledge & memory (D1 FTS5, optional Vectorize)
  ├─ Approvals / trust (D1 + policy table)
  ├─ Files (R2 + signed URLs)
  ├─ Integrations (Gmail/Slack/GitHub, encrypted tokens)
  └─ Monitoring / audit (D1, tenant-scoped)

Platform Agency Center (existing Avenoris)
  ├─ Requests / approvals / invitations
  ├─ Tenants / agents / runs (audited, read-only by default)
  └─ Platform audit (explicit platform-owner scope)
```

The current Avenoris repository already has the outer shell, onboarding, tenant sessions and Agency Center. The highest-value work is therefore **inside the workspace**: a real workflow executor, persistent knowledge/memory, approvals/trust and tenant-scoped monitoring, all built on D1/R2/Workers AI. That is a smaller, safer and genuinely verifiable port than trying to run Aethon's Docker stack for €0.

---

## 11. Verification gaps for this audit

- No dynamic execution: this host has no Python 3.11, Docker, PostgreSQL or Redis. The audit is static; runtime behavior is inferred from code and tests.
- The 315 backend tests and 74 browser tests were not run. CI only runs four backend files and a frontend build (`.github/workflows/test.yml:69-89`), so "all tests pass" is not established by the repository's own CI.
- No load, penetration or browser test was performed against a running Aethon instance.
- Hosting prices and free-tier terms were checked against the linked 2026 documentation; they can change. Oracle capacity/idle reclamation and Fly/Render limits are operational risks, not guarantees.
- PyMuPDF licensing needs legal review; this document is not legal advice.

**Bottom line:** Aethon is a credible source of domain design and code patterns, not a free-hostable Avenoris runtime. Port its workflow/approval/memory model into the existing Cloudflare-native Avenoris, fix the tenancy and fake-data defects, and keep the current gated onboarding and customer/Agency surfaces.

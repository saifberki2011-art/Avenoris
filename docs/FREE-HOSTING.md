# €0 hosting: what is actually possible

Checked 6 December 2026. No paid service, trial or resource was activated.

## The constraint

Aethon's Docker Compose stack needs ten always-on services: two FastAPI
backends, Nginx, Celery, Flower, Garage object storage, Hocuspocus, a React
frontend, PostgreSQL and Redis, plus a Docker socket for code execution and a
Chroma/Torch memory directory. That is a small VPS, not a serverless app.

There is **no guaranteed €0/month, no-card, always-on host for that exact stack**.
Any claim otherwise hides one of: a card requirement, a trial expiry, sleep,
capacity risk or a service that is not actually free.

## Options and real limits

| Option | Real free terms | Fits Aethon? |
| --- | --- | --- |
| **Oracle Cloud Always Free** | 2 AMD micro VMs (1 GB each) or 2 Arm OCPUs / 12 GB total, 200 GB block storage, 20 GB object storage, 10 TB egress. Card verification (typically a reversible $1 hold). Idle VMs may be reclaimed; A1 capacity is not guaranteed. | **Only plausible full-stack host**, and only trimmed: one backend, one Celery worker, Postgres, Redis, local storage. Drop the second backend, Flower, Garage, Hocuspocus and Nginx. Not no-card, not guaranteed. |
| **Cloudflare Workers Free** | 100,000 requests/day, 10 ms CPU/invocation, 128 MB memory; D1 5 GB / 5M reads/day; Queues 10,000 operations/day; Workers AI 10,000 neurons/day. No Linux container. R2 needs a payment method. | **No** for FastAPI/Celery/Postgres. **Yes** for the Workers-native Avenoris code in this repository. |
| **Render Free** | One web service, 0.1 CPU / 512 MB, 750 instance-hours/month, sleeps after 15 minutes. Free Postgres **expires after 30 days**. Free Key Value is in-memory. No free background worker. | Web/WebSocket demo only; no Celery, no durable Redis, Postgres is not permanent. |
| **Neon Free** | 1 GB Postgres/project, 100 CU-hours/month, scale-to-zero after 5 minutes, 5 GB object storage per project. No card. | Good Postgres/object-storage layer, not an app host or Redis. |
| **Upstash Free** | 250 MB Redis, 500,000 commands/month, no card. | Redis broker/cache only; 500k commands is tight for a 24/7 Celery worker. |
| **Railway Free** | $5 usage/month, 1 project / 3 services, services sleep after 5–10 minutes without outbound traffic. No card. | Web + Postgres + Redis consumes the allowance; a separate Celery worker is a fourth service. Not dependable always-on. |
| **Fly.io Free** | $5/month plan with a card; cheapest always-on 256 MB Machine is $2.19/30 days; no-card credit is $1 for 7 days. Spills to pay-as-you-go. | Not strict €0. |
| **Koyeb Free** | 512 MB / 0.1 vCPU, one web service, sleeps after 1 hour. Card requirement is contradictory across official pages; no Worker Services or volumes. | No Celery/Redis/Postgres. |
| **Hugging Face Spaces** | Static Spaces free. Docker/Gradio compute now requires a paid plan; free ZeroGPU is Gradio-only and ~5 minutes/day. | No. |
| **Supabase Free** | 500 MB Postgres, 1 GB storage, pauses after 7 days of low activity. | Database/storage add-on, not a host; no Redis/Celery. |

## Recommendation

### For this repository (already built)

Keep the **Cloudflare Workers-native Avenoris**: Worker + D1 + Workers AI, with
static assets served on the same origin. It has a real recurring free allowance,
no sleeping container and no card for the core services. It does not run
Aethon's Python/FastAPI/Celery stack; the Aethon mechanics were ported instead
(see `docs/AETHON-AUDIT.md`).

### If Aethon's exact stack must run

Use **one Oracle Cloud Always Free Arm VM** (2 OCPU / 12 GB if available) and a
trimmed Compose file: Caddy/Nginx, one FastAPI process, one Celery worker,
Postgres, Redis, local/S3-compatible storage. Accept that:

- a card is required for verification;
- A1 capacity can be unavailable in a region;
- idle resources may be reclaimed;
- there is no managed backup, SLA or guaranteed permanence;
- AI inference needs a provider key or slow CPU inference.

That is a best-effort development/demo host, not free production.

### Zero-card fallback

Render Free (FastAPI + WebSockets) + Neon Free (Postgres) + Upstash Free
(Redis) + Cloudflare Workers AI, replacing Celery with in-process background
tasks. This is genuinely €0 and card-free, but it sleeps, has no durable Celery
worker, and is not always-on.

## What is impossible at €0

1. Always-on + full Celery stack + no card + fully managed.
2. A free managed Celery worker.
3. Free always-on managed Postgres (Render expires; Supabase pauses; Neon scales to zero).
4. Free durable Redis for a busy 24/7 queue.
5. Free GPU inference beyond a small daily quota.
6. Free object storage at meaningful scale without a payment method.

No production deployment was performed from this workspace.

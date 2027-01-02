# Persistence, Durability & Scaling Playbook

## 1. Built-In Durability & Scaling Architecture
- **Unified Authoritative Cloud Mirror (`src/ops/durable/persistenceTopology.ts`):**
  - Controlled explicitly via `OPS_DURABLE_BACKEND=auto|supabase|firestore|file|none` (default `auto`: Supabase PostgreSQL + Storage → Firestore + Cloud Storage → external `OPS_DURABLE_DIR` disk).
  - If both Supabase and Firestore credentials are present under `auto`, Supabase is chosen as the single authoritative cloud mirror and Operations Center surfaces a warning recommending you pin `OPS_DURABLE_BACKEND` explicitly to eliminate split-brain ambiguity.
- **Zero-Data-Loss Graceful Shutdown & Health Draining (`server.ts`, `src/ops/health.ts`):**
  - On `SIGTERM` / `SIGINT` / `SIGHUP` / `SIGUSR2`, `/health`, `/healthz`, and `/api/health` immediately return **HTTP `503`** (`{ status: "draining" }`) with `Cache-Control: no-store` so load balancers stop routing new traffic immediately.
  - Before exiting, the server synchronously flushes atomic local JSON (`durableStore.ts`), closes idle HTTP and SSE connections, stops periodic durable timers, and **awaits** in-flight image uploads, queued Supabase writes, and a final cloud mirror push (bounded by a hard 4s deadline).
- **Order Cloud Durability Hold (`src/server/orderCloudHold.ts`):**
  - On non-Supabase backups (Firestore or external disk mirror), customer orders and staff status changes hold the HTTP confirmation briefly until the cloud mirror confirms receipt (bounded by `ORDER_CLOUD_WAIT_SECONDS`, default `4s`), closing the restart window on container hosts.
  - When **Supabase PostgreSQL** is configured, `POST /api/orders` commits transactionally via `checkoutQueue` RPCs (`rpc_place_customer_order`, `rpc_customer_edit_or_cancel_order`, `rpc_staff_update_orders`) and **automatically bypasses** the redundant mirror hold and per-request orders-list scan for zero added latency.
- **High-Concurrency Storefront Delivery:**
  - Product photos are normalized to square JPEGs/WebP on upload and served with a 1-year immutable cache + CDN compatibility.
  - Gzip compression (`src/server/compress.ts`), fingerprint-verified catalog delta caching (`gv` + `gh`), and role-bucketed SSE (`realtimeHub.ts`, up to 25,000 concurrent connections per instance) keep memory and bandwidth flat.
  - Atomic writes (`tmp` → `fsync` → `.bak` → rename) and daily snapshots protect local disk state (`src/storage/durableStore.ts`).

## 2. Hosting Configuration (Cloud Run / VPS)
1. **Single-Writer Cloud Run Topology (Recommended up to ~10k concurrent shoppers / 1,000-order flash sales):**
   - Pin **`min-instances=1, max-instances=1`** with at least **2 vCPU / 2–4 GB RAM** so in-memory SSE streams, rate limits, and local disk cache remain strictly single-writer while **Supabase PostgreSQL** (Pro / Small+ compute tier with connection pooling) handles transactional checkout bursts.
   - Set **`SESSION_SECRET`** (64-hex) and **`CREDENTIAL_ENCRYPTION_KEY`** (64-hex) in Secrets so signed-in sessions and encrypted mail credentials remain valid across container restarts.
   - Set **`OPS_DURABLE_BACKEND=supabase`** explicitly when deploying for high-concurrency order bursts.
   - Optional flash-sale checkout tuning: `CHECKOUT_MAX_CONCURRENT=35`, `CHECKOUT_MAX_QUEUE=2500`, `CHECKOUT_QUEUE_WAIT_MS=25000`.
2. **VPS / Persistent Disk Deployment:**
   - Set `DATA_DIR` to a mounted persistent volume, and optionally set `OPS_DURABLE_DIR` to a **separate** external backup volume (never nested inside `DATA_DIR`).
3. **CDN for Photos & Static Assets:**
   - Place Cloudflare (or Cloud CDN) in front of your custom `APP_URL` domain so `/api/img/*` and hashed `/assets/*` bundles serve directly from edge caches.
4. **Horizontal Multi-Instance Scaling (Beyond 10k concurrent users):**
   - If traffic grows past a single Node.js instance, add a shared Redis pub/sub adapter behind `src/server/realtimeHub.ts` and move `src/server/sessionPersistence.ts` + `volatileState.ts` lookups to PostgreSQL/Redis before increasing `max-instances > 1`.

## 3. Verification & Load Testing
- **Core & Persistence Regression Shield:** `npm test` (runs all 12 automated suites including `test_persistence_topology.ts`).
- **Load Test (on a staging instance only):**
  `node scripts/loadtest.mjs https://your-staging-url 500 60`
  Target: `< 1%` error rate and `p95 < 1.5 s`.

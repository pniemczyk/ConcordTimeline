# Blue Timeline Processor

A working implementation of **deterministic multi-timeline Blue document processing**.

---

## What This Solves

Blue documents are executable documents with state, contracts, channels, and operations. In MyOS, operations are appended as entries to append-only timelines owned by different accounts. A **session** reads those timelines and applies operations through a deterministic processor to produce document state transitions and **epochs**.

The core guarantee this system provides:

> **Two independent sessions that start from the same Blue document snapshot and read the same timeline entries will always converge to byte-identical document state**, regardless of when each session processes or how large their epoch batches are.

---

## Architecture

```
Client / Dashboard UI (Tailwind CSS)
          │  HTTP
          ▼
Fastify API (Node.js + TypeScript)
    ├── POST /timelines/:id/entries     → append-only write with ownership check
    ├── POST /sessions/:id/process      → deterministic epoch advance
    ├── GET  /documents/:id/convergence → proof of convergence across sessions
    └── GET  /diagnostics               → session/timeline health
          │
          ▼
PostgreSQL 17 (single source of truth)
    ├── timeline_entries     (append-only, hash-chained, owner-enforced)
    ├── sessions             (state snapshot, frontier, version lock)
    ├── session_epochs       (immutable epoch history)
    └── session_epoch_entries (idempotency log — PK prevents double-apply)
```

**Single-database design** — no EventStoreDB, no Redis, no Kafka. Every critical operation (timeline append, epoch commit, idempotency check) happens in one PostgreSQL transaction. There is no partial-failure split-brain to heal.

---

## Key Design Decisions

### 1. Deterministic Multi-Timeline Ordering (three-tier sort)

Entries from multiple timelines are merged in a deterministic order that any session will reproduce:

1. **Causal tier** — topological sort respecting `dependencies.observed_heads` entries. If entry B declares it saw Alice seq=5, B is applied after Alice:5, even if Alice's `timeline_id` sorts after Bob's alphabetically.
2. **Channel priority** — the Blue document defines a canonical channel order (e.g., `alice-channel` priority=10, `bob-channel` priority=20). Lower priority is processed first.
3. **Stable tiebreaker** — `(timeline_id ASC, seq ASC, entry_hash ASC)`. All values are deterministic content, no wall-clock, no arrival order.

```typescript
// src/domain/deterministicOrder.ts
deterministicSort(candidates)
// → topological sort → channel_priority → (timeline_id, seq, entry_hash)
```

### 2. Epoch Model

An **epoch** is one atomic processing batch. It records:
- `frontier_before` / `frontier_after` — `{ timeline_id → last applied seq }`
- `ordered_entry_hashes[]` — the canonical ordered list (replay input)
- `state_hash_before` / `state_hash_after` — SHA-256 of canonical document state
- `state_snapshot` — full document state after this epoch
- `status` — `committed` or `failed` (with structured error JSON)

Sessions can have different epoch counts and different batch sizes — convergence is verified by comparing `state_hash` at the same `applied_frontier`, not by epoch number.

### 3. Idempotency Layers

Four independent layers prevent any entry being applied twice:

| Layer | Mechanism |
|---|---|
| Session lock | `SELECT ... FOR UPDATE` on the sessions row — one worker at a time |
| Session version | `UPDATE sessions SET version=N+1 WHERE version=N` — concurrent commit guard |
| Applied-entry PK | `PRIMARY KEY (session_id, timeline_id, seq)` — DB-level single-application guarantee |
| Hash dedup | `UNIQUE (session_id, entry_hash)` — catches canonically identical entries |

### 4. Canonical JSON + SHA-256

All hashes use RFC 8785-compatible canonical JSON (lexicographically sorted keys, no whitespace) fed into SHA-256. The entry hash is computed over:

```
SHA-256(canonicalJson({timeline_id, seq, prev_hash, operation_id, channel_id, operation_request, dependencies}))
```

This makes every entry content-addressed. State hashes use `SHA-256(canonicalJson(documentState))`. Two sessions that produce the same state will always have the same hash.

### 5. Demo Blue Processor

The processor is a pure deterministic function — no wall clock, no I/O, no randomness:

| Operation | Effect |
|---|---|
| `{ type: "increment", amount: N }` | `state.counter += N` |
| `{ type: "add_note", text: "..." }` | `state.notes.push(text)` |
| `{ type: "set_title", title: "..." }` | `state.title = title` |
| `{ type: "noop" }` | no change |

In production this would be replaced by the real Blue runtime (`blue-lang-js`/WASM).

---

## Development Commands

### Prerequisites

- Node.js 22 LTS
- Docker Desktop (for PostgreSQL)

### Setup

```bash
# 1. Start PostgreSQL
docker compose up -d postgres

# 2. Install dependencies
npm install

# 3. Create schema
npm run db:migrate

# 4. Seed demo data (alice, bob, carol + document + 2 sessions)
npm run db:seed

# 5. Start dev server (auto-reload)
npm run dev
```

Server starts at `http://localhost:3000`.

Open `http://localhost:3000` in a browser for the dashboard UI.

### Testing

Tests require a separate test database:

```bash
# Create test database
docker exec -it $(docker compose ps -q postgres) psql -U blue -c "create database blue_timeline_test;"

# Run all tests
npm test

# Watch mode
npm run test:watch
```

### Database Operations

```bash
npm run db:migrate   # Apply schema (idempotent — uses CREATE IF NOT EXISTS)
npm run db:seed      # Seed alice/bob/carol + document + sessions
npm run db:reset     # Drop all tables (destructive)
```

### Other Commands

```bash
npm run build        # Compile TypeScript to dist/
npm run start        # Run compiled build (production)
```

---

## API Reference

### Seed & Demo

| Method | Path | Description |
|---|---|---|
| `POST` | `/seed` | Seed alice, bob, carol, timelines, document, 2 sessions |
| `GET` | `/demo` | List all seeded IDs + suggested next steps |

### Timelines

| Method | Path | Description |
|---|---|---|
| `GET` | `/timelines` | List all timelines with owner, head seq, entry count |
| `GET` | `/timelines/:id` | Timeline detail with entries |
| `POST` | `/timelines/:id/entries` | Append operation (owner-only) |

**Append body:**
```json
{
  "username": "alice",
  "channel_id": "alice-channel",
  "operation_request": { "type": "increment", "amount": 1 },
  "dependencies": { "observed_heads": {} },
  "operation_id": "optional-uuid-for-idempotency"
}
```

Errors: `403` if wrong username, `404` if timeline not found. Duplicate `operation_id` returns existing entry with `200`.

### Documents

| Method | Path | Description |
|---|---|---|
| `GET` | `/documents` | List documents |
| `GET` | `/documents/:id` | Document detail with channel bindings |
| `POST` | `/documents/:id/sessions` | Create new session |
| `GET` | `/documents/:id/sessions` | List sessions for document |
| `GET` | `/documents/:id/convergence` | **Convergence proof**: compare all sessions |

### Sessions

| Method | Path | Description |
|---|---|---|
| `GET` | `/sessions/:id` | Session state, hash, frontier, error |
| `POST` | `/sessions/:id/process` | Advance one epoch (deterministic) |
| `GET` | `/sessions/:id/epochs` | Full epoch history |
| `GET` | `/sessions/:id/epochs/:n` | Epoch detail with ordered entry list |

### Diagnostics

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness check |
| `GET` | `/diagnostics` | All sessions + timeline heads |

---

## Demo Flow (curl)

```bash
# 1. Seed
curl -X POST http://localhost:3000/seed

# 2. Get IDs
curl http://localhost:3000/demo

# 3. Alice appends (use IDs from step 2)
curl -X POST http://localhost:3000/timelines/<ALICE_TL_ID>/entries \
  -H 'content-type: application/json' \
  -d '{"username":"alice","channel_id":"alice-channel","operation_request":{"type":"increment","amount":1},"dependencies":{"observed_heads":{}}}'

# 4. Bob appends
curl -X POST http://localhost:3000/timelines/<BOB_TL_ID>/entries \
  -H 'content-type: application/json' \
  -d '{"username":"bob","channel_id":"bob-channel","operation_request":{"type":"add_note","text":"bob reviewed"},"dependencies":{"observed_heads":{}}}'

# 5. Process both sessions independently
curl -X POST http://localhost:3000/sessions/<SESSION_A_ID>/process
curl -X POST http://localhost:3000/sessions/<SESSION_B_ID>/process

# 6. Verify convergence — both sessions must have identical state_hash
curl http://localhost:3000/documents/<DOC_ID>/convergence
```

Expected convergence response:
```json
{
  "converged": true,
  "groups": [{
    "state_hash": "<same-hash>",
    "sessions": [{"name":"session-a"}, {"name":"session-b"}]
  }]
}
```

---

## Test Coverage

| Test | File | What it proves |
|---|---|---|
| T1 | `t1-single-timeline.test.ts` | Epoch committed, frontier advances, state hash is deterministic and matches replay |
| T2 | `t2-convergence.test.ts` | Two sessions reach identical hash; different batch sizes still converge |
| T3 | `t3-batch-sizes.test.ts` | Session A in 3 epochs, Session B in 1 epoch → same final hash |
| T4 | `t4-duplicate-append.test.ts` | Duplicate `operation_id` returns existing entry; processing applies it once |
| T5 | `t5-wrong-username.test.ts` | Non-owner gets 403; no entry written |
| T6 | `t6-concurrent-process.test.ts` | Two concurrent `process` calls produce exactly one epoch; no duplicate entries |
| T7 | `t7-dependency-ordering.test.ts` | Causal deps override alphabetical sort; channel_priority tiebreaker works; cycle detected |

---

## Core Requirements Coverage

| Requirement | Implementation |
|---|---|
| **Accounts and timelines** — owner-only append | `POST /timelines/:id/entries` checks `username` owns timeline; 403 otherwise |
| **Document sessions** — multiple independent sessions | `POST /documents/:id/sessions` creates isolated sessions from document snapshot |
| **Operation processing** — through Blue processor only | `processSession()` is the only path that mutates session state |
| **Deterministic convergence** | Three-tier sort (causal → channel_priority → stable tiebreaker); same inputs = same hash |
| **Same entry not applied twice** | 4-layer idempotency: row lock + version guard + PK + hash UNIQUE |
| **No corrupt state on concurrent processing** | `SELECT FOR UPDATE` + transaction atomicity |
| **Failure handling** | Failed epochs stored with structured `error` JSON; session status reflects errors |
| **Observability** | `/diagnostics`, `/health`, pino structured logs, epoch history with hashes |

---

## Production Readiness Roadmap

The following are required before production deployment:

### Security
- [ ] **Real authentication** — replace `username` with JWT/session tokens. Verify timeline ownership cryptographically (ed25519 keypair per account).
- [ ] **Input validation hardening** — rate limiting (`@fastify/rate-limit`), request size limits, SQL injection is already prevented (parameterized queries).
- [ ] **HTTPS** — TLS termination at reverse proxy (Caddy/nginx).

### Real Blue Integration
- [ ] **Replace demo processor** with `blue-lang-js` (or WASM build). Wrap in a WASM sandbox (`@bytecodealliance/wasmtime-js`) to enforce purity — no syscalls, no wall-clock, no I/O.
- [ ] **MyOS timeline fetcher** — replace local `timeline_entries` writes with a `timeline_sync_job` that polls MyOS API, verifies `prevEntry.blueId` hash-chain integrity, and uses MyOS `completeUpTo(T)` signal for stable frontier determination.
- [ ] **BlueId entry hashing** — use `Base58(SHA-256(RFC-8785-canonical-JSON(entry)))` as per Blue spec instead of hex SHA-256.
- [ ] **`MyOS/Session Epoch Advanced` emission** — emit canonical Blue type on each epoch seal.

### Background Processing
- [ ] **Add `pg-boss`** (v12) for automatic epoch advancement. Currently processing is manual (`POST /sessions/:id/process`). With pg-boss: each timeline append enqueues an `epoch_advance` job; workers process automatically with at-most-once delivery and exponential retry.
- [ ] **Automatic catch-up** — sessions should process new entries as they arrive, not only on explicit API calls.

### Reliability
- [ ] **`needs_replay` state machine** — if a late-arriving entry would sort before an already-applied entry, trigger snapshot-based replay to rebuild correct state.
- [ ] **Snapshot compaction** — save full `state_snapshot` every N epochs. Bounds replay cost and enables archiving old `processed_entry_log` rows.
- [ ] **Connection pooling** — PgBouncer or RDS Proxy in front of PostgreSQL for production load.

### Observability
- [ ] **Prometheus metrics** via `prom-client` — `session_epoch_lag_seconds`, `timeline_backlog_entries`, `duplicate_entry_skipped_total`, `session_failure_total{type}`.
- [ ] **Grafana dashboards** — epoch lag, convergence status, timeline health.
- [ ] **Alerting** — determinism mismatch (CRITICAL/page), epoch lag > 5 min (WARNING), timeline gap (CRITICAL).
- [ ] **Distributed tracing** — OpenTelemetry SDK with trace context propagated through epoch processing.

### Operations
- [ ] **Database migrations** — versioned migration files (e.g., `db-migrate` or `node-pg-migrate`) instead of idempotent schema rerun.
- [ ] **Health checks** — PostgreSQL connectivity check in `/health`.
- [ ] **Graceful shutdown** — drain in-progress transactions before SIGTERM.
- [ ] **Docker image** — multi-stage Dockerfile (`node:22-alpine`), non-root user, health check.

### Scaling
- [ ] **Horizontal workers** — multiple Node.js processes can handle different sessions concurrently (PostgreSQL row locks prevent conflicts within the same session).
- [ ] **Read replicas** for diagnostics and convergence queries.

---

## File Structure

```
app/
├── docker-compose.yml          # PostgreSQL 17
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── .env.example
├── README.md                   ← you are here
│
├── src/
│   ├── server.ts               # Fastify app + route registration
│   ├── db/
│   │   ├── schema.sql          # Full PostgreSQL schema
│   │   ├── client.ts           # pg.Pool + withTransaction helper
│   │   ├── migrate.ts          # Apply schema
│   │   ├── seed.ts             # Seed alice/bob/carol + demo data
│   │   └── reset.ts            # Drop all tables
│   ├── domain/
│   │   ├── canonical.ts        # RFC 8785 canonical JSON + SHA-256 hashing
│   │   ├── deterministicOrder.ts  # Three-tier topological sort
│   │   ├── demoBlueProcessor.ts   # Pure deterministic processor (increment/add_note/set_title)
│   │   ├── sessionProcessor.ts    # advanceEpoch — the core algorithm
│   │   ├── convergence.ts         # Compare sessions for same document
│   │   └── uuid.ts                # randomUUID wrapper
│   ├── routes/
│   │   ├── seed.ts             # POST /seed, GET /demo
│   │   ├── timelines.ts        # GET/POST /timelines
│   │   ├── sessions.ts         # GET/POST /sessions, /epochs
│   │   ├── documents.ts        # GET /documents, /convergence
│   │   └── diagnostics.ts      # GET /health, /diagnostics
│   └── public/
│       └── index.html          # Tailwind CSS dashboard UI
│
└── tests/
    ├── helpers.ts              # Test DB setup, factories
    ├── t1-single-timeline.test.ts
    ├── t2-convergence.test.ts
    ├── t3-batch-sizes.test.ts
    ├── t4-duplicate-append.test.ts
    ├── t5-wrong-username.test.ts
    ├── t6-concurrent-process.test.ts
    └── t7-dependency-ordering.test.ts
```

---

*Blue Timeline Processor — deterministic multi-timeline document processing.*

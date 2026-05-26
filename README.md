# Blue Timeline Processor

A deterministic, multi-timeline document state machine. Multiple collaborators write operations to their own append-only timelines; a session reads all timelines, sorts entries using causal + priority ordering, and applies them through a Blue processor — guaranteeing that every independent session converges to byte-identical document state.

---

## Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20+ |
| Language | TypeScript (strict) |
| Server | Fastify |
| Database | PostgreSQL 14+ |
| DB client | `pg` (node-postgres) |
| Validation | Zod |
| Hashing | SHA-256 (built-in `crypto`) |
| Testing | Vitest |
| Frontend | Vanilla JS (no framework) — served as static HTML from Fastify |

---

## Repository Layout

```
bluecontract/
├── app/                  # All source code
│   ├── src/
│   │   ├── server.ts         # Fastify entry point
│   │   ├── routes/           # HTTP route handlers
│   │   │   ├── documents.ts      # POST /documents, /join, /convergence
│   │   │   ├── timelines.ts      # GET/POST /timelines
│   │   │   ├── sessions.ts       # POST /process, GET /epochs
│   │   │   ├── seed.ts           # POST /seed, GET /demo
│   │   │   └── diagnostics.ts    # GET /health, /diagnostics
│   │   ├── domain/           # Core business logic
│   │   │   ├── sessionProcessor.ts   # Epoch processing engine
│   │   │   ├── deterministicOrder.ts # Kahn's topological sort
│   │   │   ├── demoBlueProcessor.ts  # Blue operation executor
│   │   │   └── canonical.ts          # SHA-256 hashing helpers
│   │   ├── db/               # Database layer
│   │   │   ├── migrate.ts        # Schema migrations
│   │   │   ├── seed.ts           # Demo data seeder
│   │   │   └── reset.ts          # Drop + recreate schema
│   │   └── public/           # Static frontend
│   │       ├── index.html        # Dashboard
│   │       ├── demo.html         # Animated live demo
│   │       └── stepper.html      # Step-by-step wizard
│   ├── tests/                # Vitest test suites
│   ├── package.json
│   └── docker-compose.yml    # PostgreSQL container
├── docs/                 # Documentation (open in browser)
│   ├── index.html            # Overview & core concepts
│   ├── how-to.html           # Step-by-step usage guide
│   ├── api.html              # Full API reference
│   └── screenshots/          # Add screenshots here (see screenshots/README.md)
└── HOW_TO.md             # Plain-English usage guide (no code required)
```

---

## How to Run

### 1. Start the database

```bash
cd app
docker compose up -d
```

### 2. Install dependencies

```bash
npm install
```

### 3. Create and migrate the schema

```bash
npm run db:migrate
```

### 4. Start the dev server

```bash
npm run dev
# or on a custom port:
PORT=3002 npm run dev
```

Open **http://localhost:3000** — the dashboard loads immediately.

### Useful scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled output |
| `npm test` | Run all Vitest tests |
| `npm run db:migrate` | Apply schema migrations |
| `npm run db:seed` | Insert demo data (alice, bob, carol) |
| `npm run db:reset` | Drop and recreate the schema |

### Reset the database

```bash
npm run db:reset && npm run db:migrate
```

---

## The Three Interfaces

| URL | What it is |
|---|---|
| `/` | **Dashboard** — create documents, join timelines, append entries, view epochs and convergence |
| `/demo.html` | **Live Demo** — automated multi-party convergence animation |
| `/stepper.html` | **Stepper** — step-by-step wizard to explore ordering and hashing manually |

---

## Documentation

Full docs are in the [`docs/`](docs/) folder — open any file directly in a browser:

- [`docs/index.html`](docs/index.html) — overview, core concepts, quick start
- [`docs/how-to.html`](docs/how-to.html) — step-by-step usage guide with screenshot placeholders
- [`docs/api.html`](docs/api.html) — complete HTTP API reference

A plain-English guide (no code required) is at [`HOW_TO.md`](HOW_TO.md).

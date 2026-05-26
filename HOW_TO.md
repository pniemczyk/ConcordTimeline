# How to Use the Blue Timeline Processor

> A plain-English guide for anyone who wants to see the system in action — no programming knowledge required.

---

## What Is This?

Imagine a shared, legally-binding contract between two companies. Both sides need to make changes — propose clauses, accept terms, increment a counter, attach notes. The contract must stay perfectly in sync no matter who edits it, in what order, or on what device.

**Blue Timeline Processor** is a working demonstration of exactly that problem. It shows how multiple independent parties can write to the same "document" — each through their own private, append-only stream of actions — and always end up with byte-identical state, provably, with a cryptographic hash as proof.

The core question it answers: *how do you make multi-party document processing deterministic and convergent?*

---

## The Three Tools

The app ships three interactive interfaces, all accessible from a single browser tab once the server is running:

| Page | Address | Purpose |
|---|---|---|
| **Dashboard** | `http://localhost:3000` | Full control panel — create documents, manage timelines, run sessions, verify convergence |
| **Live Demo** | `http://localhost:3000/demo.html` | Hands-on two-party scenario: Alice (client) and Bob (vendor) negotiate a contract in real time |
| **Stepper** | `http://localhost:3000/stepper.html` | Step-by-step wizard: define a document, wire up participants, execute operations and watch state evolve |

---

## Starting the App

You need two things installed: **Node.js** (v22) and **Docker Desktop**. If both are present, open a terminal in the `app/` folder and run these four commands in order:

```
docker compose up -d postgres
npm install
npm run db:migrate
npm run dev
```

Then open `http://localhost:3000` in your browser. That is the Dashboard.

> To stop the app later, press `Ctrl+C` in the terminal, then run `docker compose down`.

---

## Page 1 — The Dashboard (`/`)

The Dashboard gives you a live view of every object in the system and lets you interact with them directly.

### Layout overview

The page is divided into four sections stacked vertically:

1. **Blue Contracts** — every document that exists in the system, shown as cards
2. **Document Streams** (Timelines) — the individual append-only logs owned by each participant
3. **Replay Workers** (Sessions) — the processing engines that read timelines and produce document state
4. **State Consistency Check** (Convergence) — proof that all sessions agree on the same document state

### Quickstart: populate demo data

Click the **Seed Database** button in the top-right header. This creates three demo users (alice, bob, carol), one sample document, two independent sessions, and a few timeline entries so you have something to look at immediately.

> You only need to seed once. Seeding again is safe — it is idempotent and won't create duplicates.

---

### Section 1 — Blue Contracts (Documents)

Each card represents one Blue document. A document defines:
- Its **name** (e.g. "Demo Contract")
- Its initial **state** (a counter starting at 0, a notes list, a title)
- Which **channels** exist (one per participant)

**What you can do on a document card:**

| Button | What it does |
|---|---|
| **Join** | Become a participant on this document. You pick a username; the system creates a private timeline for you, binds it to a channel, and opens a session so you can start contributing. |
| **Copy Invite Link** | Copies a URL you can share with someone else. Opening that link auto-opens the Join dialog for this specific document. |
| **New Session** | Creates an additional independent session over this document. Use this to prove that two separate sessions always converge to the same state. |
| **View Epochs** (eye icon) | Opens an epoch preview panel directly below the document card grid. See the [Epoch Preview Panel](#epoch-preview-panel) section for full details. |

---

### Epoch Preview Panel

Clicking the eye icon (**View Epochs**) on any document card expands a panel below the document grid. The panel remains open until you click the eye icon again (or click the close button at the top-right of the panel).

#### Layout

The panel has two columns:

**Left column — Epoch list**

A scrollable list of every epoch processed for the selected document. The most recently-added epoch appears at the top; the initial state row (`#0 initial state`) sits at the bottom. Click any row to load that epoch's details into the right column. The active row is highlighted with a blue left border.

**Right column — Three stacked sub-panels**

1. **Diff** — what changed between the previous epoch's document state and this epoch's document state. Displayed as a unified diff with:
   - Line numbers on both the "before" side and the "after" side
   - Deleted lines highlighted in red (`−`)
   - Added lines highlighted in green (`+`)
   - Unchanged context lines shown in muted grey

2. **Current document state** — the full document state snapshot after this epoch was applied. Toggle between **YAML** and **JSON** views using the tab buttons in the sub-panel header. A **Copy** button copies the content to the clipboard. Beneath the header you will see the **BlueId** — a SHA-256 hash of the current state that serves as a cryptographic fingerprint. If two sessions show the same BlueId for the same epoch number, their states are byte-identical.

3. **Input entry** — the timeline entry that triggered this epoch. Shows:
   - **Channel** — which participant's stream this entry came from
   - **Seq** — the sequence number within that channel
   - **Operation type** — e.g. `increment`, `add_note`, `set_title`
   - **Parameters** — the payload passed to the operation
   - **Entry hash** — the SHA-256 hash of the entry itself (proof of immutability)

#### Track Latest checkbox

The panel header contains a **Track latest** checkbox (checked by default). While checked:
- Whenever the dashboard auto-refreshes (every few seconds)
- Whenever you click **Process** on a session

…the panel automatically scrolls to and selects the most recently-added epoch. Uncheck this if you want to stay focused on a specific historical epoch while new ones continue to be added.

**Creating a new document:**

Click **New Document** (top-right or inside the section). Fill in:
- **Name** — any label you like
- **Initial Counter** — the starting value for the numeric counter (default 0)
- **Initial Title** — a short text description of the document's current phase

Click **Create**. The document appears in the list. No participants have joined yet — use **Join** to add them.

---

### Section 2 — Document Streams (Timelines)

Each timeline belongs to exactly one user. Only that user can write to it — this ownership rule is enforced server-side. The card shows:
- **Owner** — whose timeline this is
- **Head seq** — the sequence number of the most recent entry (starts at 0)
- **Entry count** — total actions ever recorded
- **Channel** — which document channel this timeline feeds

**Appending an entry (making a change):**

Click **Append Entry** on any timeline card. A form expands:

1. **Username** — pre-filled with the owner's name. Do not change this; the server will reject it with a "Forbidden" error if it doesn't match.
2. **Channel** — pre-selected automatically from the document binding.
3. **Operation** — the action you want to perform. Three quick-pick examples appear:
   - `Increment` — adds 1 to the counter
   - `Add Note` — appends text to the notes list
   - `Set Title` — changes the document's title text
   You can also paste any custom JSON operation directly into the field.

Click **Append** (the send arrow). The entry is written to the timeline and the row count increases. Nothing in the document's state changes yet — entries are queued, not applied immediately.

> **Why is nothing changing yet?** Entries are intentionally decoupled from processing. This is the design: writes and reads are separated. Processing happens explicitly so you can observe the before-and-after.

**Processing entries (advancing the document state):**

In the Sessions section, click **Process** on a session card. This runs one "epoch" — it reads all pending entries from all connected timelines, orders them deterministically, applies them through the document processor, and saves the resulting state. The counter, notes, and title on the session card update instantly.

---

### Section 3 — Replay Workers (Sessions)

A session is an independent view of a document. Think of it as one auditor's copy of the contract. Multiple sessions over the same document must always agree.

Each session card shows:
- **State Hash** — a short fingerprint (SHA-256) of the current document state. If two sessions have the same hash, they are in identical state.
- **Counter / Title / Notes** — the live document state as this session sees it
- **Epoch count** — how many processing rounds have completed
- **Frontier** — which timeline entries have been consumed (e.g. `alice-channel: seq 3, bob-channel: seq 2`)
- **Status** — `idle` (ready to process), `processing` (busy), or `failed` (with an error message)

**Key buttons:**

| Button | What it does |
|---|---|
| **Process** | Advance one epoch: consume all pending entries, apply them, save state |
| **View Epochs** | Opens a full history of every processing round — what entries were consumed, what the state was before and after, and the cryptographic hash at each step |

---

### Section 4 — State Consistency Check (Convergence)

This is the proof that the system works. It answers the question: *do all sessions agree?*

Click **Refresh** (or it auto-populates after you join or seed). The panel shows:

- **Converged** (green) — every session on this document has an identical `state_hash`. The document is consistent.
- **Diverged** (red) — sessions have different hashes. This should not happen in normal operation.
- **Not yet processed** — some sessions haven't run yet; they are at different frontiers. Process them first.

Below the banner you see each session's hash, epoch count, and frontier side-by-side so you can compare them visually.

> **The core guarantee this system provides:** Two independent sessions that start from the same document snapshot and process the same entries will always converge to byte-identical document state, regardless of when each session processes or how large their batches are.

---

## Page 2 — Live Demo (`/demo.html`)

The Live Demo is a self-contained, two-party contract negotiation scenario. No setup required — click **Initialize Demo** and the system does everything automatically.

### The scenario

**Alice** is the client. **Bob** is the vendor. They are negotiating a software contract. The centre column shows the live contract document. The left column is Alice's controls; the right column is Bob's.

### Running the demo

1. Click **Initialize Demo** on the hero screen. The system creates the document, joins alice and bob, and opens their sessions. This takes a few seconds.

2. Once the workspace loads, you see two status bars at the top:
   - **Alice's session hash** (blue)
   - **Bob's session hash** (green)
   - A **convergence indicator** in the centre showing whether they match

3. Use any action button on Alice's side to have her add a clause, propose a budget, set a milestone, etc. Then do the same for Bob.

4. Watch the **Contract Record** in the centre column grow as both parties contribute. Notice that after each action, both sessions are processed automatically and the convergence indicator updates.

5. When both sessions show the same hash (the indicator turns green with "Converged"), the document state is identical on both sides — proven cryptographically.

### What to watch for

- **Different actions from different parties** — Alice and Bob are writing to separate timelines. Neither can write to the other's stream.
- **Convergence after every action** — every click automatically processes both sessions. The hash comparison happens after every round.
- **The Contract Record** — entries are shown in chronological order, colour-coded by party (blue for Alice, green for Bob). This is the append-only audit trail.
- **Reset** — the Reset button (top-right) wipes everything and returns to the hero screen so you can start a fresh scenario.

---

## Page 3 — The Stepper (`/stepper.html`)

The Stepper is a guided three-step wizard. It lets you define any document from scratch, configure who participates, and then execute operations step by step while watching the internal state evolve. It is the closest thing to the [Blue Language Playground](https://language.blue/docs/playground/document-stepper) that exists locally.

---

### Step 1 — Define Your Document

You write (or paste) a document definition in YAML format. Three sample documents are provided — click any of them to load it instantly:

| Sample | What it demonstrates |
|---|---|
| **Demo Counter** | A numeric counter with increment and decrement operations — the classic Blue Language example |
| **Shared Notes** | A collaborative note-taking document with multiple string-based operations |
| **Status Tracker** | A workflow tracker where operations change the document's status string |

**What the right-hand panel shows (live, as you type):**

- **State Fields** — the variables this document tracks (counter, notes, title, etc.) with their initial values and types
- **Channels** — the named communication lanes (one per participant)
- **Operations** — the actions that can be invoked and which channel each belongs to
- **Workflows** — multi-step sequences triggered automatically by an operation
- **Document Fingerprint** — a SHA-256 hash of the document definition itself; changes if you modify any field

Click **Next: Configure Channels →** when the document parses successfully (a green "Parsed OK" badge appears).

---

### Step 2 — Configure Channels

Each channel defined in the document gets one card. For each channel you specify:

- **Username** — who will own the timeline for this channel (e.g. `alice`, `bob`, `carol`)
- **Role toggle** — Human or Agent (cosmetic label for this demo)

The summary sidebar on the right shows all bindings at a glance so you can confirm before committing.

Click **Initialize Document** when ready. This:
1. Creates the document in the database
2. Joins each username, creating their private timeline and opening their session
3. Transitions automatically to Step 3 after a short delay

---

### Step 3 — Run It

This is where you interact with the live document.

**Left side — Operations:** One card per operation defined in the document. Each card shows:
- The operation name and which channel/participant it belongs to
- An input field (for integer operations: a number; for string operations: free text)
- An **Execute** button (green)

Click Execute to append that operation to the appropriate participant's timeline and immediately process all sessions. The state updates in real time.

**Right side — Live Document State:** Shows the current value of every state field after the latest processing round. Values highlight briefly when they change.

**Below — Epoch History:** A reverse-chronological list of every processing round. Each epoch card shows:
- The epoch number and when it ran
- The state hash before and after
- Which state fields changed, with old → new values highlighted
- The ordered list of entry hashes that were consumed in this round (expandable)

You can run as many operations as you like. The epoch history gives you a complete, immutable audit trail of every change.

---

## Key Concepts Explained Simply

### What is a "timeline"?
A timeline is like a personal notebook that only you can write in, and pages can never be removed or changed — only new pages added. When you take an action (like incrementing a counter), it is recorded as a new page in your notebook.

### What is a "session"?
A session is an independent copy of the document's state that is built by reading one or more timelines. Think of it as one reviewer's working copy of the contract. Multiple reviewers can each have their own working copy and, by reading the same notebooks in the same order, will always arrive at identical conclusions.

### What is an "epoch"?
One processing round. Each epoch reads all new pages from all relevant notebooks, puts them in a specific deterministic order, applies them to the document state, and takes a snapshot. The snapshot gets a cryptographic fingerprint (hash) that proves its contents haven't changed.

### What does "convergence" mean?
Two sessions have converged when their state fingerprints (hashes) are identical. This proves they have applied exactly the same operations in exactly the same order and produced exactly the same result — without ever needing to communicate directly with each other.

### Why can't I append from the wrong username?
The system enforces timeline ownership server-side. Every append request checks that the username in the request matches the owner of that timeline. A mismatch returns a `403 Forbidden` error. This mirrors how real multi-party systems prevent one party from forging another's signature.

### What happens if the same action is submitted twice?
Nothing bad. Every append can carry an optional `operation_id` (a unique ID you generate). If the same `operation_id` arrives again, the server returns the original entry — it is not written twice. The processing layer has four independent layers of duplicate prevention, including a database-level primary key that makes double-application physically impossible.

---

## Common Tasks Quick Reference

| I want to… | Do this |
|---|---|
| See everything in one click | Click **Seed Database** on the Dashboard, then **Refresh** in each section |
| Watch two parties converge | Go to **Live Demo**, click **Initialize Demo**, alternate actions on both sides |
| Define my own document | Go to **Stepper**, paste YAML in Step 1 |
| Verify two sessions agree | Dashboard → Convergence section → Refresh |
| See the full audit trail | Dashboard → Sessions → **View Epochs** on any session |
| Browse a document's epoch history | Dashboard → Documents → eye icon (**View Epochs**) on a document card |
| Compare state before and after an epoch | Open the epoch preview panel → click any epoch row → read the **Diff** sub-panel |
| Copy the current state as YAML/JSON | Epoch preview panel → **Current document state** sub-panel → toggle YAML/JSON → **Copy** |
| Find the cryptographic hash of a state | Epoch preview panel → **Current document state** sub-panel → look for **BlueId** beneath the header |
| Keep the epoch view auto-advancing | Leave **Track latest** checked in the epoch preview panel header |
| Freeze the view on a historical epoch | Uncheck **Track latest** in the epoch preview panel header |
| Share a document with someone | Dashboard → Documents → **Copy Invite Link** |
| Start fresh | Dashboard → any document → actions → or restart server and run `npm run db:reset && npm run db:migrate` |

---

## What the App Does Not Do (Yet)

This is a demonstration system, not a production deployment. The following are known limitations:

- **No real authentication** — usernames are plain strings. A real system would use cryptographic keys or JWTs.
- **No real Blue runtime** — operations are handled by a simplified demo processor (`increment`, `add_note`, `set_title`). Production would use the full Blue Language WASM runtime.
- **Manual processing** — sessions do not auto-advance when new entries arrive. You must click Process (or it happens automatically in the Live Demo). A production deployment would use a background job queue.
- **No HTTPS** — run locally only.

---

*Blue Timeline Processor — deterministic multi-timeline document processing.*

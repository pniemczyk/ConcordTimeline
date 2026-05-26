-- Blue Timeline Processor — PostgreSQL Schema

create extension if not exists "pgcrypto";

-- ─── Users & Timelines ────────────────────────────────────────────────────────

create table if not exists users (
  id          uuid        primary key default gen_random_uuid(),
  username    text        not null unique,
  created_at  timestamptz not null default now()
);

create table if not exists timelines (
  id              uuid        primary key default gen_random_uuid(),
  owner_user_id   uuid        not null references users(id),
  name            text        not null,
  created_at      timestamptz not null default now()
);

-- Append-only timeline entries
-- Rules: seq = prev_head + 1, prev_hash must match, operation_id is idempotency key
create table if not exists timeline_entries (
  timeline_id          uuid        not null references timelines(id),
  seq                  bigint      not null,
  prev_hash            text,
  entry_hash           text        not null,
  operation_id         uuid        not null,
  channel_id           text        not null,
  operation_request    jsonb       not null,
  dependencies         jsonb       not null default '{}',
  canonical_json       text        not null,
  created_by_username  text        not null,
  appended_at          timestamptz not null default now(),

  primary key (timeline_id, seq),
  unique (entry_hash),
  unique (timeline_id, operation_id)
);

-- ─── Documents & Channels ─────────────────────────────────────────────────────

create table if not exists documents (
  id                    uuid        primary key default gen_random_uuid(),
  name                  text        not null,
  initial_document_hash text        not null,
  initial_state         jsonb       not null,
  processor_version     text        not null default '1.0.0',
  created_at            timestamptz not null default now()
);

-- Maps document channels to timelines; channel_priority defines sort order
create table if not exists document_channels (
  document_id      uuid    not null references documents(id),
  channel_id       text    not null,
  timeline_id      uuid    not null references timelines(id),
  channel_priority int     not null,
  primary key (document_id, channel_id)
);

-- ─── Sessions & Epochs ────────────────────────────────────────────────────────

create table if not exists sessions (
  id                uuid        primary key default gen_random_uuid(),
  document_id       uuid        not null references documents(id),
  name              text        not null,
  status            text        not null check (status in ('active','idle','failed','needs_replay')),
  current_epoch     bigint      not null default 0,
  applied_frontier  jsonb       not null default '{}',
  state_hash        text        not null,
  state_snapshot    jsonb       not null,
  version           bigint      not null default 0,
  last_error        jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- One row per epoch per session; written atomically with session update
create table if not exists session_epochs (
  session_id            uuid        not null references sessions(id),
  epoch                 bigint      not null,
  frontier_before       jsonb       not null,
  frontier_after        jsonb       not null,
  ordered_entry_hashes  text[]      not null,
  ordered_entries_hash  text        not null,
  state_hash_before     text        not null,
  state_hash_after      text        not null,
  state_snapshot        jsonb       not null,
  status                text        not null check (status in ('committed','failed')),
  error                 jsonb,
  created_at            timestamptz not null default now(),
  primary key (session_id, epoch)
);

-- Applied-entry log: PK prevents double-application per session
create table if not exists session_epoch_entries (
  session_id   uuid    not null,
  epoch        bigint  not null,
  timeline_id  uuid    not null,
  seq          bigint  not null,
  entry_hash   text    not null,
  apply_index  int     not null,
  result_hash  text    not null,

  primary key (session_id, timeline_id, seq),
  unique (session_id, entry_hash),
  unique (session_id, epoch, apply_index),
  foreign key (session_id, epoch) references session_epochs(session_id, epoch)
);

-- ─── Indexes ─────────────────────────────────────────────────────────────────

create index if not exists idx_timeline_entries_timeline_seq on timeline_entries(timeline_id, seq);
create index if not exists idx_sessions_document  on sessions(document_id);
create index if not exists idx_session_epochs_session on session_epochs(session_id, epoch desc);
create index if not exists idx_see_session_epoch on session_epoch_entries(session_id, epoch);

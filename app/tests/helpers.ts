import pg from 'pg'
import { readFileSync } from 'fs'

// pg returns bigint (OID 20) as strings — parse as numbers for seq/epoch comparisons
pg.types.setTypeParser(20, parseInt)
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

const TEST_DB = process.env['DATABASE_URL'] ?? 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

let _pool: pg.Pool | null = null

export function getPool(): pg.Pool {
  if (!_pool) {
    _pool = new pg.Pool({ connectionString: TEST_DB, max: 5 })
  }
  return _pool
}

export async function setupTestDb() {
  const pool = getPool()
  // Drop and recreate
  await pool.query(`
    drop table if exists session_epoch_entries cascade;
    drop table if exists session_epochs cascade;
    drop table if exists sessions cascade;
    drop table if exists document_channels cascade;
    drop table if exists documents cascade;
    drop table if exists timeline_entries cascade;
    drop table if exists timelines cascade;
    drop table if exists users cascade;
  `)
  const schema = readFileSync(
    join(__dirname, '../src/db/schema.sql'), 'utf8'
  )
  await pool.query(schema)
}

export async function teardownTestDb() {
  const pool = getPool()
  await pool.end()
  _pool = null
}

export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const r = await fn(client)
    await client.query('COMMIT')
    return r
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

export async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string, vals?: unknown[]
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(sql, vals)
}

// ─── Test data factories ───────────────────────────────────────────────────

export async function createUser(username: string) {
  const r = await q<{ id: string }>(
    `insert into users(username) values($1) on conflict(username) do update set username=excluded.username returning id`,
    [username]
  )
  return r.rows[0]!.id
}

export async function createTimeline(ownerUserId: string, name: string) {
  const r = await q<{ id: string }>(
    `insert into timelines(owner_user_id, name) values($1,$2) returning id`,
    [ownerUserId, name]
  )
  return r.rows[0]!.id
}

export async function createDocument(
  name: string,
  initialState: unknown,
  channels: Array<{ channel_id: string; timeline_id: string; channel_priority: number }>
) {
  const { hashValue } = await import('../src/domain/canonical.js')
  const hash = hashValue(initialState)
  const r = await q<{ id: string }>(
    `insert into documents(name, initial_document_hash, initial_state, processor_version)
     values($1,$2,$3,'1.0.0') returning id`,
    [name, hash, JSON.stringify(initialState)]
  )
  const docId = r.rows[0]!.id
  for (const ch of channels) {
    await q(
      `insert into document_channels(document_id, channel_id, timeline_id, channel_priority)
       values($1,$2,$3,$4)`,
      [docId, ch.channel_id, ch.timeline_id, ch.channel_priority]
    )
  }
  return docId
}

export async function createSession(documentId: string, name: string, initialState: unknown) {
  const { hashValue } = await import('../src/domain/canonical.js')
  const hash = hashValue(initialState)
  const r = await q<{ id: string }>(
    `insert into sessions(document_id, name, status, state_hash, state_snapshot, applied_frontier)
     values($1,$2,'idle',$3,$4,'{}') returning id`,
    [documentId, name, hash, JSON.stringify(initialState)]
  )
  return r.rows[0]!.id
}

export async function appendEntry(
  timelineId: string,
  username: string,
  channelId: string,
  operationRequest: unknown,
  operationId?: string,
  deps?: { observed_heads?: Record<string, number> }
) {
  const { computeEntryHash, canonicalizeEntry } = await import('../src/domain/canonical.js')
  const { v4 } = await import('../src/domain/uuid.js')

  const opId = operationId ?? v4()
  const headRes = await q<{ max_seq: number | null }>(
    `select max(seq) as max_seq from timeline_entries where timeline_id=$1`, [timelineId]
  )
  const lastSeq = headRes.rows[0]!.max_seq ?? -1
  const seq = lastSeq + 1

  const prevRes = await q<{ entry_hash: string }>(
    `select entry_hash from timeline_entries where timeline_id=$1 and seq=$2`,
    [timelineId, lastSeq]
  )
  const prevHash = prevRes.rows[0]?.entry_hash ?? null
  const dependencies = deps ?? {}

  const entryHash = computeEntryHash({
    timeline_id: timelineId, seq, prev_hash: prevHash,
    operation_id: opId, channel_id: channelId,
    operation_request: operationRequest, dependencies,
  })
  const canonJson = canonicalizeEntry({
    timeline_id: timelineId, seq, prev_hash: prevHash,
    operation_id: opId, channel_id: channelId,
    operation_request: operationRequest, dependencies,
  })

  await q(
    `insert into timeline_entries
       (timeline_id, seq, prev_hash, entry_hash, operation_id, channel_id,
        operation_request, dependencies, canonical_json, created_by_username)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [timelineId, seq, prevHash, entryHash, opId, channelId,
     JSON.stringify(operationRequest), JSON.stringify(dependencies), canonJson, username]
  )

  return { seq, entry_hash: entryHash }
}

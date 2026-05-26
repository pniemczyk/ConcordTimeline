import pg from 'pg'
import { deterministicSort, type OrderableEntry } from './deterministicOrder.js'
import { applyAll, type DocumentState } from './demoBlueProcessor.js'
import { hashValue, computeHash, canonicalJson } from './canonical.js'

export type Frontier = Record<string, number> // timeline_id → last applied seq

export interface SessionRow {
  id:               string
  document_id:      string
  name:             string
  status:           string
  current_epoch:    number
  applied_frontier: Frontier
  state_hash:       string
  state_snapshot:   DocumentState
  version:          number
}

export interface ChannelBinding {
  channel_id:       string
  timeline_id:      string
  channel_priority: number
}

export type ProcessResult =
  | { type: 'epoch_committed'; epoch: number; entry_count: number; state_hash: string }
  | { type: 'idle'; reason: string }
  | { type: 'failed'; error: string }

export async function processSession(
  client: pg.PoolClient,
  sessionId: string
): Promise<ProcessResult> {
  // 1. Lock session row — prevents concurrent processing
  const sessionRes = await client.query<SessionRow>(
    `select id, document_id, name, status, current_epoch,
            applied_frontier, state_hash, state_snapshot, version
     from sessions
     where id = $1
     for update`,
    [sessionId]
  )
  if (sessionRes.rowCount === 0) throw new Error(`Session ${sessionId} not found`)
  const session = sessionRes.rows[0]!

  if (session.status === 'failed') {
    return { type: 'idle', reason: 'session is in failed state' }
  }

  // 2. Load channel bindings for this document
  const channelsRes = await client.query<ChannelBinding>(
    `select channel_id, timeline_id, channel_priority
     from document_channels
     where document_id = $1
     order by channel_priority`,
    [session.document_id]
  )
  const channels = channelsRes.rows

  // 3. Load candidate entries: contiguous seq after the current frontier
  const candidates: OrderableEntry[] = []
  const operationByHash = new Map<string, unknown>()

  for (const ch of channels) {
    const lastSeq = (session.applied_frontier as Frontier)[ch.timeline_id] ?? -1

    // Load contiguous entries after frontier, up to 500 at a time
    const entriesRes = await client.query<{
      timeline_id:      string
      seq:              number
      entry_hash:       string
      channel_id:       string
      operation_request: unknown
      dependencies:     { observed_heads?: Record<string, number> }
    }>(
      `select timeline_id, seq, entry_hash, channel_id, operation_request, dependencies
       from timeline_entries
       where timeline_id = $1
         and seq > $2
       order by seq
       limit 500`,
      [ch.timeline_id, lastSeq]
    )

    // Only include contiguous entries (stop at first gap)
    let expectedSeq = lastSeq + 1
    for (const row of entriesRes.rows) {
      if (row.seq !== expectedSeq) break // gap — stop here
      candidates.push({
        timeline_id:      row.timeline_id,
        seq:              row.seq,
        entry_hash:       row.entry_hash,
        channel_id:       row.channel_id,
        channel_priority: ch.channel_priority,
        dependencies:     row.dependencies ?? {},
      })
      operationByHash.set(row.entry_hash, row.operation_request)
      expectedSeq++
    }
  }

  if (candidates.length === 0) {
    await client.query(
      `update sessions set status='idle', updated_at=now() where id=$1`,
      [sessionId]
    )
    return { type: 'idle', reason: 'no new entries' }
  }

  // 4. Deterministic sort
  let ordered: OrderableEntry[]
  try {
    ordered = deterministicSort(candidates)
  } catch (err) {
    const errorPayload = {
      type: 'dependency_cycle',
      message: (err as Error).message,
      detected_at: new Date().toISOString(),
    }
    await client.query(
      `update sessions set status='failed', last_error=$1, updated_at=now() where id=$2`,
      [JSON.stringify(errorPayload), sessionId]
    )
    return { type: 'failed', error: errorPayload.message }
  }

  // 5. Check for already-applied entries (idempotency guard — defensive)
  const alreadyApplied = new Set<string>()
  const appliedCheck = await client.query<{ entry_hash: string }>(
    `select entry_hash from session_epoch_entries where session_id = $1`,
    [sessionId]
  )
  for (const row of appliedCheck.rows) alreadyApplied.add(row.entry_hash)

  const toApply = ordered.filter(e => !alreadyApplied.has(e.entry_hash))
  if (toApply.length === 0) {
    return { type: 'idle', reason: 'all candidates already applied' }
  }

  // 6. Build ops list — operation_request already loaded in step 3
  const opsToApply = toApply.map(e => ({
    entry_hash:        e.entry_hash,
    operation_request: operationByHash.get(e.entry_hash) as { type: string; [k: string]: unknown },
  }))

  // 7. Apply through Blue processor
  let newState: DocumentState
  try {
    newState = applyAll(session.state_snapshot, opsToApply)
  } catch (err: unknown) {
    const e = err as Error & { errorType?: string; entryHash?: string }
    const errorPayload = {
      type:         e.errorType ?? 'processor_error',
      message:      e.message,
      entry_hash:   e.entryHash,
      detected_at:  new Date().toISOString(),
    }
    // Commit a failed epoch so the error is inspectable
    const newEpoch = session.current_epoch + 1
    await client.query(
      `insert into session_epochs
         (session_id, epoch, frontier_before, frontier_after, ordered_entry_hashes,
          ordered_entries_hash, state_hash_before, state_hash_after, state_snapshot,
          status, error)
       values($1,$2,$3,$4,$5,$6,$7,$7,$8,'failed',$9)`,
      [
        sessionId, newEpoch,
        JSON.stringify(session.applied_frontier),
        JSON.stringify(session.applied_frontier),
        toApply.map(e => e.entry_hash),
        computeHash(toApply.map(e => e.entry_hash).join(',')),
        session.state_hash,
        JSON.stringify(session.state_snapshot),
        JSON.stringify(errorPayload),
      ]
    )
    await client.query(
      `update sessions set status='failed', current_epoch=$1, last_error=$2, version=version+1, updated_at=now() where id=$3`,
      [newEpoch, JSON.stringify(errorPayload), sessionId]
    )
    return { type: 'failed', error: e.message }
  }

  // 8. Compute new frontier and hashes
  const newFrontier: Frontier = { ...(session.applied_frontier as Frontier) }
  for (const e of toApply) {
    const cur = newFrontier[e.timeline_id] ?? -1
    if (e.seq > cur) newFrontier[e.timeline_id] = e.seq
  }

  const newStateHash       = hashValue(newState)
  const orderedEntryHashes = toApply.map(e => e.entry_hash)
  const orderedEntriesHash = computeHash(orderedEntryHashes.join(','))
  const newEpoch           = session.current_epoch + 1

  // 9. Atomic commit: epoch + applied entries + session update
  await client.query(
    `insert into session_epochs
       (session_id, epoch, frontier_before, frontier_after, ordered_entry_hashes,
        ordered_entries_hash, state_hash_before, state_hash_after, state_snapshot, status)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,'committed')`,
    [
      sessionId, newEpoch,
      JSON.stringify(session.applied_frontier),
      JSON.stringify(newFrontier),
      orderedEntryHashes,
      orderedEntriesHash,
      session.state_hash,
      newStateHash,
      JSON.stringify(newState),
    ]
  )

  await client.query(
    `insert into session_epoch_entries
       (session_id, epoch, timeline_id, seq, entry_hash, apply_index, result_hash)
     select $1, $2, tl_id, sq, eh, idx, $7
     from unnest($3::uuid[], $4::int[], $5::text[], $6::int[]) as t(tl_id, sq, eh, idx)
     on conflict (session_id, timeline_id, seq) do nothing`,
    [
      sessionId,
      newEpoch,
      toApply.map(e => e.timeline_id),
      toApply.map(e => e.seq),
      toApply.map(e => e.entry_hash),
      toApply.map((_, i) => i),
      newStateHash,
    ]
  )

  await client.query(
    `update sessions
     set current_epoch=$1, applied_frontier=$2, state_hash=$3, state_snapshot=$4,
         status='active', version=version+1, last_error=null, updated_at=now()
     where id=$5`,
    [newEpoch, JSON.stringify(newFrontier), newStateHash, JSON.stringify(newState), sessionId]
  )

  return { type: 'epoch_committed', epoch: newEpoch, entry_count: toApply.length, state_hash: newStateHash }
}

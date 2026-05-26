/**
 * T4 — Duplicate Append Idempotency
 * Verifies: same operation_id returns existing entry, applied exactly once.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupTestDb, teardownTestDb, createUser, createTimeline, createDocument, createSession, withTx, q } from './helpers.js'
import { processSession } from '../src/domain/sessionProcessor.js'
import { computeEntryHash } from '../src/domain/canonical.js'

process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

beforeAll(setupTestDb)
afterAll(teardownTestDb)

describe('T4 — Duplicate Append Idempotency', () => {
  it('appending same operation_id twice yields one entry', async () => {
    const aliceId = await createUser('alice_t4')
    const tlId    = await createTimeline(aliceId, 'alice-t4')

    const opId = '11111111-1111-4111-8111-111111111111'

    // First append
    const e1 = computeEntryHash({
      timeline_id: tlId, seq: 0, prev_hash: null,
      operation_id: opId, channel_id: 'ch',
      operation_request: { type: 'increment', amount: 1 }, dependencies: {},
    })
    await q(
      `insert into timeline_entries(timeline_id,seq,prev_hash,entry_hash,operation_id,channel_id,operation_request,dependencies,canonical_json,created_by_username)
       values($1,0,null,$2,$3,'ch',$4,'{}','{}','alice_t4')`,
      [tlId, e1, opId, JSON.stringify({ type: 'increment', amount: 1 })]
    )

    // Second append with same operation_id should conflict
    const shouldFail = q(
      `insert into timeline_entries(timeline_id,seq,prev_hash,entry_hash,operation_id,channel_id,operation_request,dependencies,canonical_json,created_by_username)
       values($1,1,null,$2,$3,'ch',$4,'{}','{}','alice_t4')`,
      [tlId, e1 + 'dupe', opId, JSON.stringify({ type: 'increment', amount: 1 })]
    )
    await expect(shouldFail).rejects.toThrow() // unique(timeline_id, operation_id) violation

    // Only one entry exists
    const count = await q(`select count(*) as c from timeline_entries where timeline_id=$1`, [tlId])
    expect(parseInt((count.rows[0] as { c: string }).c, 10)).toBe(1)
  })

  it('processing session twice does not double-apply entries', async () => {
    const aliceId = await createUser('alice_t4b')
    const tlId    = await createTimeline(aliceId, 'alice-t4b')
    const initial = { title: 'T', counter: 0, notes: [] as string[] }
    const docId   = await createDocument('t4b', initial, [
      { channel_id: 'ch', timeline_id: tlId, channel_priority: 10 },
    ])
    const sessId  = await createSession(docId, 's', initial)

    const { appendEntry } = await import('./helpers.js')
    await appendEntry(tlId, 'alice_t4b', 'ch', { type: 'increment', amount: 7 })

    // Process once
    await withTx(client => processSession(client, sessId))
    // Process again — should be idle (entries already applied)
    const r2 = await withTx(client => processSession(client, sessId))
    expect(r2.type).toBe('idle')

    // Counter must be 7, not 14
    const sess = await q(`select state_snapshot from sessions where id=$1`, [sessId])
    const snap = sess.rows[0] as { state_snapshot: { counter: number } }
    expect(snap.state_snapshot.counter).toBe(7)
  })
})

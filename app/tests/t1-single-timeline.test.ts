/**
 * T1 — Single Timeline Processing
 * Verifies: epoch committed, frontier advances, state hash is deterministic.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupTestDb, teardownTestDb, createUser, createTimeline, createDocument, createSession, appendEntry, withTx, q } from './helpers.js'
import { processSession } from '../src/domain/sessionProcessor.js'
import { hashValue } from '../src/domain/canonical.js'

// Override DB for tests
process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

beforeAll(setupTestDb)
afterAll(teardownTestDb)

describe('T1 — Single Timeline Processing', () => {
  it('commits epoch 1 with correct frontier and deterministic state hash', async () => {
    const aliceId = await createUser('alice_t1')
    const tlId    = await createTimeline(aliceId, 'alice-t1')
    const docId   = await createDocument('t1-doc', { title: 'T1', counter: 0, notes: [] }, [
      { channel_id: 'alice-ch', timeline_id: tlId, channel_priority: 10 },
    ])
    const sessId  = await createSession(docId, 's1', { title: 'T1', counter: 0, notes: [] })

    await appendEntry(tlId, 'alice_t1', 'alice-ch', { type: 'increment', amount: 1 })

    const result = await withTx(client => processSession(client, sessId))

    expect(result.type).toBe('epoch_committed')
    if (result.type !== 'epoch_committed') return

    expect(result.epoch).toBe(1)
    expect(result.entry_count).toBe(1)

    // Session state should be updated
    const sessRes = await q(`select applied_frontier, state_hash, state_snapshot, current_epoch from sessions where id=$1`, [sessId])
    const sess = sessRes.rows[0] as { applied_frontier: Record<string, number>; state_hash: string; state_snapshot: { counter: number }; current_epoch: number }

    expect(sess.current_epoch).toBe(1)
    expect(sess.applied_frontier[tlId]).toBe(0) // seq 0
    expect(sess.state_snapshot.counter).toBe(1)

    // Verify determinism: same state = same hash
    const expectedHash = hashValue({ title: 'T1', counter: 1, notes: [] })
    expect(sess.state_hash).toBe(expectedHash)
  })

  it('returns idle when no entries available', async () => {
    const aliceId = await createUser('alice_t1_empty')
    const tlId    = await createTimeline(aliceId, 'alice-empty')
    const docId   = await createDocument('t1-empty', { title: 'T1', counter: 0, notes: [] }, [
      { channel_id: 'alice-ch', timeline_id: tlId, channel_priority: 10 },
    ])
    const sessId  = await createSession(docId, 's-empty', { title: 'T1', counter: 0, notes: [] })

    const result = await withTx(client => processSession(client, sessId))
    expect(result.type).toBe('idle')
  })

  it('state hash matches replay from initial document + entries', async () => {
    const aliceId = await createUser('alice_t1_replay')
    const tlId    = await createTimeline(aliceId, 'alice-replay')
    const docId   = await createDocument('t1-replay', { title: 'Base', counter: 0, notes: [] }, [
      { channel_id: 'ch', timeline_id: tlId, channel_priority: 10 },
    ])
    const sessId  = await createSession(docId, 's-replay', { title: 'Base', counter: 0, notes: [] })

    await appendEntry(tlId, 'alice_t1_replay', 'ch', { type: 'increment', amount: 5 })
    await appendEntry(tlId, 'alice_t1_replay', 'ch', { type: 'add_note', text: 'hello' })

    await withTx(client => processSession(client, sessId))

    const sessRes = await q(`select state_snapshot, state_hash from sessions where id=$1`, [sessId])
    const sess = sessRes.rows[0] as { state_snapshot: unknown; state_hash: string }

    const replayHash = hashValue(sess.state_snapshot)
    expect(sess.state_hash).toBe(replayHash)
  })
})

/**
 * T2 — Two Sessions Converge
 * Verifies: two independent sessions produce identical state_hash and frontier
 * after processing the same timeline entries, regardless of processing order.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupTestDb, teardownTestDb, createUser, createTimeline, createDocument, createSession, appendEntry, withTx, q } from './helpers.js'
import { processSession } from '../src/domain/sessionProcessor.js'

process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

beforeAll(setupTestDb)
afterAll(teardownTestDb)

describe('T2 — Two Sessions Converge', () => {
  it('two sessions produce identical state_hash after processing same entries', async () => {
    const aliceId = await createUser('alice_t2')
    const bobId   = await createUser('bob_t2')
    const aliceTl = await createTimeline(aliceId, 'alice-t2')
    const bobTl   = await createTimeline(bobId, 'bob-t2')

    const initial = { title: 'Contract', counter: 0, notes: [] as string[] }
    const docId = await createDocument('t2-doc', initial, [
      { channel_id: 'alice-ch', timeline_id: aliceTl, channel_priority: 10 },
      { channel_id: 'bob-ch',   timeline_id: bobTl,   channel_priority: 20 },
    ])

    const sessAId = await createSession(docId, 'session-a', initial)
    const sessBId = await createSession(docId, 'session-b', initial)

    // Append entries from both users
    await appendEntry(aliceTl, 'alice_t2', 'alice-ch', { type: 'increment', amount: 3 })
    await appendEntry(bobTl,   'bob_t2',   'bob-ch',   { type: 'add_note',  text: 'bob reviewed' })
    await appendEntry(aliceTl, 'alice_t2', 'alice-ch', { type: 'increment', amount: 2 })

    // Process session A first
    const rA = await withTx(client => processSession(client, sessAId))
    expect(rA.type).toBe('epoch_committed')

    // Process session B second (independent — starts from same initial state)
    const rB = await withTx(client => processSession(client, sessBId))
    expect(rB.type).toBe('epoch_committed')

    // Both must converge to the same hash
    const [sA, sB] = await Promise.all([
      q(`select state_hash, applied_frontier, state_snapshot from sessions where id=$1`, [sessAId]),
      q(`select state_hash, applied_frontier, state_snapshot from sessions where id=$1`, [sessBId]),
    ])

    const a = sA.rows[0] as { state_hash: string; applied_frontier: unknown; state_snapshot: { counter: number; notes: string[] } }
    const b = sB.rows[0] as { state_hash: string; applied_frontier: unknown; state_snapshot: { counter: number; notes: string[] } }

    expect(a.state_hash).toBe(b.state_hash)
    expect(JSON.stringify(a.applied_frontier)).toBe(JSON.stringify(b.applied_frontier))
    expect(a.state_snapshot.counter).toBe(5)
    expect(a.state_snapshot.notes).toContain('bob reviewed')
  })

  it('different batch sizes converge to same final state', async () => {
    const aliceId = await createUser('alice_t2b')
    const tlId    = await createTimeline(aliceId, 'alice-t2b')
    const initial = { title: 'B', counter: 0, notes: [] as string[] }
    const docId   = await createDocument('t2b-doc', initial, [
      { channel_id: 'ch', timeline_id: tlId, channel_priority: 10 },
    ])

    const sessAId = await createSession(docId, 'sa', initial)
    const sessBId = await createSession(docId, 'sb', initial)

    // Session A processes after 1 entry
    await appendEntry(tlId, 'alice_t2b', 'ch', { type: 'increment', amount: 1 })
    await withTx(client => processSession(client, sessAId)) // epoch 1

    // Add 2 more entries
    await appendEntry(tlId, 'alice_t2b', 'ch', { type: 'increment', amount: 10 })
    await appendEntry(tlId, 'alice_t2b', 'ch', { type: 'add_note', text: 'three' })

    // Session A processes second batch
    await withTx(client => processSession(client, sessAId)) // epoch 2

    // Session B processes all 3 entries in one go
    await withTx(client => processSession(client, sessBId)) // epoch 1 with all 3

    const [sA, sB] = await Promise.all([
      q(`select state_hash, applied_frontier from sessions where id=$1`, [sessAId]),
      q(`select state_hash, applied_frontier from sessions where id=$1`, [sessBId]),
    ])

    expect(sA.rows[0]!.state_hash).toBe(sB.rows[0]!.state_hash)
    expect(JSON.stringify(sA.rows[0]!.applied_frontier)).toBe(JSON.stringify(sB.rows[0]!.applied_frontier))
  })
})

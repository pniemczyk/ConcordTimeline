/**
 * T3 — Different Processing Batch Sizes Still Converge
 * Verifies: epoch counts may differ but final state_hash and frontier match.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupTestDb, teardownTestDb, createUser, createTimeline, createDocument, createSession, appendEntry, withTx, q } from './helpers.js'
import { processSession } from '../src/domain/sessionProcessor.js'

process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

beforeAll(setupTestDb)
afterAll(teardownTestDb)

describe('T3 — Different Batch Sizes Converge', () => {
  it('session A: 3 epochs; session B: 1 epoch — same final hash', async () => {
    const aliceId = await createUser('alice_t3')
    const tlId    = await createTimeline(aliceId, 'alice-t3')
    const initial = { title: 'T3', counter: 0, notes: [] as string[] }
    const docId   = await createDocument('t3-doc', initial, [
      { channel_id: 'ch', timeline_id: tlId, channel_priority: 10 },
    ])

    const sessAId = await createSession(docId, 'sa', initial)
    const sessBId = await createSession(docId, 'sb', initial)

    // Entry 1
    await appendEntry(tlId, 'alice_t3', 'ch', { type: 'increment', amount: 1 })
    await withTx(client => processSession(client, sessAId)) // A epoch 1

    // Entry 2
    await appendEntry(tlId, 'alice_t3', 'ch', { type: 'add_note', text: 'note1' })
    await withTx(client => processSession(client, sessAId)) // A epoch 2

    // Entry 3
    await appendEntry(tlId, 'alice_t3', 'ch', { type: 'set_title', title: 'Final' })
    await withTx(client => processSession(client, sessAId)) // A epoch 3

    // Session B processes all 3 in one shot
    await withTx(client => processSession(client, sessBId)) // B epoch 1

    const [sA, sB] = await Promise.all([
      q(`select state_hash, applied_frontier, current_epoch from sessions where id=$1`, [sessAId]),
      q(`select state_hash, applied_frontier, current_epoch from sessions where id=$1`, [sessBId]),
    ])

    expect(sA.rows[0]!.state_hash).toBe(sB.rows[0]!.state_hash)
    expect(JSON.stringify(sA.rows[0]!.applied_frontier)).toBe(JSON.stringify(sB.rows[0]!.applied_frontier))

    // Epoch counts differ — that's fine
    expect((sA.rows[0] as { current_epoch: number }).current_epoch).toBe(3)
    expect((sB.rows[0] as { current_epoch: number }).current_epoch).toBe(1)
  })
})

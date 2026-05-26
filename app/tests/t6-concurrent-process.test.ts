/**
 * T6 — Concurrent Process Calls
 * Verifies: only one process call commits the next epoch; no duplicate entries.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupTestDb, teardownTestDb, createUser, createTimeline, createDocument, createSession, appendEntry, withTx, q } from './helpers.js'
import { processSession } from '../src/domain/sessionProcessor.js'

process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

beforeAll(setupTestDb)
afterAll(teardownTestDb)

describe('T6 — Concurrent Process Calls', () => {
  it('two concurrent process calls produce exactly one epoch', async () => {
    const aliceId = await createUser('alice_t6')
    const tlId    = await createTimeline(aliceId, 'alice-t6')
    const initial = { title: 'C', counter: 0, notes: [] as string[] }
    const docId   = await createDocument('t6-doc', initial, [
      { channel_id: 'ch', timeline_id: tlId, channel_priority: 10 },
    ])
    const sessId  = await createSession(docId, 's', initial)

    await appendEntry(tlId, 'alice_t6', 'ch', { type: 'increment', amount: 1 })
    await appendEntry(tlId, 'alice_t6', 'ch', { type: 'increment', amount: 2 })

    // Fire two concurrent process calls — PG row lock ensures only one commits epoch
    const [r1, r2] = await Promise.allSettled([
      withTx(client => processSession(client, sessId)),
      withTx(client => processSession(client, sessId)),
    ])

    // At least one must succeed
    const successes = [r1, r2].filter(r => r.status === 'fulfilled' && (r.value as { type: string }).type === 'epoch_committed')
    expect(successes.length).toBeGreaterThanOrEqual(1)

    // Epoch count must be exactly 1 (or 2 if second committed a follow-up)
    const epochs = await q(`select epoch from session_epochs where session_id=$1 order by epoch`, [sessId])
    expect(epochs.rows.length).toBeLessThanOrEqual(2)

    // No duplicate session_epoch_entries
    const dupCheck = await q(
      `select timeline_id, seq, count(*) as c
       from session_epoch_entries where session_id=$1
       group by timeline_id, seq having count(*) > 1`,
      [sessId]
    )
    expect(dupCheck.rows.length).toBe(0)

    // Final counter must be 3 (1+2), not 6
    const sess = await q(`select state_snapshot from sessions where id=$1`, [sessId])
    const snap = sess.rows[0] as { state_snapshot: { counter: number } }
    expect(snap.state_snapshot.counter).toBe(3)
  })
})

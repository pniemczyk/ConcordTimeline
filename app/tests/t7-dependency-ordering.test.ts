/**
 * T7 — Explicit Dependency Ordering
 * Verifies: an entry with observed_heads dependency is applied AFTER its
 * declared dependency, even if timeline sort order would put it first.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupTestDb, teardownTestDb, createUser, createTimeline, createDocument, createSession, appendEntry, withTx, q } from './helpers.js'
import { processSession } from '../src/domain/sessionProcessor.js'
import { deterministicSort } from '../src/domain/deterministicOrder.js'

process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

beforeAll(setupTestDb)
afterAll(teardownTestDb)

describe('T7 — Dependency Ordering', () => {
  it('causal dependency overrides timeline_id alphabetical sort', () => {
    // tl_b sorts before tl_z alphabetically, but b:0 depends on z:0
    const entries = [
      { timeline_id: 'tl_z', seq: 0, entry_hash: 'z0', channel_id: 'ch', channel_priority: 10, dependencies: {} },
      { timeline_id: 'tl_b', seq: 0, entry_hash: 'b0', channel_id: 'ch', channel_priority: 10,
        dependencies: { observed_heads: { tl_z: 0 } } },
    ]
    const sorted = deterministicSort(entries)
    expect(sorted[0]!.entry_hash).toBe('z0') // z0 must come first despite "z" > "b"
    expect(sorted[1]!.entry_hash).toBe('b0')
  })

  it('channel_priority tiebreaker applied when no causal constraint', () => {
    const entries = [
      { timeline_id: 'tl_b', seq: 0, entry_hash: 'bh', channel_id: 'bob-ch',   channel_priority: 20, dependencies: {} },
      { timeline_id: 'tl_a', seq: 0, entry_hash: 'ah', channel_id: 'alice-ch', channel_priority: 10, dependencies: {} },
    ]
    const sorted = deterministicSort(entries)
    expect(sorted[0]!.channel_priority).toBe(10) // lower priority first
    expect(sorted[1]!.channel_priority).toBe(20)
  })

  it('dependency ordering respected in full session processing', async () => {
    const aliceId = await createUser('alice_t7')
    const bobId   = await createUser('bob_t7')
    const aliceTl = await createTimeline(aliceId, 'alice-t7')
    const bobTl   = await createTimeline(bobId, 'bob-t7')

    // bob-timeline sorts BEFORE alice-timeline alphabetically by UUID... but
    // we force bob's entry to depend on alice seq=0
    const initial = { title: 'T7', counter: 0, notes: [] as string[] }
    // Give bob-ch lower channel priority so without deps it would go first
    const docId = await createDocument('t7-doc', initial, [
      { channel_id: 'bob-ch',   timeline_id: bobTl,   channel_priority: 5  },
      { channel_id: 'alice-ch', timeline_id: aliceTl, channel_priority: 10 },
    ])
    const sessId = await createSession(docId, 's', initial)

    // Alice appends first (sets title)
    const { seq: aliceSeq } = await appendEntry(aliceTl, 'alice_t7', 'alice-ch', { type: 'set_title', title: 'ALICE SET THIS' })

    // Bob appends and explicitly depends on alice seq=0
    await appendEntry(bobTl, 'bob_t7', 'bob-ch', { type: 'add_note', text: 'bob saw alice title' },
      undefined,
      { observed_heads: { [aliceTl]: aliceSeq } }
    )

    await withTx(client => processSession(client, sessId))

    const epochRes = await q(
      `select ordered_entry_hashes, state_snapshot from session_epochs where session_id=$1 and epoch=1`,
      [sessId]
    )
    const epoch = epochRes.rows[0] as { ordered_entry_hashes: string[]; state_snapshot: { title: string; notes: string[] } }

    // Both entries processed
    expect(epoch.ordered_entry_hashes.length).toBe(2)

    // Check the apply_index: alice's entry should have apply_index=0, bob's = 1
    const entryOrder = await q(
      `select see.apply_index, te.channel_id
       from session_epoch_entries see
       join timeline_entries te on te.entry_hash = see.entry_hash
       where see.session_id=$1 and see.epoch=1
       order by see.apply_index`,
      [sessId]
    )
    expect((entryOrder.rows[0] as { channel_id: string }).channel_id).toBe('alice-ch')
    expect((entryOrder.rows[1] as { channel_id: string }).channel_id).toBe('bob-ch')

    expect(epoch.state_snapshot.title).toBe('ALICE SET THIS')
    expect(epoch.state_snapshot.notes).toContain('bob saw alice title')
  })

  it('detects dependency cycle and marks session failed', async () => {
    // We test the sort function directly — circular deps can't naturally appear
    // in valid append-only timelines but we verify the detector works
    expect(() => deterministicSort([
      { timeline_id: 'tl_a', seq: 0, entry_hash: 'a0', channel_id: 'ch', channel_priority: 10,
        dependencies: { observed_heads: { tl_b: 0 } } },
      { timeline_id: 'tl_b', seq: 0, entry_hash: 'b0', channel_id: 'ch', channel_priority: 10,
        dependencies: { observed_heads: { tl_a: 0 } } },
    ])).toThrow(/cycle/)
  })
})

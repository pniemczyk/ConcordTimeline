import { pool, withTransaction } from './client.js'
import { hashValue } from '../domain/canonical.js'

export async function seedDatabase() {
  return withTransaction(async client => {
    // Clear existing seed data
    await client.query(`delete from session_epoch_entries`)
    await client.query(`delete from session_epochs`)
    await client.query(`delete from sessions`)
    await client.query(`delete from document_channels`)
    await client.query(`delete from documents`)
    await client.query(`delete from timeline_entries`)
    await client.query(`delete from timelines`)
    await client.query(`delete from users`)

    // Users
    const alice = await client.query<{ id: string }>(
      `insert into users(username) values($1) returning id`, ['alice']
    )
    const bob = await client.query<{ id: string }>(
      `insert into users(username) values($1) returning id`, ['bob']
    )
    const carol = await client.query<{ id: string }>(
      `insert into users(username) values($1) returning id`, ['carol']
    )
    const aliceId = alice.rows[0]!.id
    const bobId   = bob.rows[0]!.id
    const carolId = carol.rows[0]!.id

    // Timelines
    const aliceTl = await client.query<{ id: string }>(
      `insert into timelines(owner_user_id, name) values($1,$2) returning id`,
      [aliceId, 'alice-main']
    )
    const bobTl = await client.query<{ id: string }>(
      `insert into timelines(owner_user_id, name) values($1,$2) returning id`,
      [bobId, 'bob-main']
    )
    const carolTl = await client.query<{ id: string }>(
      `insert into timelines(owner_user_id, name) values($1,$2) returning id`,
      [carolId, 'carol-main']
    )
    const aliceTlId = aliceTl.rows[0]!.id
    const bobTlId   = bobTl.rows[0]!.id

    // Document
    const initialState = { title: 'Seeded Blue Contract', counter: 0, notes: [] as string[] }
    const initialDocHash = hashValue(initialState)

    const doc = await client.query<{ id: string }>(
      `insert into documents(name, initial_document_hash, initial_state, processor_version)
       values($1,$2,$3,$4) returning id`,
      ['seed-contract', initialDocHash, JSON.stringify(initialState), '1.0.0']
    )
    const docId = doc.rows[0]!.id

    // Channel bindings
    await client.query(
      `insert into document_channels(document_id, channel_id, timeline_id, channel_priority)
       values($1,'alice-channel',$2,10),($1,'bob-channel',$3,20)`,
      [docId, aliceTlId, bobTlId]
    )

    // Sessions (two independent sessions over the same document)
    const stateHash = initialDocHash
    const sessionA = await client.query<{ id: string }>(
      `insert into sessions(document_id, name, status, state_hash, state_snapshot)
       values($1,'session-a','idle',$2,$3) returning id`,
      [docId, stateHash, JSON.stringify(initialState)]
    )
    const sessionB = await client.query<{ id: string }>(
      `insert into sessions(document_id, name, status, state_hash, state_snapshot)
       values($1,'session-b','idle',$2,$3) returning id`,
      [docId, stateHash, JSON.stringify(initialState)]
    )

    return {
      users: { alice: aliceId, bob: bobId, carol: carolId },
      timelines: {
        alice: aliceTlId,
        bob:   bobTlId,
        carol: carolTl.rows[0]!.id,
      },
      document: docId,
      sessions: {
        a: sessionA.rows[0]!.id,
        b: sessionB.rows[0]!.id,
      },
    }
  })
}

// Run directly
if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  seedDatabase()
    .then(ids => {
      console.log('✅  Seed complete')
      console.log(JSON.stringify(ids, null, 2))
      pool.end()
    })
    .catch(err => {
      console.error('Seed failed:', err)
      process.exit(1)
    })
}

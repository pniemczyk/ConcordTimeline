/**
 * T5 — Authorization: wrong username cannot append to another user's timeline.
 * Tested at the route level via HTTP.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { setupTestDb, teardownTestDb, createUser, createTimeline, q } from './helpers.js'
import { timelineRoutes } from '../src/routes/timelines.js'

process.env['DATABASE_URL'] = 'postgresql://blue:blue@localhost:5432/blue_timeline_test'

// Override pool to use test DB
let app: ReturnType<typeof Fastify>

beforeAll(async () => {
  await setupTestDb()
  app = Fastify({ logger: false })
  await app.register(cors, { origin: true })
  await app.register(timelineRoutes)
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await teardownTestDb()
})

describe('T5 — Authorization', () => {
  it('owner can append', async () => {
    const aliceId = await createUser('alice_t5')
    const tlId    = await createTimeline(aliceId, 'alice-t5')

    const res = await app.inject({
      method: 'POST',
      url: `/timelines/${tlId}/entries`,
      payload: {
        username:          'alice_t5',
        channel_id:        'ch',
        operation_request: { type: 'noop' },
      },
    })
    expect(res.statusCode).toBe(201)
  })

  it('non-owner gets 403', async () => {
    const aliceId = await createUser('alice_t5b')
    const bobId   = await createUser('bob_t5b')
    const tlId    = await createTimeline(aliceId, 'alice-t5b')

    const res = await app.inject({
      method: 'POST',
      url: `/timelines/${tlId}/entries`,
      payload: {
        username:          'bob_t5b',
        channel_id:        'ch',
        operation_request: { type: 'noop' },
      },
    })
    expect(res.statusCode).toBe(403)

    // No entry written
    const count = await q(`select count(*) as c from timeline_entries where timeline_id=$1`, [tlId])
    expect(parseInt((count.rows[0] as { c: string }).c, 10)).toBe(0)
  })

  it('unknown timeline returns 404', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/timelines/00000000-0000-4000-8000-000000000000/entries`,
      payload: {
        username:          'alice_t5',
        channel_id:        'ch',
        operation_request: { type: 'noop' },
      },
    })
    expect(res.statusCode).toBe(404)
  })
})

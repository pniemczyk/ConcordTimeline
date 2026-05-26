import type { FastifyInstance } from 'fastify'
import { seedDatabase } from '../db/seed.js'
import { query } from '../db/client.js'

export async function seedRoutes(app: FastifyInstance) {
  app.post('/seed', async (req, reply) => {
    try {
      const ids = await seedDatabase()
      return reply.code(201).send({ ok: true, ...ids })
    } catch (err) {
      app.log.error(err)
      return reply.code(500).send({ ok: false, error: (err as Error).message })
    }
  })

  app.get('/demo', async (req, reply) => {
    const usersRes = await query(`select id, username from users order by username`)
    const tlRes    = await query(`select t.id, t.name, u.username as owner
                                  from timelines t join users u on u.id = t.owner_user_id
                                  order by t.name`)
    const docRes   = await query(`select id, name from documents order by created_at`)
    const sessRes  = await query(`select id, name, document_id from sessions order by name`)

    return {
      hint: 'Run POST /seed first if tables are empty',
      users: usersRes.rows,
      timelines: tlRes.rows,
      documents: docRes.rows,
      sessions: sessRes.rows,
      next_steps: [
        'POST /timelines/{aliceTimelineId}/entries  (username: alice)',
        'POST /timelines/{bobTimelineId}/entries    (username: bob)',
        'POST /sessions/{sessionAId}/process',
        'POST /sessions/{sessionBId}/process',
        'GET  /documents/{documentId}/convergence',
      ],
    }
  })
}

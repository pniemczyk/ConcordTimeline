import Fastify from 'fastify'
import cors from '@fastify/cors'
import staticFiles from '@fastify/static'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

import { seedRoutes }        from './routes/seed.js'
import { timelineRoutes }    from './routes/timelines.js'
import { sessionRoutes }     from './routes/sessions.js'
import { documentRoutes }    from './routes/documents.js'
import { diagnosticsRoutes } from './routes/diagnostics.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

const app = Fastify({
  logger: {
    level: process.env['LOG_LEVEL'] ?? 'info',
    transport: process.env['NODE_ENV'] !== 'production'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
  },
})

await app.register(cors, { origin: true })
await app.register(staticFiles, {
  root:         join(__dirname, 'public'),
  prefix:       '/',
  cacheControl: false,
  etag:         false,
})

await app.register(seedRoutes)
await app.register(timelineRoutes)
await app.register(sessionRoutes)
await app.register(documentRoutes)
await app.register(diagnosticsRoutes)

const port = parseInt(process.env['PORT'] ?? '3000', 10)
await app.listen({ port, host: '0.0.0.0' })

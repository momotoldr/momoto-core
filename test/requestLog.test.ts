// One `http.request` line per request, carrying the route's pattern and the error code.
// Exercised through a real Express app, since the pattern depends on Express's own state.
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, it, mock } from 'node:test'

import express from 'express'

import { errorHandler, notFoundHandler } from '../src/http/middleware/errorHandler.js'
import { requestLog } from '../src/http/middleware/requestLog.js'
import { responseEnvelope } from '../src/http/middleware/responseEnvelope.js'

type Line = Record<string, unknown>

let server: ReturnType<express.Express['listen']>
let base = ''
let lines: Line[] = []

const collect = (text: string) => void lines.push(JSON.parse(text) as Line)

/** The line is written when the response closes, just after the client has its answer. */
async function lineFor(event: string): Promise<Line> {
  for (let i = 0; i < 100; i += 1) {
    const line = lines.find((entry) => entry.event === event)
    if (line) return line
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`no ${event} line`)
}

before(async () => {
  mock.method(console, 'log', collect)
  mock.method(console, 'error', collect)

  const strips = express.Router()
  strips.get('/', (_req, res) => res.json([]))
  strips.get('/:id', (_req, res) => res.json({ ok: true }))
  strips.post('/:id/unlock', (_req, res) => res.status(409).json({ error: 'gallery_full' }))
  strips.get('/:id/broken', (_req, _res, next) => next(new Error('boom')))
  strips.get('/:id/slow', () => {})
  const admin = express.Router()
  admin.use((_req, res) => res.status(401).json({ error: 'unauthorized' }))

  const app = express()
  app.use(responseEnvelope)
  app.use(requestLog)
  app.use(express.json())
  app.use('/strips', strips)
  app.use('/admin', admin)
  app.use(notFoundHandler)
  app.use(errorHandler)
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve)
  })
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})

after(() => {
  mock.restoreAll()
  server.closeAllConnections()
  server.close()
})

beforeEach(() => {
  lines = []
})

describe('request log', () => {
  it('logs the pattern, never the id or the query string', async () => {
    await fetch(`${base}/strips/secret-id?token=secret-token`)
    const line = await lineFor('http.request')
    assert.equal(line.route, '/strips/:id')
    assert.equal(line.method, 'GET')
    assert.equal(line.status, 200)
    assert.equal(line.message, 'GET /strips/:id 200')
    assert.equal(typeof line.durationMs, 'number')
    assert.equal('code' in line, false)
    assert.equal('aborted' in line, false)
    assert.doesNotMatch(JSON.stringify(line), /secret/)
  })

  it("names a router's own root", async () => {
    await fetch(`${base}/strips/`)
    assert.equal((await lineFor('http.request')).route, '/strips')
  })

  it('carries the error code', async () => {
    await fetch(`${base}/strips/1/unlock`, { method: 'POST' })
    const line = await lineFor('http.request')
    assert.equal(line.route, '/strips/:id/unlock')
    assert.equal(line.status, 409)
    assert.equal(line.code, 'gallery_full')
  })

  it('shares its id with the error line of a crash, and stays info', async () => {
    await fetch(`${base}/strips/1/broken`, { headers: { 'X-Railway-Request-Id': 'rail-123' } })
    const line = await lineFor('http.request')
    const error = await lineFor('http.unhandled_error')
    assert.equal(line.route, '/strips/:id/broken')
    assert.equal(line.status, 500)
    assert.equal(line.code, 'internal_error')
    assert.equal(line.level, 'info')
    assert.equal(line.requestId, 'rail-123')
    assert.equal(error.requestId, 'rail-123')
    assert.equal(error.route, '/strips/:id/broken')
  })

  it('replaces an id that is not one', async () => {
    await fetch(`${base}/strips`, { headers: { 'X-Railway-Request-Id': 'a b"{}' } })
    assert.match(String((await lineFor('http.request')).requestId), /^[0-9a-f-]{36}$/)
  })

  it('groups refusals that never reached a route', async () => {
    await fetch(`${base}/admin/users/42`)
    assert.equal((await lineFor('http.request')).route, '/admin/*')
    lines = []
    await fetch(`${base}/wp-login.php`)
    assert.equal((await lineFor('http.request')).route, 'unrouted')
  })

  it('gives no status to a visitor who left before the answer', async () => {
    const req = httpRequest(`${base}/strips/1/slow`)
    req.on('error', () => {})
    req.end()
    setTimeout(() => req.destroy(), 50)
    const line = await lineFor('http.request')
    assert.equal(line.aborted, true)
    assert.equal('status' in line, false)
    assert.equal(line.message, 'GET /strips/:id/slow aborted')
  })
})

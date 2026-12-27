// Uploaded strip templates from upload to the booth's list, through the real routes, with a
// stand-in for R2 so what is stored and deleted can be checked.
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, it } from 'node:test'

import sharp from 'sharp'

const databaseUrl = process.env.TEST_DATABASE_URL
if (!databaseUrl || !['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname)) {
  throw new Error('TEST_DATABASE_URL must point at a local, disposable database.')
}

/** `<bucket>/<key>` of everything the stand-in currently holds. */
const stored = new Set<string>()
const r2 = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    const url = new URL(req.url ?? '/', 'http://r2')
    if (req.method === 'PUT') stored.add(url.pathname.slice(1))
    if (req.method === 'POST' && url.searchParams.has('delete')) {
      const bucket = url.pathname.split('/')[1]
      for (const [, key] of Buffer.concat(chunks)
        .toString()
        .matchAll(/<Key>(.*?)<\/Key>/g)) {
        stored.delete(`${bucket}/${key}`)
      }
      res.setHeader('content-type', 'application/xml')
      res.end('<?xml version="1.0"?><DeleteResult></DeleteResult>')
      return
    }
    res.end()
  })
})
await new Promise<void>((resolve) => r2.listen(0, '127.0.0.1', resolve))

Object.assign(process.env, {
  DATABASE_URL: databaseUrl,
  JWT_SECRET: 'test-only-jwt-secret-0123456789abcdef',
  JWT_PRIVATE_KEY: '',
  CORS_ORIGINS: 'http://localhost:5173',
  CLIENT_IP_HEADER: '',
  NOTIFY_URL: '',
  R2_ACCOUNT_ID: 'test',
  R2_ACCESS_KEY_ID: 'test',
  R2_SECRET_ACCESS_KEY: 'test',
  R2_ENDPOINT: `http://127.0.0.1:${(r2.address() as AddressInfo).port}`,
  R2_BUCKET: 'strips',
  R2_PRINT_BUCKET: 'prints',
  R2_AVATAR_BUCKET: 'avatars',
  R2_SCRAPBOOK_BUCKET: '',
  R2_PUBLIC_BASE_URL: '',
  R2_AVATAR_PUBLIC_BASE_URL: '',
  R2_MEDIA_BUCKET: 'media',
  R2_MEDIA_PUBLIC_BASE_URL: 'https://media.test/',
})

const { prisma } = await import('../../src/db/client.js')
const { createApp } = await import('../../src/http/app.js')
const { signAccessToken } = await import('../../src/auth/tokens.js')
const { totpCode, totpStep } = await import('../../src/auth/totp.js')

type Item = Record<string, unknown> & { id: string; artUrl: string; thumbUrl: string }

let server: Server
let base: string
let headers: Record<string, string>

async function call(method: string, path: string, body?: unknown) {
  const raw = Buffer.isBuffer(body)
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...headers,
      'content-type': raw ? 'application/octet-stream' : 'application/json',
    },
    body: body === undefined ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body),
  })
  const text = await res.text()
  const result = text ? (JSON.parse(text) as { result: Record<string, unknown> }).result : {}
  return { status: res.status, body: result }
}

before(async () => {
  server = createApp().listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const user = await prisma.user.create({
    data: { username: `tpl${Date.now() % 1e9}`, displayName: 'Tpl', role: 'ADMIN' },
  })
  headers = { authorization: `Bearer ${signAccessToken(user.id)}` }
  const { body } = await call('POST', '/admin/mfa/enroll', {})
  const code = totpCode(body.secret as string, totpStep(Date.now()))
  const confirmed = await call('POST', '/admin/mfa/enroll/confirm', { code })
  headers['x-admin-session'] = confirmed.body.token as string
})

beforeEach(async () => {
  await prisma.stripTemplate.deleteMany()
  stored.clear()
})

after(async () => {
  await prisma.stripTemplate.deleteMany()
  await new Promise((resolve) => server.close(resolve))
  await new Promise((resolve) => r2.close(resolve))
  await prisma.$disconnect()
})

const image = (width: number, height: number, format: 'webp' | 'png' = 'webp') =>
  sharp({ create: { width, height, channels: 3, background: '#fce7f3' } })
    .toFormat(format)
    .toBuffer()

function frame(art: Buffer, thumbnail: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(art.length)
  return Buffer.concat([Buffer.from('MOTP'), length, art, thumbnail])
}

const slots = [0.02, 0.24, 0.46, 0.68].map((y) => ({ x: 0.0667, y, w: 0.8667, h: 0.2067 }))
const ready = { nameEn: 'Mom', nameId: 'Ibu', category: 'seasonal', slots }

async function draft(): Promise<Item> {
  const body = frame(await image(1400, 4200), await image(132, 396))
  const reply = await call('POST', '/admin/strip-templates', body)
  assert.equal(reply.status, 201, JSON.stringify(reply.body))
  return reply.body.item as Item
}

const listed = async () => (await call('GET', '/strip-templates')).body.items as Item[]
const patch = (item: Item, body: object) => call('PATCH', `/admin/strip-templates/${item.id}`, body)

describe('uploading', () => {
  it('stores both images and a draft the booth cannot see', async () => {
    const item = await draft()
    assert.equal(item.layout, '4x1')
    assert.equal(item.published, false)
    assert.match(item.artUrl, /^https:\/\/media\.test\/art\/[\w-]+\.webp$/)
    assert.match(item.thumbUrl, /^https:\/\/media\.test\/thumbs\/[\w-]+\.webp$/)
    assert.equal(stored.size, 2)
    assert.ok([...stored].every((key) => key.startsWith('media/')))
    assert.deepEqual(await listed(), [])
  })

  it('refuses the wrong type, shape or size, and stores nothing', async () => {
    const thumb = await image(132, 396)
    const cases: [string, Buffer][] = [
      ['invalid_upload', Buffer.from('not a template')],
      ['unsupported_type', frame(await image(1400, 4200, 'png'), thumb)],
      ['unsupported_type', frame(Buffer.from('<svg/>'), thumb)],
      ['unsupported_shape', frame(await image(1400, 2100), thumb)],
      ['invalid_size', frame(await image(700, 2100), thumb)],
      ['invalid_size', frame(await image(1400, 4200), await image(396, 396))],
    ]
    for (const [error, body] of cases) {
      const reply = await call('POST', '/admin/strip-templates', body)
      assert.equal(reply.status, 400, error)
      assert.equal(reply.body.error, error)
    }
    assert.equal(stored.size, 0)
    assert.equal(await prisma.stripTemplate.count(), 0)
  })

  it('is for admins only', async () => {
    const res = await fetch(`${base}/admin/strip-templates`, { method: 'POST' })
    assert.equal(res.status, 401)
  })
})

describe('publishing', () => {
  it('refuses until everything is filled in, then shows at once', async () => {
    const item = await draft()
    const early = await patch(item, { published: true })
    assert.equal(early.status, 400)
    assert.deepEqual(early.body, {
      error: 'not_publishable',
      missing: ['nameEn', 'nameId', 'category', 'slots'],
    })

    const done = await patch(item, { ...ready, published: true })
    assert.equal(done.status, 200, JSON.stringify(done.body))
    assert.deepEqual(await listed(), [
      {
        id: item.id,
        names: { en: 'Mom', id: 'Ibu' },
        layout: '4x1',
        category: 'seasonal',
        aspect: 1400 / 4200,
        slots,
        footer: null,
        artUrl: item.artUrl,
        thumbUrl: item.thumbUrl,
      },
    ])

    // Live, it can't be emptied; unpublished, it goes at once.
    assert.equal((await patch(item, { slots: null })).body.error, 'not_publishable')
    assert.equal((await patch(item, { published: false })).status, 200)
    assert.deepEqual(await listed(), [])
  })

  it('follows the season', async () => {
    const day = 86_400_000
    const at = (offset: number) => new Date(Date.now() + offset).toISOString()
    const item = await draft()
    await patch(item, { ...ready, published: true, startsAt: at(day), endsAt: at(2 * day) })
    assert.equal((await listed()).length, 0, 'scheduled')
    await patch(item, { startsAt: at(-day) })
    assert.equal((await listed()).length, 1, 'live')
    await patch(item, { startsAt: at(-2 * day), endsAt: at(-day) })
    assert.equal((await listed()).length, 0, 'ended')
    const backwards = await patch(item, { startsAt: at(day), endsAt: at(-day) })
    assert.deepEqual(backwards.body, { error: 'invalid_input', field: 'endsAt' })
  })

  it('stops at 20, not counting ended seasons', async () => {
    const item = await draft()
    const row = {
      ...{ nameEn: 'x', nameId: 'x', category: 'cute', layout: '4x1', slots },
      ...{ width: 1400, height: 4200, artKey: 'a', thumbKey: 't', publishedAt: new Date() },
    }
    await prisma.stripTemplate.createMany({ data: Array.from({ length: 20 }, () => row) })
    const full = await patch(item, { ...ready, published: true })
    assert.equal(full.status, 409)
    assert.equal(full.body.error, 'templates_full')

    const one = await prisma.stripTemplate.findFirstOrThrow({ where: { artKey: 'a' } })
    await prisma.stripTemplate.update({ where: { id: one.id }, data: { endsAt: new Date(0) } })
    assert.equal((await patch(item, { ...ready, published: true })).status, 200)
    // Bringing the ended one back needs a place too.
    const revived = await call('PATCH', `/admin/strip-templates/${one.id}`, { endsAt: null })
    assert.equal(revived.body.error, 'templates_full')
  })
})

describe('deleting', () => {
  it('removes a draft and its files', async () => {
    const item = await draft()
    assert.equal((await call('DELETE', `/admin/strip-templates/${item.id}`)).status, 204)
    assert.equal(stored.size, 0)
    assert.equal((await call('GET', `/admin/strip-templates/${item.id}`)).status, 404)
  })

  it('keeps one that was ever published', async () => {
    const item = await draft()
    await patch(item, { ...ready, published: true })
    await patch(item, { published: false })
    const reply = await call('DELETE', `/admin/strip-templates/${item.id}`)
    assert.equal(reply.status, 409)
    assert.equal(reply.body.error, 'already_published')
    assert.equal(stored.size, 2)
  })
})

describe('the console list', () => {
  it('shows drafts, the count and the cap', async () => {
    await draft()
    const { body } = await call('GET', '/admin/strip-templates')
    assert.equal((body.items as Item[]).length, 1)
    assert.equal(body.published, 0)
    assert.equal(body.maxPublished, 20)
  })
})

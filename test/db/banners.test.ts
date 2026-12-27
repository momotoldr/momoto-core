// Landing banners from an empty draft to the public list, through the real routes, with a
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

type Item = Record<string, unknown> & { id: string; images: Record<string, string | null> }

let server: Server
let base: string
let headers: Record<string, string>

async function call(method: string, path: string, body?: unknown) {
  const raw = Buffer.isBuffer(body)
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...headers,
      'content-type': raw ? 'image/webp' : 'application/json',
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
    data: { username: `bnr${Date.now() % 1e9}`, displayName: 'Bnr', role: 'ADMIN' },
  })
  headers = { authorization: `Bearer ${signAccessToken(user.id)}` }
  const { body } = await call('POST', '/admin/mfa/enroll', {})
  const code = totpCode(body.secret as string, totpStep(Date.now()))
  const confirmed = await call('POST', '/admin/mfa/enroll/confirm', { code })
  headers['x-admin-session'] = confirmed.body.token as string
})

beforeEach(async () => {
  await prisma.banner.deleteMany()
  stored.clear()
})

after(async () => {
  await prisma.banner.deleteMany()
  await new Promise((resolve) => server.close(resolve))
  await new Promise((resolve) => r2.close(resolve))
  await prisma.$disconnect()
})

const image = (width: number, height: number, format: 'webp' | 'png' = 'webp') =>
  sharp({ create: { width, height, channels: 3, background: '#fce7f3' } })
    .toFormat(format)
    .toBuffer()

const SIZES = {
  'id-wide': [2400, 480],
  'id-phone': [1200, 600],
  'en-wide': [2400, 480],
  'en-phone': [1200, 600],
} as const
type Slot = keyof typeof SIZES

const words = { altEn: 'New strips', altId: 'Strip baru' }

async function draft(...slots: Slot[]): Promise<Item> {
  const reply = await call('POST', '/admin/banners', {})
  assert.equal(reply.status, 201)
  let item = reply.body.item as Item
  for (const slot of slots) item = (await put(item, slot)).body.item as Item
  return item
}

const art = (slot: Slot) => image(SIZES[slot][0], SIZES[slot][1])
const put = async (item: Item, slot: string, body?: Buffer) =>
  call('PUT', `/admin/banners/${item.id}/images/${slot}`, body ?? (await art(slot as Slot)))
const patch = (item: Item, body: object) => call('PATCH', `/admin/banners/${item.id}`, body)
const listed = async () => (await call('GET', '/banners')).body.items as Item[]

describe('images', () => {
  it('stores one under its own name, and replacing it removes the old file', async () => {
    const item = await draft('id-wide')
    const first = item.images['id-wide']!
    assert.match(first, /^https:\/\/media\.test\/banners\/[\w-]+\.webp$/)
    assert.equal(item.images['id-phone'], null)
    assert.equal(stored.size, 1)

    const again = (await put(item, 'id-wide')).body.item as Item
    assert.notEqual(again.images['id-wide'], first)
    assert.equal(stored.size, 1)
  })

  it('refuses the wrong type, size or name, and stores nothing', async () => {
    const item = await draft()
    const cases: [number, string, string, Buffer][] = [
      [400, 'unsupported_type', 'id-wide', await image(2400, 480, 'png')],
      [400, 'unsupported_type', 'id-wide', Buffer.from('<svg/>')],
      [400, 'invalid_size', 'id-wide', await image(1200, 600)],
      [400, 'invalid_size', 'id-phone', await image(800, 400)],
      [413, 'payload_too_large', 'id-wide', Buffer.alloc(1024 * 1024 + 1)],
      [404, 'not_found', 'fr-wide', await image(2400, 480)],
    ]
    for (const [status, error, slot, body] of cases) {
      const reply = await put(item, slot, body)
      assert.deepEqual([reply.status, reply.body.error], [status, error])
    }
    assert.equal((await put({ ...item, id: 'nope' }, 'id-wide')).status, 404)
    assert.equal(stored.size, 0)
  })

  it('keeps one file per image when two uploads of it overlap', async () => {
    const item = await draft()
    const replies = await Promise.all([put(item, 'id-wide'), put(item, 'id-wide')])
    assert.ok(replies.some((reply) => reply.status === 200))
    assert.ok(replies.every((reply) => reply.status === 200 || reply.body.error === 'conflict'))
    assert.equal(stored.size, 1)
  })

  it('are for admins only', async () => {
    for (const method of ['GET', 'POST']) {
      assert.equal((await fetch(`${base}/admin/banners`, { method })).status, 401)
    }
  })
})

describe('publishing', () => {
  it('needs both descriptions and every image, then shows at once', async () => {
    const item = await draft('id-wide', 'id-phone')
    const early = await patch(item, { published: true })
    assert.equal(early.status, 400)
    assert.deepEqual(early.body, {
      error: 'not_publishable',
      missing: ['altEn', 'altId', 'en-wide', 'en-phone'],
    })
    assert.deepEqual(await listed(), [])

    await put(item, 'en-wide')
    const full = (await put(item, 'en-phone')).body.item as Item
    const done = await patch(item, { ...words, destination: 'photobooth', published: true })
    assert.equal(done.status, 200, JSON.stringify(done.body))
    assert.deepEqual(await listed(), [
      {
        id: item.id,
        alt: { en: 'New strips', id: 'Strip baru' },
        destination: 'photobooth',
        images: {
          en: { wide: full.images['en-wide'], phone: full.images['en-phone'] },
          id: { wide: full.images['id-wide'], phone: full.images['id-phone'] },
        },
      },
    ])

    assert.equal((await patch(item, { altEn: '' })).body.error, 'not_publishable')
    assert.equal((await patch(item, { published: false })).status, 200)
    assert.deepEqual(await listed(), [])
  })

  it('takes two images when both languages share them', async () => {
    const item = await draft('id-wide', 'id-phone')
    const done = await patch(item, { ...words, sameArt: true, published: true })
    assert.equal(done.status, 200, JSON.stringify(done.body))
    const [shown] = await listed()
    const images = shown!.images as unknown as Record<string, unknown>
    assert.deepEqual(images.en, images.id)
    // Turning it off would leave English visitors without art.
    assert.equal((await patch(item, { sameArt: false })).body.error, 'not_publishable')
  })

  it('locks the art while published', async () => {
    const item = await draft('id-wide', 'id-phone')
    await patch(item, { ...words, sameArt: true, published: true })
    const reply = await put(item, 'id-wide')
    assert.deepEqual([reply.status, reply.body.error], [409, 'published'])
    assert.equal(stored.size, 2)
  })

  it('follows the season, and the order', async () => {
    const day = 86_400_000
    const at = (offset: number) => new Date(Date.now() + offset).toISOString()
    const live = { ...words, sameArt: true, published: true }
    const second = await draft('id-wide', 'id-phone')
    const first = await draft('id-wide', 'id-phone')
    await patch(second, { ...live, sortOrder: 2 })
    await patch(first, { ...live, sortOrder: 1, startsAt: at(-day), endsAt: at(day) })
    assert.deepEqual(
      (await listed()).map((item) => item.id),
      [first.id, second.id],
    )
    await patch(first, { startsAt: at(day / 2) })
    assert.deepEqual(
      (await listed()).map((item) => item.id),
      [second.id],
    )
    const backwards = await patch(first, { endsAt: at(0) })
    assert.deepEqual(backwards.body, { error: 'invalid_input', field: 'endsAt' })
  })

  it('stops at 5, not counting ended seasons', async () => {
    const item = await draft('id-wide', 'id-phone')
    const row = {
      ...words,
      sameArt: true,
      idWideKey: 'a',
      idPhoneKey: 'b',
      publishedAt: new Date(),
    }
    await prisma.banner.createMany({ data: Array.from({ length: 5 }, () => row) })
    const publish = () => patch(item, { ...words, sameArt: true, published: true })
    const full = await publish()
    assert.deepEqual([full.status, full.body.error], [409, 'banners_full'])

    const one = await prisma.banner.findFirstOrThrow({ where: { idWideKey: 'a' } })
    await prisma.banner.update({ where: { id: one.id }, data: { endsAt: new Date(0) } })
    assert.equal((await publish()).status, 200)
  })
})

describe('deleting', () => {
  it('waits until it is unpublished, then removes every file', async () => {
    const item = await draft('id-wide', 'id-phone', 'en-wide')
    await patch(item, { ...words, sameArt: true, published: true })
    const early = await call('DELETE', `/admin/banners/${item.id}`)
    assert.deepEqual([early.status, early.body.error], [409, 'published'])
    assert.equal(stored.size, 3)

    await patch(item, { published: false })
    assert.equal((await call('DELETE', `/admin/banners/${item.id}`)).status, 204)
    assert.equal(stored.size, 0)
    assert.equal((await call('GET', `/admin/banners/${item.id}`)).status, 404)
  })
})

describe('the console list', () => {
  it('shows drafts, the count and the cap', async () => {
    await draft()
    const { body } = await call('GET', '/admin/banners')
    assert.equal((body.items as Item[]).length, 1)
    assert.equal(body.published, 0)
    assert.equal(body.maxPublished, 5)
  })
})

/**
 * Run the API against a stand-in for R2 that keeps its files on this computer.
 *
 *   npm run dev:local-r2
 *
 * For working on uploads without a bucket, or without writing test files to the staging ones
 * `.env.local` points at. Starts the stand-in, then `npm run dev` with every R2 setting
 * replaced by it. Files go to `.local-r2/` (git-ignored); delete it to start clean.
 *
 * It answers just what the API and the browser use, checks no signatures and allows any
 * origin, so it proves nothing about tokens, CORS or caching: `npm run check:r2` does, against
 * the real thing. It listens on this computer only.
 */
import { spawn } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, join, resolve, sep } from 'node:path'

const PORT = Number(process.env.LOCAL_R2_PORT) || 9100
const ROOT = resolve('.local-r2')
const ORIGIN = `http://localhost:${PORT}`

/** The file for `/<bucket>/<key>`, or null when it would fall outside `ROOT`. */
function fileFor(pathname: string): string | null {
  const file = resolve(join(ROOT, decodeURIComponent(pathname)))
  return file.startsWith(ROOT + sep) ? file : null
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/** The bytes, with their type beside them in `<file>.type`. */
async function save(file: string, bytes: Buffer, type: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await Promise.all([writeFile(file, bytes), writeFile(`${file}.type`, type)])
}

async function load(file: string): Promise<{ bytes: Buffer; type: string } | null> {
  try {
    const [bytes, type] = await Promise.all([readFile(file), readFile(`${file}.type`, 'utf8')])
    return { bytes, type }
  } catch {
    return null
  }
}

const remove = (file: string) =>
  Promise.all([rm(file, { force: true }), rm(`${file}.type`, { force: true })])

function xml(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'content-type': 'application/xml' })
  res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`)
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', ORIGIN)
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-methods', 'GET, HEAD, PUT')
  res.setHeader('access-control-allow-headers', '*')
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return
  }

  // DeleteObjects: the keys come in the body.
  if (req.method === 'POST' && url.searchParams.has('delete')) {
    const body = (await readBody(req)).toString()
    for (const [, key] of body.matchAll(/<Key>(.*?)<\/Key>/g)) {
      const file = fileFor(`${url.pathname}/${key}`)
      if (file) await remove(file)
    }
    xml(res, 200, '<DeleteResult></DeleteResult>')
    return
  }

  const file = fileFor(url.pathname)
  if (!file) {
    res.writeHead(400).end()
    return
  }

  if (req.method === 'PUT') {
    const type = req.headers['content-type'] ?? 'application/octet-stream'
    const source = req.headers['x-amz-copy-source']
    if (typeof source === 'string') {
      const from = fileFor(`/${source.replace(/^\//, '')}`)
      const object = from && (await load(from))
      if (!object) {
        xml(res, 404, '<Error><Code>NoSuchKey</Code></Error>')
        return
      }
      await save(file, object.bytes, type)
      xml(res, 200, '<CopyObjectResult><ETag>"local"</ETag></CopyObjectResult>')
      return
    }
    await save(file, await readBody(req), type)
    res.writeHead(200, { etag: '"local"' }).end()
    return
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    const object = await load(file)
    if (!object) {
      xml(res, 404, '<Error><Code>NoSuchKey</Code></Error>')
      return
    }
    const disposition = url.searchParams.get('response-content-disposition')
    res.writeHead(200, {
      'content-type': url.searchParams.get('response-content-type') ?? object.type,
      'content-length': object.bytes.length,
      ...(disposition ? { 'content-disposition': disposition } : {}),
    })
    res.end(req.method === 'HEAD' ? undefined : object.bytes)
    return
  }
  res.writeHead(405).end()
}

const server = createServer((req, res) => {
  handle(req, res).catch((err: unknown) => {
    console.error('local R2:', err)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  })
})

server.listen(PORT, 'localhost', () => {
  console.log(`local R2 on ${ORIGIN}, files in ${ROOT}`)
  const api = spawn('npm', ['run', 'dev'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      R2_ENDPOINT: ORIGIN,
      R2_ACCOUNT_ID: 'local',
      R2_ACCESS_KEY_ID: 'local',
      R2_SECRET_ACCESS_KEY: 'local',
      R2_BUCKET: 'strips',
      R2_PRINT_BUCKET: 'prints',
      R2_AVATAR_BUCKET: 'avatars',
      R2_SCRAPBOOK_BUCKET: 'scrapbooks',
      R2_MEDIA_BUCKET: 'media',
      R2_PUBLIC_BASE_URL: `${ORIGIN}/strips`,
      R2_AVATAR_PUBLIC_BASE_URL: `${ORIGIN}/avatars`,
      R2_MEDIA_PUBLIC_BASE_URL: `${ORIGIN}/media`,
    },
  })
  const stop = () => api.kill('SIGTERM')
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  api.on('exit', (code) => process.exit(code ?? 0))
})

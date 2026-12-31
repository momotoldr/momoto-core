// Side-effect import: reads .env.local + .env into process.env. Must stay above every
// other import here, and `src/index.ts` imports it first of all for the same reason.
import './loadEnv.js'

import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'

import { logger } from '../lib/logger.js'
import type { PaymentMethod } from '../payments/midtrans.js'
import type { AdminFeeRule } from '../promos/pricing.js'

export interface Env {
  port: number
  corsOrigins: string[]
  /** How many reverse-proxy hops sit in front of us (Express `trust proxy`). */
  trustProxy: number
  /**
   * A header carrying the visitor's address, set by the CDN in front of us — behind
   * Cloudflare, `cf-connecting-ip`. Wins over `req.ip`, which behind Cloudflare + Railway
   * never resolves to the visitor. See `lib/clientIp.ts`.
   */
  clientIpHeader: string | null
  // Rooms, session timing and TURN live in momoto-realtime's config, not here.
  // ── Auth ──
  /**
   * Derives the upload-grant key, and signs access tokens until `jwtKeyPair` is set.
   * Never needs to be shared once it is.
   */
  jwtSecret: string
  /**
   * Signs access tokens (ES256) when set, so that only this service can mint a login.
   * The other services hold just the public half, and core stops accepting HS256.
   */
  jwtKeyPair: { privateKey: KeyObject; publicKey: KeyObject } | null
  /** How long an admin stays in after a 6-digit code. */
  adminSessionTtlSeconds: number
  /** Password hashes running at once. Below the thread pool, so they can't fill it. */
  passwordHashMaxConcurrent: number
  /** How long a login may wait for a turn. Under the frontend's 10 s request timeout. */
  passwordHashMaxWaitMs: number
  jwtAccessTtlSeconds: number
  jwtRefreshTtlSeconds: number
  googleClientId: string | null
  /**
   * Lets `POST /auth/google` redeem the authorization code the FE's custom button
   * gets from Google's popup. Null keeps that path off (503 `google_not_configured`);
   * an ID token, which needs no secret, is still accepted either way.
   */
  googleClientSecret: string | null
  /**
   * Kill switch for Google sign-in (`GOOGLE_AUTH_ENABLED`). On unless set to `false`, so
   * an environment that already has the client id + secret keeps working without a new
   * variable. Off, `POST /auth/google` answers 503 `google_not_configured` — the
   * enforcement half; the FE's `VITE_GOOGLE_AUTH_ENABLED` only hides the button.
   */
  googleAuthEnabled: boolean
  cookieSecure: boolean
  // ── Transactional email ──
  /**
   * Where `momoto-notify` lives. Null when unconfigured, which is not an error: the
   * client logs the message it would have sent (link included), so local development
   * needs neither a mailbox nor a second process running.
   */
  notify: NotifyConfig | null
  /**
   * Public origin of the **frontend**, used to build the links we mail.
   *
   * Never derive these from a request's `Host` header: an attacker who can set that
   * header gets us to mail a victim a link pointing at their own server, with the
   * victim's single-use token in it. Defaults to the first CORS origin, which is the
   * frontend by definition.
   */
  appBaseUrl: string
  /** How long an address-verification link stays good. */
  emailVerifyTtlHours: number
  /**
   * How long a password-reset link stays good. Much shorter than the verification
   * link: this one is a credential that can take over the account, and it sits in an
   * inbox where a shoulder-surfer or a synced device can reach it.
   */
  passwordResetTtlMinutes: number
  // ── Payments (Midtrans Snap) ──
  /** Midtrans server key (secret, server-only). Null disables payments. */
  midtransServerKey: string | null
  /** Midtrans client key (safe to expose; the FE has its own copy). */
  midtransClientKey: string | null
  /** Hit Midtrans production endpoints (vs sandbox). */
  midtransIsProduction: boolean
  /**
   * Payment channels checkout offers (`enabledPaymentMethods`). `/charge` refuses any
   * other, and the quote tells the cart which to show. Empty = every channel we support.
   * Kept configurable because a channel must be activated per Midtrans environment —
   * sandbox enables everything, production only what has been approved — and so one can
   * be switched off without a release (ShopeePay, user 2026-11-02).
   */
  midtransEnabledPayments: string[]
  /** Price to unlock a strip's clean download/print, in whole rupiah. */
  stripPrintPriceIdr: number
  /**
   * The admin fee each payment method adds to an order (user, 2026-11-02), from
   * `ADMIN_FEE_<METHOD>`. Null means that method charges none.
   */
  adminFees: Record<PaymentMethod, AdminFeeRule | null>
  /** True when PAYMENTS_ENABLED=true and both Midtrans keys are set. */
  paymentsEnabled: boolean
  /**
   * Whether items may be unlocked without paying: the stand-in for checkout while payments
   * are dark. Its own switch on purpose. It used to be "payments are off", so losing the
   * flag or either Midtrans key handed every clean copy out for free.
   */
  freeUnlockEnabled: boolean
  /** Per-address backstop across the whole API, per minute. See `globalRateLimit`. */
  apiRateLimitPerMinute: number
  /**
   * How many *unpaid* strips one user may keep at a time. Paid strips are exempt —
   * the cap limits free storage, and nothing someone bought is ever refused or
   * counted against them here. (Paid strips have their own, separate ceiling: see
   * `galleryMaxItems`. Keeping them out of *this* count is what stops a full
   * gallery from blocking a capture.)
   *
   * Keep in step with the frontend's VITE_STRIP_MAX_ITEMS, which bounds the
   * signed-out IndexedDB cache: set higher there and a guest caches strips this
   * server will refuse on sign-in, stranding them in their browser.
   */
  stripMaxItems: number
  /**
   * How many **paid** strips one user may keep in the gallery at a time.
   *
   * The counterpart to `stripMaxItems`, and deliberately a separate number: that
   * one caps the cart (unpaid strips awaiting an unlock), this one caps the
   * library of unlocked ones. A full gallery must never block *saving* a strip to
   * the cart — only unlocking one — so the two caps never read each other.
   *
   * Enforced before money moves (at checkout and at the free unlock), never in the
   * Midtrans webhook: once a payment has settled the strip is flipped paid even if
   * that lands over the cap, because refusing would leave the user charged with
   * nothing to show. Nothing already unlocked is ever auto-evicted.
   */
  galleryMaxItems: number
  // ── Scrapbooks (docs/PLAN-scrapbook.md) ──
  /**
   * Price of one scrapbook, in whole rupiah, or null while it hasn't been decided.
   *
   * **No default on purpose.** A made-up fallback would be charged the moment payments
   * were on; null instead makes scrapbook checkout answer `503 scrapbook_price_unset`.
   * It deliberately doesn't refuse to boot: staging runs with payments on, and the rest
   * of checkout (strips) must keep working while this one price is still open.
   */
  scrapbookPriceIdr: number | null
  /**
   * How many scrapbooks one user may hold at a time: drafts, finished and paid alike
   * (removed ones don't count). Separate from both strip caps — a scrapbook never lives
   * in the cart or the gallery. Checked at create.
   */
  scrapbookMaxItems: number
  /**
   * Ceiling on a finished scrapbook's PDF. Expected ~2 MB for flat vector art (plan
   * §7a); this is the backstop, and what the presigned PUT signs as the most it allows.
   */
  scrapbookPdfMaxBytes: number
  // ── Soft-launch promos (docs/PLAN-promos.md) ──
  // Each promo has its own flag (user, 2026-10-27), and each flag is a total kill switch:
  // off means no earning and no promo pricing. The FE has its own UI flag per promo.
  /** Promo A, partner buy 1 get 1: links earn the reward and checkout spends it. */
  partnerPromoEnabled: boolean
  /** When links stop *earning* the reward. Rewards already earned stay usable. */
  partnerPromoEndsAt: Date | null
  /** How recently one of the two accounts must have been created for a link to earn it. */
  promoNewAccountDays: number
  /**
   * Promo B, scrapbook bundle: one finished scrapbook + 3 unpaid strips in one checkout,
   * at a discount (user, 2026-10-27).
   */
  bundlePromoEnabled: boolean
  /**
   * That discount, as a whole percentage off the four items' list price (user, 2026-10-27:
   * 25%) — so it follows strip and scrapbook price changes. No default: with the flag on
   * and this unset, the bundle counts as off (and boot logs a warning).
   */
  bundleDiscountPercent: number | null
  /** When books go back to list price. */
  bundleEndsAt: Date | null
  /**
   * Promo C, the strip pack (New Year 2027, user 2026-12-31): any 3 unpaid strips in one
   * checkout for `packPriceIdr`, a fixed price rather than a percentage because the offer
   * *is* the number. Off is total; so is flag on with no price.
   */
  packPromoEnabled: boolean
  /** Three strips together, whole rupiah. No default. */
  packPriceIdr: number | null
  /** When the pack price stops applying. Null = no end. */
  packEndsAt: Date | null
  // ── Inactive-account deletion (docs/PLAN-inactive-accounts.md) ──
  /**
   * Whether the hourly job actually warns and deletes. Off by default: the job then only
   * logs how many accounts it *would* warn and delete (`inactive.dryrun`), so the real
   * numbers are visible before anything is switched on.
   */
  inactiveDeleteEnabled: boolean
  /** Days without activity before an account with a verified email is deleted. */
  inactiveDeleteDays: number
  /**
   * Days without activity before an account with no verified email is deleted. It can't
   * be warned, so it gets longer (user, 2026-11-03: 180).
   */
  inactiveDeleteSilentDays: number
  /** Most accounts deleted per hourly run, so a first enable spreads its R2 deletes out. */
  inactiveDeleteMaxPerRun: number
  // ── Object storage (Cloudflare R2) ──
  /** R2 connection, or null when strip bytes should stay in Postgres. */
  r2: R2Config | null
}

/**
 * Cloudflare R2 (S3-compatible) settings for the images we store. All-or-nothing:
 * either every required field is present and new images are written to a bucket, or
 * `env.r2` is null (strips then refuse; avatars fall back to Postgres).
 */
export interface R2Config {
  endpoint: string
  accessKeyId: string
  secretAccessKey: string
  /** Bucket holding the watermarked strips — safe to expose publicly. */
  bucket: string
  /** Bucket holding the clean, paid copies — must NOT be publicly readable. */
  printBucket: string
  /**
   * Bucket holding uploaded avatars — their own, never the strips bucket. Publicly
   * readable, like `bucket`: an avatar goes in an `<img src>` and has never been
   * authenticated.
   */
  avatarBucket: string
  /**
   * Public CDN origin for `bucket` (R2 public dev URL or a custom domain). When set,
   * strip URLs point straight at Cloudflare and image loads never reach this server.
   */
  publicBaseUrl: string | null
  /**
   * Public CDN origin for `avatarBucket`. A Cloudflare custom domain maps to exactly
   * one bucket, so this can never be `publicBaseUrl` — that origin serves the strips
   * bucket, which the avatars are not in.
   *
   * Null is a supported choice, not a broken one: avatars then stream out of the
   * bucket through `GET /avatars/:userId` instead of off the edge.
   */
  avatarPublicBaseUrl: string | null
  /**
   * Bucket holding everything a scrapbook stores — the finished PDFs, their covers, and
   * the scrapbook's own `incoming/` uploads (docs/PLAN-scrapbook.md). **Private**, like
   * the print bucket: covers reach the browser through signed URLs, never a public origin.
   *
   * Null when unset, which is not a boot error: scrapbook storage then answers
   * `503 storage_unavailable` and the rest of the API is unaffected. Never defaulted to
   * another bucket — scrapbooks were moved out of the strip buckets on purpose (user
   * decision, 2026-10-17), and a missing variable must not quietly put them back.
   */
  scrapbookBucket: string | null
  /**
   * **Public** bucket for what admins upload in the portal — strip templates and landing
   * banners — and the CDN origin it is served from (docs/PLAN-template-uploads.md §2). Set
   * together or not at all. Null means uploads answer `503 storage_unavailable`, the public
   * lists are empty and the app shows only its built-in templates and banners.
   */
  media: { bucket: string; publicBaseUrl: string } | null
}

/** Connection to the notification service. */
export interface NotifyConfig {
  /** Base URL, no trailing slash — e.g. `https://notify.momotoldr.com`. */
  url: string
  /**
   * Shared secret sent as `Authorization: Bearer …`.
   *
   * Null is tolerated so a local service can run without one, but over any real
   * network an unauthenticated send endpoint is a spam relay wearing our domain's
   * reputation — see the same warning in the service's own config.
   */
  apiKey: string | null
}

const DEFAULT_DEV_ORIGIN = 'http://localhost:5173'

function parseCsv(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function parseOrigins(raw: string | undefined): string[] {
  const origins = (raw ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)

  if (origins.length === 0) {
    // No allowlist configured — fall back to the Vite dev origin so local dev works,
    // but make it loud: production MUST set CORS_ORIGINS explicitly.
    logger.warn('config.cors.default', {
      msg: 'CORS_ORIGINS not set; defaulting to the dev origin. Set it in production.',
      origin: DEFAULT_DEV_ORIGIN,
    })
    return [DEFAULT_DEV_ORIGIN]
  }
  return origins
}

function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid ${name}: "${raw}" (expected a positive integer)`)
  }
  return n
}

/** Like `positiveInt`, but unset means null rather than a fallback. */
function optionalPositiveInt(name: string, raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null
  return positiveInt(name, raw, 0)
}

function nonNegativeInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`Invalid ${name}: "${raw}" (expected a non-negative integer)`)
  }
  return n
}

/** An optional whole percentage, 1–99. Unset means null; anything else refuses to boot. */
function optionalPercent(name: string, raw: string | undefined): number | null {
  const n = optionalPositiveInt(name, raw)
  if (n !== null && n >= 100) {
    throw new Error(`Invalid ${name}: "${raw}" (expected a whole percentage from 1 to 99)`)
  }
  return n
}

/**
 * One payment method's admin fee: `1000` (flat rupiah), `0.7%` (of the order after
 * promos, up to two decimals), or both as `1000+0.7%`. Unset or `0` means no fee;
 * anything else refuses to boot.
 */
function optionalAdminFee(name: string, raw: string | undefined): AdminFeeRule | null {
  if (raw === undefined || raw.trim() === '') return null
  const rule: AdminFeeRule = { flat: 0, basisPoints: 0 }
  const seen = new Set<string>()
  for (const part of raw.split('+').map((p) => p.trim())) {
    const percent = /^(\d{1,2}(?:\.\d{1,2})?)%$/.exec(part)
    const kind = percent ? 'percent' : /^\d+$/.test(part) ? 'flat' : null
    if (!kind || seen.has(kind)) {
      throw new Error(
        `Invalid ${name}: "${raw}" (expected rupiah, a percentage, or both — 1000, 0.7%, 1000+0.7%)`,
      )
    }
    seen.add(kind)
    if (percent) rule.basisPoints = Math.round(Number(percent[1]) * 100)
    else rule.flat = Number(part)
  }
  return rule.flat === 0 && rule.basisPoints === 0 ? null : rule
}

/** An optional ISO date-time. Unset means null; anything unparseable refuses to boot. */
function optionalDate(name: string, raw: string | undefined): Date | null {
  if (raw === undefined || raw.trim() === '') return null
  const date = new Date(raw.trim())
  if (Number.isNaN(date.getTime())) {
    throw new Error(
      `Invalid ${name}: "${raw}" (expected an ISO date-time, e.g. 2026-11-30T23:59:59+07:00)`,
    )
  }
  return date
}

/** Require a non-empty secret from the environment (never hardcode secrets). */
function requiredSecret(name: string, raw: string | undefined): string {
  const value = raw?.trim()
  if (!value) {
    throw new Error(`Missing ${name}: set it in the environment (see .env.example).`)
  }
  return value
}

/**
 * The P-256 signing key from `JWT_PRIVATE_KEY`, or null while the service still signs with
 * HS256. A PEM (real or `\n`-escaped newlines) or the same PEM in base64, which is the
 * easiest form to paste into a platform's variables. A key we can't use stops the boot,
 * and the message never repeats the value.
 */
function parseJwtKeyPair(raw: string | undefined): Env['jwtKeyPair'] {
  const value = raw?.trim()
  if (!value) return null
  const pem = value.includes('-----BEGIN')
    ? value.replace(/\\n/g, '\n')
    : Buffer.from(value, 'base64').toString('utf8')
  let privateKey: KeyObject
  try {
    privateKey = createPrivateKey(pem)
  } catch {
    throw new Error('Invalid JWT_PRIVATE_KEY: not a readable private key.')
  }
  if (privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('Invalid JWT_PRIVATE_KEY: expected an EC key on the P-256 curve.')
  }
  return { privateKey, publicKey: createPublicKey(privateKey) }
}

/**
 * Read the R2 configuration, or null when it isn't set up (bytes stay in Postgres).
 *
 * Presence is decided by the account id alone, so a half-filled config fails loudly
 * at startup instead of silently falling back to the database — an operator who set
 * three of five variables meant to enable storage, and would otherwise only find out
 * when their backups kept growing.
 */
function parseR2(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim()
  if (!accountId) return null

  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null
  const bucket = requiredSecret('R2_BUCKET', process.env.R2_BUCKET)
  const printBucket = process.env.R2_PRINT_BUCKET?.trim()

  // The clean copy is the paid deliverable, so it must never sit in a bucket the
  // world can read. Sharing one bucket is only safe while nothing is public — once
  // a public base URL exists, a separate private bucket is mandatory, not advisory.
  if (publicBaseUrl && !printBucket) {
    throw new Error(
      'Missing R2_PRINT_BUCKET: R2_PUBLIC_BASE_URL makes R2_BUCKET publicly readable, ' +
        'so the clean (paid) strips need their own non-public bucket.',
    )
  }
  if (printBucket && printBucket === bucket && publicBaseUrl) {
    throw new Error('R2_PRINT_BUCKET must differ from R2_BUCKET when R2_PUBLIC_BASE_URL is set.')
  }

  // Avatars get their own bucket, and it is required rather than defaulted: there is
  // no sensible fallback. Silently sharing the strips bucket is what this replaced,
  // and quietly resuming it on a missing variable would put avatars somewhere the
  // operator didn't ask for and wouldn't think to look.
  const avatarBucket = requiredSecret('R2_AVATAR_BUCKET', process.env.R2_AVATAR_BUCKET)
  const avatarPublicBaseUrl =
    process.env.R2_AVATAR_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null

  // Avatars are served to anyone with the URL. Putting them in the bucket reserved
  // for paid, gated copies would either expose that bucket or break avatars,
  // depending on which rule won — neither is a thing to discover in production.
  if (avatarBucket === printBucket) {
    throw new Error('R2_AVATAR_BUCKET must not be R2_PRINT_BUCKET: avatars are public.')
  }

  const scrapbookBucket = process.env.R2_SCRAPBOOK_BUCKET?.trim() || null
  // Its own bucket or nothing: sharing one would mix scrapbook objects (and its
  // `incoming/` lifecycle rule) back into a strip or avatar bucket.
  if (scrapbookBucket && [bucket, printBucket || bucket, avatarBucket].includes(scrapbookBucket)) {
    throw new Error(
      'R2_SCRAPBOOK_BUCKET must be its own bucket, not R2_BUCKET, R2_PRINT_BUCKET or R2_AVATAR_BUCKET.',
    )
  }

  const mediaBucket = process.env.R2_MEDIA_BUCKET?.trim() || null
  const mediaPublicBaseUrl =
    process.env.R2_MEDIA_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null
  // These images are only ever served off the CDN; there is no route that streams it. A
  // bucket without its origin would accept uploads nobody could see.
  if (!mediaBucket !== !mediaPublicBaseUrl) {
    throw new Error('Set R2_MEDIA_BUCKET and R2_MEDIA_PUBLIC_BASE_URL together, or neither.')
  }
  // It has a public origin, so sharing one with a private bucket would publish paid files.
  if (
    mediaBucket &&
    [bucket, printBucket || bucket, avatarBucket, scrapbookBucket].includes(mediaBucket)
  ) {
    throw new Error('R2_MEDIA_BUCKET must be its own bucket, not one of the other R2 buckets.')
  }

  return {
    endpoint: process.env.R2_ENDPOINT?.trim() || `https://${accountId}.r2.cloudflarestorage.com`,
    accessKeyId: requiredSecret('R2_ACCESS_KEY_ID', process.env.R2_ACCESS_KEY_ID),
    secretAccessKey: requiredSecret('R2_SECRET_ACCESS_KEY', process.env.R2_SECRET_ACCESS_KEY),
    bucket,
    printBucket: printBucket || bucket,
    avatarBucket,
    publicBaseUrl,
    avatarPublicBaseUrl,
    scrapbookBucket,
    media:
      mediaBucket && mediaPublicBaseUrl
        ? { bucket: mediaBucket, publicBaseUrl: mediaPublicBaseUrl }
        : null,
  }
}

/**
 * Read the notification service's location, or null when it isn't set up.
 *
 * Unset is the local-development default and is deliberately not an error: the client
 * logs what it would have sent so links stay clickable from the terminal. A deployed
 * environment must set both variables — mail silently going nowhere is the failure
 * this app can least afford to make quiet.
 */
function parseNotify(): NotifyConfig | null {
  const url = process.env.NOTIFY_URL?.trim().replace(/\/+$/, '')
  if (!url) return null

  // Validated here rather than at the first send. A URL with no scheme parses fine as
  // a string and fails only when `fetch` tries to use it — by which time the failure
  // is one line in a log, on a code path nobody is watching, for a message the user
  // was told was sent. Boot is the moment an operator is actually looking.
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(
      `Invalid NOTIFY_URL: "${url}" is not a URL — it needs a scheme, a host and a port.\n` +
        `Did you mean: http://${url}.railway.internal:3002 ?\n` +
        'On Railway private networking the port is mandatory: nothing proxies it for you.',
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid NOTIFY_URL: "${url}" must be http:// or https://.`)
  }
  if (!parsed.port && parsed.hostname.endsWith('.railway.internal')) {
    throw new Error(
      `Invalid NOTIFY_URL: "${url}" has no port.\n` +
        'Railway does not proxy private traffic, so the internal URL must name the port\n' +
        `the service listens on, e.g. ${url}:3002`,
    )
  }

  const apiKey = process.env.NOTIFY_API_KEY?.trim() || null
  if (!apiKey) {
    logger.warn('config.notify.unauthenticated', {
      msg: 'NOTIFY_URL is set without NOTIFY_API_KEY — the service will accept anyone.',
    })
  }
  return { url, apiKey }
}

/**
 * The origin every emailed link is built from.
 *
 * Falls back to the first CORS origin, which is the frontend by definition — but only
 * if that value is actually a URL. A bare host like `momotoldr.com` concatenates into
 * `momotoldr.com/verify-email?token=…`, which is not a link at all: the notification
 * service rejects it, and the user is told their mail was sent. Catching it here turns
 * a per-send 400 nobody sees into a startup failure naming the fix.
 */
function parseAppBaseUrl(corsOrigins: string[]): string {
  const raw = (process.env.APP_BASE_URL?.trim() || corsOrigins[0] || DEFAULT_DEV_ORIGIN).replace(
    /\/+$/,
    '',
  )
  const source = process.env.APP_BASE_URL?.trim() ? 'APP_BASE_URL' : 'CORS_ORIGINS[0]'

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(
      `Invalid ${source}: "${raw}" is not a URL — every emailed link is built from it.\n` +
        `Did you mean: https://${raw} ?\n` +
        'Set APP_BASE_URL explicitly to the frontend origin, scheme included.',
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${source}: "${raw}" must be http:// or https://.`)
  }
  return raw
}

/**
 * Resolved once: `parseOrigins` warns when the allowlist is missing, and both
 * `corsOrigins` and the `appBaseUrl` fallback read it. Calling it twice would log
 * that warning twice and imply two separate misconfigurations.
 */
const corsOrigins = parseOrigins(process.env.CORS_ORIGINS)

export const env: Env = {
  port: positiveInt('PORT', process.env.PORT, 3001),
  corsOrigins,
  // Number of proxies between the client and us, for `req.ip`. Behind Cloudflare no value
  // is right — the X-Forwarded-For reaching us holds no visitor address at all (measured
  // 2026-10-01) — so there the rate limits key on CLIENT_IP_HEADER instead, and this only
  // matters for the fallback. Railway alone = 1.
  trustProxy: nonNegativeInt('TRUST_PROXY', process.env.TRUST_PROXY, 1),
  clientIpHeader: process.env.CLIENT_IP_HEADER?.trim().toLowerCase() || null,
  jwtSecret: requiredSecret('JWT_SECRET', process.env.JWT_SECRET),
  jwtKeyPair: parseJwtKeyPair(process.env.JWT_PRIVATE_KEY),
  adminSessionTtlSeconds: positiveInt('ADMIN_SESSION_TTL', process.env.ADMIN_SESSION_TTL, 28_800),
  passwordHashMaxConcurrent: positiveInt(
    'PASSWORD_HASH_MAX_CONCURRENT',
    process.env.PASSWORD_HASH_MAX_CONCURRENT,
    3,
  ),
  passwordHashMaxWaitMs: positiveInt(
    'PASSWORD_HASH_MAX_WAIT_MS',
    process.env.PASSWORD_HASH_MAX_WAIT_MS,
    8_000,
  ),
  jwtAccessTtlSeconds: positiveInt('JWT_ACCESS_TTL', process.env.JWT_ACCESS_TTL, 3600),
  jwtRefreshTtlSeconds: positiveInt('JWT_REFRESH_TTL', process.env.JWT_REFRESH_TTL, 604_800),
  googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || null,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || null,
  googleAuthEnabled: process.env.GOOGLE_AUTH_ENABLED?.trim() !== 'false',
  // On in production unless explicitly turned off, so a missing variable can't send the
  // refresh token over plain HTTP.
  cookieSecure: process.env.COOKIE_SECURE
    ? process.env.COOKIE_SECURE.trim() === 'true'
    : process.env.NODE_ENV === 'production',
  notify: parseNotify(),
  appBaseUrl: parseAppBaseUrl(corsOrigins),
  emailVerifyTtlHours: positiveInt(
    'EMAIL_VERIFY_TTL_HOURS',
    process.env.EMAIL_VERIFY_TTL_HOURS,
    24,
  ),
  passwordResetTtlMinutes: positiveInt(
    'PASSWORD_RESET_TTL_MINUTES',
    process.env.PASSWORD_RESET_TTL_MINUTES,
    30,
  ),
  midtransServerKey: process.env.MIDTRANS_SERVER_KEY?.trim() || null,
  midtransClientKey: process.env.MIDTRANS_CLIENT_KEY?.trim() || null,
  midtransIsProduction: process.env.MIDTRANS_IS_PRODUCTION?.trim() === 'true',
  // ShopeePay is off by default until it's switched back on (user, 2026-11-02).
  midtransEnabledPayments: parseCsv(process.env.MIDTRANS_ENABLED_PAYMENTS ?? 'gopay,qris'),
  // Whole rupiah (IDR has no minor unit). Default Rp8.999 per strip.
  stripPrintPriceIdr: positiveInt('STRIP_PRINT_PRICE_IDR', process.env.STRIP_PRINT_PRICE_IDR, 8999),
  adminFees: {
    gopay: optionalAdminFee('ADMIN_FEE_GOPAY', process.env.ADMIN_FEE_GOPAY),
    shopeepay: optionalAdminFee('ADMIN_FEE_SHOPEEPAY', process.env.ADMIN_FEE_SHOPEEPAY),
    qris: optionalAdminFee('ADMIN_FEE_QRIS', process.env.ADMIN_FEE_QRIS),
  },
  // Explicit flag plus both Midtrans keys — so checkout can stay off even if keys exist.
  paymentsEnabled:
    process.env.PAYMENTS_ENABLED?.trim() === 'true' &&
    Boolean(process.env.MIDTRANS_SERVER_KEY?.trim() && process.env.MIDTRANS_CLIENT_KEY?.trim()),
  freeUnlockEnabled: process.env.FREE_UNLOCK_ENABLED?.trim() === 'true',
  apiRateLimitPerMinute: positiveInt(
    'API_RATE_LIMIT_PER_MINUTE',
    process.env.API_RATE_LIMIT_PER_MINUTE,
    1200,
  ),
  stripMaxItems: positiveInt('STRIP_MAX_ITEMS', process.env.STRIP_MAX_ITEMS, 5),
  galleryMaxItems: positiveInt('GALLERY_MAX_ITEMS', process.env.GALLERY_MAX_ITEMS, 25),
  scrapbookPriceIdr: optionalPositiveInt('SCRAPBOOK_PRICE_IDR', process.env.SCRAPBOOK_PRICE_IDR),
  scrapbookMaxItems: positiveInt('SCRAPBOOK_MAX_ITEMS', process.env.SCRAPBOOK_MAX_ITEMS, 5),
  scrapbookPdfMaxBytes: positiveInt(
    'SCRAPBOOK_PDF_MAX_BYTES',
    process.env.SCRAPBOOK_PDF_MAX_BYTES,
    12 * 1024 * 1024,
  ),
  partnerPromoEnabled: process.env.PARTNER_PROMO_ENABLED?.trim() === 'true',
  partnerPromoEndsAt: optionalDate('PARTNER_PROMO_ENDS_AT', process.env.PARTNER_PROMO_ENDS_AT),
  promoNewAccountDays: positiveInt('PROMO_NEW_ACCOUNT_DAYS', process.env.PROMO_NEW_ACCOUNT_DAYS, 7),
  bundlePromoEnabled: process.env.BUNDLE_PROMO_ENABLED?.trim() === 'true',
  bundleDiscountPercent: optionalPercent(
    'BUNDLE_DISCOUNT_PERCENT',
    process.env.BUNDLE_DISCOUNT_PERCENT,
  ),
  bundleEndsAt: optionalDate('BUNDLE_ENDS_AT', process.env.BUNDLE_ENDS_AT),
  packPromoEnabled: process.env.PACK_PROMO_ENABLED?.trim() === 'true',
  packPriceIdr: optionalPositiveInt('PACK_PRICE_IDR', process.env.PACK_PRICE_IDR),
  packEndsAt: optionalDate('PACK_ENDS_AT', process.env.PACK_ENDS_AT),
  inactiveDeleteEnabled: process.env.INACTIVE_DELETE_ENABLED?.trim() === 'true',
  inactiveDeleteDays: positiveInt('INACTIVE_DELETE_DAYS', process.env.INACTIVE_DELETE_DAYS, 90),
  inactiveDeleteSilentDays: positiveInt(
    'INACTIVE_DELETE_SILENT_DAYS',
    process.env.INACTIVE_DELETE_SILENT_DAYS,
    180,
  ),
  inactiveDeleteMaxPerRun: positiveInt(
    'INACTIVE_DELETE_MAX_PER_RUN',
    process.env.INACTIVE_DELETE_MAX_PER_RUN,
    200,
  ),
  r2: parseR2(),
}

// Selling and giving away the same thing can't both be on.
if (env.freeUnlockEnabled && process.env.PAYMENTS_ENABLED?.trim() === 'true') {
  throw new Error('FREE_UNLOCK_ENABLED and PAYMENTS_ENABLED cannot both be true.')
}
// Checkout answers 503 and nothing unlocks, which is safe but silent without this.
if (process.env.PAYMENTS_ENABLED?.trim() === 'true' && !env.paymentsEnabled) {
  logger.error('payments.misconfigured', {
    msg: 'PAYMENTS_ENABLED is on but a Midtrans key is missing; checkout is unavailable.',
  })
}

// The first warning goes 14 days before deletion (lib/inactiveAccounts.ts), so a shorter
// window would warn people who were active the same day. Refuse to boot rather than
// guess which setting was meant.
if (env.inactiveDeleteDays <= 14) {
  throw new Error(`INACTIVE_DELETE_DAYS must be more than 14 (got ${env.inactiveDeleteDays}).`)
}

// A warning, not a boot refusal — the same posture as SCRAPBOOK_PRICE_IDR: the rest of
// checkout must keep working while one promo's price is missing.
if (env.bundlePromoEnabled && env.bundleDiscountPercent === null) {
  logger.warn('promos.bundlePriceUnset', {
    msg: 'BUNDLE_PROMO_ENABLED is on but BUNDLE_DISCOUNT_PERCENT is unset; the bundle stays off.',
  })
}
if (env.packPromoEnabled && env.packPriceIdr === null) {
  logger.warn('promos.packPriceUnset', {
    msg: 'PACK_PROMO_ENABLED is on but PACK_PRICE_IDR is unset; the strip pack stays off.',
  })
}
if (
  env.packPromoEnabled &&
  env.packPriceIdr !== null &&
  env.packPriceIdr >= 3 * env.stripPrintPriceIdr
) {
  logger.warn('promos.packSavesNothing', {
    msg: 'PACK_PRICE_IDR is not below 3 strips at list price; the strip pack stays off.',
  })
}

import type { LogMeta } from './logger.js'

/**
 * Emails the team when something needs a person now.
 *
 * Railway can chart log lines but can't alert on them, so this listens to the log
 * instead: `logger` passes on every warning and error, and the few events in `RULES`
 * become an email through momoto-notify. Nothing else changes at the call sites.
 *
 * **Keep the list short.** An inbox that gets an alert for everything stops being read.
 * Whatever is only worth looking at belongs on the dashboard (docs/RAILWAY-DASHBOARD.md).
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Rule {
  title: string
  /** What it means and what to do, for someone reading it on a phone. */
  meaning: string
  /** How many it takes within `WINDOW_MS`. One, unless a single failure is ordinary. */
  after: number
  /** How long the same alert then stays quiet. */
  quietMs: number
  /** Alert separately for each value of this field, so one order can't silence another. */
  per?: string
  /**
   * The fields worth emailing. Listed rather than passed through: a log line may hold a
   * user id or an error message, and email is kept far longer than the log.
   */
  fields: readonly string[]
}

const WINDOW_MS = 10 * MINUTE

export const RULES: Readonly<Record<string, Rule>> = {
  'payments.amount_mismatch': {
    title: 'Payment amount mismatch',
    meaning:
      'Midtrans says an order was paid, but for a different amount than we charged. Nothing was unlocked, and the buyer may have lost money. Compare the order in Midtrans and in the admin console.',
    after: 1,
    // The sweep asks Midtrans about the same order every 5 minutes for 3 days.
    quietMs: 24 * HOUR,
    per: 'orderId',
    fields: ['orderId', 'expected', 'reported'],
  },
  'payments.reconcile.lost_notification': {
    title: 'A payment notification never arrived',
    meaning:
      "Midtrans took a payment but its notification didn't reach us. The sweep has unlocked the order, so the buyer is fine. If it keeps happening, check the Notification URL in the Midtrans dashboard.",
    after: 1,
    quietMs: HOUR,
    fields: ['orderIds'],
  },
  'payments.charge.midtransFailed': {
    title: 'Checkout is failing',
    meaning:
      "Midtrans is refusing or not answering new orders, so people can't pay. Check the Midtrans status page, then our keys.",
    after: 3,
    quietMs: HOUR,
    fields: ['status'],
  },
  'http.unhandled_error': {
    title: 'The API is failing',
    meaning:
      'Many requests are ending in an unexpected error. If it started with a deploy, roll that back first.',
    after: 10,
    quietMs: HOUR,
    fields: ['route', 'requestId'],
  },
  'strips.storageUnavailable': {
    title: "Strips can't be saved",
    meaning: 'Object storage is not configured on this deployment. Check the R2 variables.',
    after: 1,
    quietMs: HOUR,
    fields: [],
  },
  'process.uncaught_exception': {
    title: 'momoto-core crashed',
    meaning:
      'The service hit an error it could not recover from and stopped. Check in Railway that it is running again.',
    after: 1,
    quietMs: HOUR,
    fields: [],
  },
}

export interface OpsAlert {
  title: string
  meaning: string
  /** The log event, to search for. Not `event`, which the logger keeps for itself. */
  logEvent: string
  /** How many times it has happened since the last email about it, this one included. */
  count: number
  /** ISO timestamp of the latest one. */
  at: string
  details: { label: string; value: string }[]
}

/** Far more distinct orders than could go wrong in a day; only bounds the memory. */
const MAX_TRACKED = 1000

interface Track {
  /** When each occurrence still inside the window happened. Never longer than `after`. */
  recent: number[]
  count: number
  quietUntil: number
}

/** Counts per instance: with two replicas, one problem can send two emails. */
export function createAlerter(send: (alert: OpsAlert) => Promise<unknown>) {
  const tracks = new Map<string, Track>()
  const sending = new Set<Promise<unknown>>()

  function onLog(event: string, meta: LogMeta, now = Date.now()): void {
    const rule = Object.hasOwn(RULES, event) ? RULES[event] : undefined
    if (!rule) return

    const key = rule.per ? `${event}:${String(meta[rule.per])}` : event
    const track = tracks.get(key) ?? { recent: [], count: 0, quietUntil: 0 }
    if (!tracks.has(key)) {
      if (tracks.size >= MAX_TRACKED) tracks.delete(tracks.keys().next().value!)
      tracks.set(key, track)
    }

    track.count += 1
    track.recent = [...track.recent.filter((at) => now - at < WINDOW_MS), now].slice(-rule.after)
    if (now < track.quietUntil || track.recent.length < rule.after) return

    const alert: OpsAlert = {
      title: rule.title,
      meaning: rule.meaning,
      logEvent: event,
      count: track.count,
      at: new Date(now).toISOString(),
      details: rule.fields
        .filter((field) => meta[field] !== undefined && meta[field] !== null)
        .map((field) => ({ label: field, value: describe(meta[field]) })),
    }
    track.count = 0
    track.recent = []
    track.quietUntil = now + rule.quietMs

    // `send` reports its own failure to the log. Rejecting here would have no one to catch it.
    const done = send(alert)
      .catch(() => undefined)
      .finally(() => sending.delete(done))
    sending.add(done)
  }

  return {
    onLog,
    /** Resolves once nothing is mid-send, so a crash can email before the process exits. */
    settled: () => Promise.all(sending),
  }
}

function describe(value: unknown): string {
  return (Array.isArray(value) ? value.join(', ') : String(value)).slice(0, 300)
}

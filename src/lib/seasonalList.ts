import { logger } from './logger.js'

/**
 * What uploaded strip templates and landing banners have in common: an admin publishes them,
 * optionally for a season, and a public list shows the ones that are on right now
 * (docs/PLAN-template-uploads.md).
 */

export interface Season {
  startsAt: Date | null
  endsAt: Date | null
}

/** Whether something takes up one of its published places. An ended season frees it. */
export function takesPlace(
  item: { publishedAt: Date | null; endsAt: Date | null },
  now: Date,
): boolean {
  return item.publishedAt !== null && (item.endsAt === null || item.endsAt > now)
}

/** `takesPlace` as a database filter. Keep the two in step. */
export const inPlaceWhere = (now: Date) => ({
  publishedAt: { not: null },
  OR: [{ endsAt: null }, { endsAt: { gt: now } }],
})

/** Whether the season is on. Both ends are exact instants; the portal works them out in WIB. */
export function inSeason({ startsAt, endsAt }: Season, now: Date): boolean {
  return (!startsAt || startsAt <= now) && (!endsAt || endsAt > now)
}

/** Read a date from a request body: a Date, null to clear it, undefined when it's invalid. */
export function readSeasonDate(value: unknown): Date | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string') return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

const CACHE_TTL_MS = 60_000

/**
 * A public list kept in memory, so visitors cost no queries. Works like `/testimonials`: a
 * change made on this instance shows on the next request, and on the others within
 * `CACHE_TTL_MS`. Seasons are checked per request, so they start and end on time.
 */
export class SeasonalList<Item> {
  private revision = 0
  private cached: { at: number; revision: number; rows: (Season & { item: Item })[] } | null = null
  /** One query per revision however many visitors arrive while it runs. */
  private inflight: { revision: number; promise: Promise<(Season & { item: Item })[]> } | null =
    null

  constructor(
    private readonly name: string,
    private readonly load: () => Promise<(Season & { item: Item })[]>,
  ) {}

  /** Call after every admin change to anything the list could show. */
  changed(): void {
    this.revision += 1
  }

  /**
   * What is on right now. Null when the database can't be read and there is no snapshot from
   * the current revision: an older one might hold something since unpublished.
   */
  async items(): Promise<Item[] | null> {
    let rows
    try {
      rows = await this.rows()
    } catch (err) {
      logger.error('seasonalList.query.failed', { list: this.name, err: String(err) })
      if (this.cached?.revision !== this.revision) return null
      rows = this.cached.rows
    }
    const now = new Date()
    return rows.filter((row) => inSeason(row, now)).map((row) => row.item)
  }

  private rows() {
    const { cached, revision } = this
    if (cached && cached.revision === revision && Date.now() - cached.at < CACHE_TTL_MS) {
      return Promise.resolve(cached.rows)
    }
    if (this.inflight?.revision === revision) return this.inflight.promise

    const promise = this.load()
      .then((rows) => {
        // A change may have landed meanwhile. This then stays on the old revision, so the
        // next request loads again, unless a newer query already finished first.
        if (!this.cached || this.cached.revision <= revision) {
          this.cached = { at: Date.now(), revision, rows }
        }
        return rows
      })
      .finally(() => {
        if (this.inflight?.promise === promise) this.inflight = null
      })
    this.inflight = { revision, promise }
    return promise
  }
}

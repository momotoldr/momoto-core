import { Router } from 'express'

import { env } from '../../config/env.js'
import { prisma } from '../../db/client.js'
import { MAX_PUBLISHED_BANNERS, shownArt } from '../../lib/banners.js'
import { clientIp, rateLimitKey } from '../../lib/clientIp.js'
import { RateLimiter } from '../../lib/rateLimiter.js'
import { SeasonalList, inPlaceWhere } from '../../lib/seasonalList.js'
import { mediaStorageEnabled, publicUrl } from '../../storage/objectStore.js'
import { asyncRoute } from '../asyncRoute.js'

export const bannersRouter = Router()

/** A published banner has every image it shows (`bannerBlockers`), so null never gets out. */
const url = (key: string | null) => (key ? publicUrl('media', key) : null)

/**
 * The banners the landing page puts before its built-in ones: published in the portal and in
 * season (docs/PLAN-template-uploads.md §7).
 */
export const bannerList = new SeasonalList('banners', async () => {
  const rows = await prisma.banner.findMany({
    where: inPlaceWhere(new Date()),
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_PUBLISHED_BANNERS,
  })
  return rows.map((row) => {
    const { en, id } = shownArt(row)
    return {
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      item: {
        id: row.id,
        alt: { en: row.altEn, id: row.altId },
        destination: row.destination,
        images: {
          en: { wide: url(en.wide), phone: url(en.phone) },
          id: { wide: url(id.wide), phone: url(id.phone) },
        },
      },
    }
  })
})

/** A per-IP ceiling; the snapshot already absorbs the database cost. */
const bannersLimiter = new RateLimiter(60, 60_000)

/** Reclaim expired rate windows (wired into the periodic sweep). */
export function sweepBannersLimits(now: number = Date.now()): number {
  return bannersLimiter.sweep(now)
}

// ── GET /banners ─── uploaded banners for the landing page ──────────────────────────
bannersRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    if (!bannersLimiter.allow(rateLimitKey(clientIp(req, env.clientIpHeader)))) {
      res.status(429).json({ error: 'too_many_requests' })
      return
    }
    res.set('Cache-Control', 'no-cache')

    const items = mediaStorageEnabled ? await bannerList.items() : []
    if (!items) {
      res.status(503).json({ error: 'banners_unavailable' })
      return
    }
    res.json({ items })
  }),
)

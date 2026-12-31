import { Router } from 'express'

import { env } from '../../config/env.js'
import { prisma } from '../../db/client.js'
import { clientIp, rateLimitKey } from '../../lib/clientIp.js'
import { RateLimiter } from '../../lib/rateLimiter.js'
import { SeasonalList, inPlaceWhere } from '../../lib/seasonalList.js'
import { MAX_PUBLISHED_TEMPLATES } from '../../lib/stripTemplates.js'
import { mediaStorageEnabled, publicUrl } from '../../storage/objectStore.js'
import { asyncRoute } from '../asyncRoute.js'

export const stripTemplatesRouter = Router()

/**
 * The templates the booth adds to its built-in ones: published in the portal and in season
 * (docs/PLAN-template-uploads.md §4). Public, guests included.
 */
export const stripTemplateList = new SeasonalList('stripTemplates', async () => {
  const rows = await prisma.stripTemplate.findMany({
    where: inPlaceWhere(new Date()),
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_PUBLISHED_TEMPLATES,
  })
  return rows.map((row) => ({
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    item: {
      id: row.id,
      names: { en: row.nameEn, id: row.nameId },
      layout: row.layout,
      category: row.category,
      aspect: row.width / row.height,
      slots: row.slots,
      footer:
        row.footerY !== null && row.footerColor !== null
          ? { y: row.footerY, color: row.footerColor }
          : null,
      artUrl: publicUrl('media', row.artKey),
      thumbUrl: publicUrl('media', row.thumbKey),
    },
  }))
})

/** A per-IP ceiling; the snapshot already absorbs the database cost. */
const stripTemplatesLimiter = new RateLimiter(60, 60_000)

/** Reclaim expired rate windows (wired into the periodic sweep). */
export function sweepStripTemplatesLimits(now: number = Date.now()): number {
  return stripTemplatesLimiter.sweep(now)
}

// ── GET /strip-templates ─── uploaded templates for the booth's picker ───────────────
stripTemplatesRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    if (!stripTemplatesLimiter.allow(rateLimitKey(clientIp(req, env.clientIpHeader)))) {
      res.status(429).json({ error: 'too_many_requests' })
      return
    }
    res.set('Cache-Control', 'no-cache')

    // Without the bucket there is no art to point at, so there are no uploaded templates.
    const items = mediaStorageEnabled ? await stripTemplateList.items() : []
    if (!items) {
      res.status(503).json({ error: 'strip_templates_unavailable' })
      return
    }
    res.json({ items })
  }),
)

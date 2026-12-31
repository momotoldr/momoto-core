/**
 * Rules for landing banners uploaded in the portal (docs/PLAN-template-uploads.md §7). Pure:
 * no database, no storage, no env. As with templates, the portal converts the art in the
 * admin's browser and core only checks the finished WebP.
 */
import { readSeasonDate } from './seasonalList.js'

/** The most banners live or scheduled at once. One whose season has ended doesn't count. */
export const MAX_PUBLISHED_BANNERS = 5
export const MAX_BANNER_ALT = 200
export const BANNER_IMAGE_MAX_BYTES = 1024 * 1024

/**
 * Where a tap can go. A fixed list, so a banner can never send people to another site; the
 * app maps each to its own route.
 */
export const BANNER_DESTINATIONS = ['photobooth', 'activities', 'scrapbook'] as const

/** Twice what the carousel shows (`BANNER_ASPECT` 5:1, `BANNER_ASPECT_MOBILE` 2:1). */
const WIDE = { width: 2400, height: 480 }
const PHONE = { width: 1200, height: 600 }

/** The four images, by the name the portal uses, with the column each is kept in. */
export const BANNER_SLOTS = {
  'id-wide': { column: 'idWideKey', ...WIDE },
  'id-phone': { column: 'idPhoneKey', ...PHONE },
  'en-wide': { column: 'enWideKey', ...WIDE },
  'en-phone': { column: 'enPhoneKey', ...PHONE },
} as const
export type BannerSlot = keyof typeof BANNER_SLOTS

export function isBannerSlot(value: unknown): value is BannerSlot {
  return typeof value === 'string' && Object.hasOwn(BANNER_SLOTS, value)
}

/** The storage keys of a banner's images. Null until uploaded. */
export interface BannerKeys {
  idWideKey: string | null
  idPhoneKey: string | null
  enWideKey: string | null
  enPhoneKey: string | null
}

/** Every file a banner owns, whether or not it is shown. */
export function bannerFiles(banner: BannerKeys): string[] {
  return Object.values(BANNER_SLOTS)
    .map(({ column }) => banner[column])
    .filter((key) => key !== null)
}

/** The keys to show per language: with `sameArt`, English uses the Indonesian art. */
export function shownArt(banner: BannerKeys & { sameArt: boolean }) {
  const id = { wide: banner.idWideKey, phone: banner.idPhoneKey }
  return { id, en: banner.sameArt ? id : { wide: banner.enWideKey, phone: banner.enPhoneKey } }
}

/** The editable fields, as stored. */
export interface BannerFields {
  altEn: string
  altId: string
  destination: string | null
  sameArt: boolean
  sortOrder: number
  startsAt: Date | null
  endsAt: Date | null
}

/** Read an edit: only the fields present, or the name of the first bad one. */
export function readBannerEdit(
  body: Record<string, unknown>,
): { data: Partial<BannerFields> } | { error: string } {
  const data: Partial<BannerFields> = {}

  for (const field of ['altEn', 'altId'] as const) {
    const value = body[field]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim().length > MAX_BANNER_ALT) return { error: field }
    data[field] = value.trim()
  }
  if (body.destination !== undefined) {
    const known = (BANNER_DESTINATIONS as readonly unknown[]).includes(body.destination)
    if (body.destination !== null && !known) return { error: 'destination' }
    data.destination = body.destination as string | null
  }
  if (body.sameArt !== undefined) {
    if (typeof body.sameArt !== 'boolean') return { error: 'sameArt' }
    data.sameArt = body.sameArt
  }
  if (body.sortOrder !== undefined) {
    const value = body.sortOrder
    if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > 1000) {
      return { error: 'sortOrder' }
    }
    data.sortOrder = value
  }
  for (const field of ['startsAt', 'endsAt'] as const) {
    if (body[field] === undefined) continue
    const value = readSeasonDate(body[field])
    if (value === undefined) return { error: field }
    data[field] = value
  }
  return { data }
}

/** What still stops a banner from being published: fields, then image names. */
export function bannerBlockers(
  banner: BannerKeys & Pick<BannerFields, 'altEn' | 'altId' | 'sameArt'>,
): string[] {
  const missing: string[] = []
  if (!banner.altEn) missing.push('altEn')
  if (!banner.altId) missing.push('altId')
  for (const [slot, { column }] of Object.entries(BANNER_SLOTS)) {
    if (banner.sameArt && slot.startsWith('en-')) continue
    if (!banner[column]) missing.push(slot)
  }
  return missing
}

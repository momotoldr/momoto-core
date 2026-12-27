/**
 * Rules for strip templates uploaded in the portal (docs/PLAN-template-uploads.md), shared by
 * the admin routes and the public list. Pure: no database, no storage, no env.
 *
 * The portal converts the SVG in the admin's browser; core only checks the finished WebP.
 * Don't move that conversion here: it peaked near 400 MB for one file.
 */

import { readSeasonDate } from './seasonalList.js'

/** Style groups. The booth has the same list (`TEMPLATE_CATEGORIES` in stripTemplates.ts). */
export const TEMPLATE_CATEGORIES = ['minimal', 'cute', 'retro', 'aesthetic', 'seasonal'] as const
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number]

export type TemplateLayout = '4x1' | '2x2'

/** The most templates live or scheduled at once. One whose season has ended doesn't count. */
export const MAX_PUBLISHED_TEMPLATES = 20

/** Art width in px. Equals `MAX_CANVAS_WIDTH` in the booth's composeStrip; keep them equal. */
export const TEMPLATE_ART_WIDTH = 1400
export const TEMPLATE_ART_MAX_BYTES = 2 * 1024 * 1024
export const TEMPLATE_THUMB_MAX_BYTES = 200 * 1024
/** The portal sends 396 px high; the bound only stops an oversized picker image. */
const TEMPLATE_THUMB_MAX_HEIGHT = 800
export const MAX_TEMPLATE_NAME = 40

// ── Upload ───────────────────────────────────────────────────────────────────

/** "MOTP"[u32 big-endian art length][art][thumbnail] — the strips' framing. */
const UPLOAD_MAGIC = Buffer.from('MOTP', 'ascii')
export const TEMPLATE_UPLOAD_MAX_BYTES =
  UPLOAD_MAGIC.length + 4 + TEMPLATE_ART_MAX_BYTES + TEMPLATE_THUMB_MAX_BYTES

/** Split an upload into its two images, or null if it's malformed or either is too big. */
export function splitTemplateUpload(body: Buffer): { art: Buffer; thumbnail: Buffer } | null {
  const head = UPLOAD_MAGIC.length
  if (body.length < head + 4 || !body.subarray(0, head).equals(UPLOAD_MAGIC)) return null
  const artLength = body.readUInt32BE(head)
  if (artLength === 0 || artLength > TEMPLATE_ART_MAX_BYTES) return null
  const end = head + 4 + artLength
  const thumbnail = body.subarray(end)
  if (thumbnail.length === 0 || thumbnail.length > TEMPLATE_THUMB_MAX_BYTES) return null
  return { art: body.subarray(head + 4, end), thumbnail }
}

export interface ImageSize {
  width: number
  height: number
}

/** Which family the art's shape belongs to, or null for neither. */
export function templateLayout(art: ImageSize): TemplateLayout | null {
  const aspect = art.width / art.height
  if (Math.abs(aspect * 3 - 1) <= 0.01) return '4x1'
  // The built-in 2x2 cards run from 1.055 to 1.125.
  if (aspect >= 1 && aspect <= 1.2) return '2x2'
  return null
}

/** Whether the thumbnail is a small copy of this art: same shape, within a pixel. */
export function thumbnailMatches(art: ImageSize, thumbnail: ImageSize): boolean {
  return (
    thumbnail.height <= TEMPLATE_THUMB_MAX_HEIGHT &&
    Math.abs(thumbnail.width - (thumbnail.height * art.width) / art.height) <= 1
  )
}

// ── Slots ────────────────────────────────────────────────────────────────────

/** A photo slot as fractions of the strip; `radius` is a fraction of its width. */
export interface TemplateSlot {
  x: number
  y: number
  w: number
  h: number
  radius?: number
}

/** Slot width ÷ height, in px. The built-in templates run from 1.33 to about 1.8. */
const SLOT_ASPECT_MIN = 1.3
const SLOT_ASPECT_MAX = 1.85
const MAX_SLOT_RADIUS = 0.2
/** Float noise from dragging boxes in a browser. */
const EPSILON = 1e-4

const round = (n: number): number => Math.round(n * 1e6) / 1e6

function readSlot(value: unknown): TemplateSlot | null {
  if (typeof value !== 'object' || value === null) return null
  const { x, y, w, h, radius } = value as Record<string, unknown>
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const slot: TemplateSlot = {
    x: round(x as number),
    y: round(y as number),
    w: round(w as number),
    h: round(h as number),
  }
  if (slot.x < 0 || slot.y < 0 || slot.w <= 0 || slot.h <= 0) return null
  if (slot.x + slot.w > 1 + EPSILON || slot.y + slot.h > 1 + EPSILON) return null
  if (radius !== undefined) {
    if (typeof radius !== 'number' || !(radius >= 0 && radius <= MAX_SLOT_RADIUS)) return null
    if (radius > 0) slot.radius = round(radius)
  }
  return slot
}

function overlaps(a: TemplateSlot, b: TemplateSlot): boolean {
  return (
    a.x + a.w > b.x + EPSILON &&
    b.x + b.w > a.x + EPSILON &&
    a.y + a.h > b.y + EPSILON &&
    b.y + b.h > a.y + EPSILON
  )
}

/**
 * Four usable slots in the booth's order, or null.
 *
 * All the same size (±1%), because the camera is shaped from the first slot only. Positions
 * may be uneven: Mother's Day 2 really does have its last photo further left. The order is
 * worked out here, so the portal's numbering can't put photos in the wrong place.
 */
export function readSlots(value: unknown, layout: string, art: ImageSize): TemplateSlot[] | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const slots = value.map(readSlot)
  if (!slots.every((slot) => slot !== null)) return null

  const [first] = slots as [TemplateSlot, ...TemplateSlot[]]
  const aspect = (first.w * art.width) / (first.h * art.height)
  if (aspect < SLOT_ASPECT_MIN || aspect > SLOT_ASPECT_MAX) return null
  const sameSize = slots.every(
    (slot) => Math.abs(slot.w / first.w - 1) <= 0.01 && Math.abs(slot.h / first.h - 1) <= 0.01,
  )
  if (!sameSize) return null
  if (slots.some((a, i) => slots.slice(i + 1).some((b) => overlaps(a, b)))) return null

  const byTop = [...slots].sort((a, b) => a.y - b.y)
  if (layout === '4x1') return byTop
  // Reading order: the top two left to right, then the bottom two.
  const leftToRight = (row: TemplateSlot[]) => row.sort((a, b) => a.x - b.x)
  return [...leftToRight(byTop.slice(0, 2)), ...leftToRight(byTop.slice(2))]
}

// ── Editing and publishing ───────────────────────────────────────────────────

/** The editable fields, as stored. */
export interface TemplateFields {
  nameEn: string
  nameId: string
  category: string | null
  slots: TemplateSlot[] | null
  footerY: number | null
  footerColor: string | null
  sortOrder: number
  startsAt: Date | null
  endsAt: Date | null
}

/**
 * Read an edit. Only the fields present are returned. `error` names the first bad field, so
 * the portal can point at it.
 */
export function readTemplateEdit(
  body: Record<string, unknown>,
  template: ImageSize & { layout: string },
): { data: Partial<TemplateFields> } | { error: string } {
  const data: Partial<TemplateFields> = {}

  for (const field of ['nameEn', 'nameId'] as const) {
    const value = body[field]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim().length > MAX_TEMPLATE_NAME) {
      return { error: field }
    }
    data[field] = value.trim()
  }
  if (body.category !== undefined) {
    const known = (TEMPLATE_CATEGORIES as readonly unknown[]).includes(body.category)
    if (body.category !== null && !known) return { error: 'category' }
    data.category = body.category as string | null
  }
  if (body.slots !== undefined) {
    const slots = body.slots === null ? null : readSlots(body.slots, template.layout, template)
    if (body.slots !== null && !slots) return { error: 'slots' }
    data.slots = slots
  }
  if (body.footer !== undefined) {
    if (body.footer === null) {
      data.footerY = null
      data.footerColor = null
    } else {
      const { y, color } = (body.footer ?? {}) as Record<string, unknown>
      if (typeof y !== 'number' || !(y > 0 && y < 1)) return { error: 'footer' }
      if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return { error: 'footer' }
      data.footerY = round(y)
      data.footerColor = color.toLowerCase()
    }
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

/** What still stops a template from being published. Empty when it's ready. */
export function publishBlockers(
  template: Pick<TemplateFields, 'nameEn' | 'nameId' | 'category'> & { slots: unknown },
): string[] {
  const missing: string[] = []
  if (!template.nameEn) missing.push('nameEn')
  if (!template.nameId) missing.push('nameId')
  if (!template.category) missing.push('category')
  if (!template.slots) missing.push('slots')
  return missing
}

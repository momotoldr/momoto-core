/**
 * Serializers for the read-only admin monitoring surface (`/admin/*`).
 *
 * These are intentionally richer than the public `serializeUser` (they expose
 * `email`, `role`, `createdAt`, and related `_count`s an operator needs) but obey the
 * same hard rule as every other serializer: **never leak secrets or bytes** —
 * no `passwordHash`, no `tokenHash`, no strip/avatar image bytes. Everything here
 * operates on already-`select`ed shapes, so the bytes are never even loaded.
 */
import type { Banner, StripTemplate } from '@prisma/client'

import { inactivitySchedule, type InactivitySchedule } from '../../lib/inactiveAccounts.js'
import { placeLabel } from '../../lib/locations.js'
import { coupleStatus, isEligibleFeedback } from '../../lib/testimonials.js'
import { mediaStorageEnabled, publicUrl } from '../../storage/objectStore.js'

/** Resolve the picture to show for a user — mirrors `avatarFor` in `auth/serialize.ts`. */
function avatarFor(u: {
  id: string
  avatarUrl: string | null
  avatarUpdatedAt: Date | null
  avatarKey: string | null
}): string | null {
  if (u.avatarKey) {
    const cdn = publicUrl('avatar', u.avatarKey)
    if (cdn) return cdn
  }
  if (u.avatarUpdatedAt) return `/avatars/${u.id}?v=${u.avatarUpdatedAt.getTime()}`
  return u.avatarUrl
}

// ── Embedded "who" summary ───────────────────────────────────────────────────
export interface UserSummaryInput {
  id: string
  username: string
  displayName: string
}

/** The minimal user reference embedded in a payment/feedback/strip/session row. */
export function serializeUserSummary(u: UserSummaryInput) {
  return { id: u.id, username: u.username, displayName: u.displayName }
}

// ── Users ─────────────────────────────────────────────────────────────────────
export interface AdminUserRowInput {
  id: string
  username: string
  email: string | null
  displayName: string
  avatarUrl: string | null
  avatarUpdatedAt: Date | null
  avatarKey: string | null
  passwordHash: string | null
  googleId: string | null
  role: 'USER' | 'ADMIN'
  partnerId: string | null
  countryCode: string | null
  regionCode: string | null
  cityName: string | null
  createdAt: Date
  updatedAt: Date
  emailVerifiedAt: Date | null
  lastActiveAt: Date
  inactiveWarnedAt: Date | null
  inactiveFinalAt: Date | null
  _count: { strips: number; payments: number; feedbacks: number; supportTickets: number }
}

/** A user row for the admin users table. */
export function serializeAdminUser(u: AdminUserRowInput) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    displayName: u.displayName,
    avatarUrl: avatarFor(u),
    hasPassword: u.passwordHash !== null,
    googleLinked: u.googleId !== null,
    role: u.role,
    partnerId: u.partnerId,
    /** "Kota Bandung, Indonesia" / "Tokyo, Japan", or null. Read-only in the console. */
    location: placeLabel(u),
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
    /** Last sign-in or refresh, day precision (lib/activity.ts). */
    lastActiveAt: u.lastActiveAt.toISOString(),
    inactivity: serializeSchedule(inactivitySchedule(u)),
    counts: {
      strips: u._count.strips,
      payments: u._count.payments,
      feedbacks: u._count.feedbacks,
      supportTickets: u._count.supportTickets,
    },
  }
}

function serializeSchedule(schedule: InactivitySchedule) {
  return {
    state: schedule.state,
    warnOn: schedule.warnOn?.toISOString() ?? null,
    deleteOn: schedule.deleteOn?.toISOString() ?? null,
    enabled: schedule.enabled,
  }
}

// ── Payments (transactions) ────────────────────────────────────────────────────
export interface AdminPaymentInput {
  id: string
  orderId: string
  grossAmount: number
  currency: string
  status: string
  midtransStatus: string | null
  createdAt: Date
  updatedAt: Date
  paidAt: Date | null
  /** gopay | shopeepay | qris — what a refund goes back to, and how long it can wait. */
  paymentType: string | null
  refundedAt: Date | null
  refundReason: string | null
  /** The admin who refunded it; null for a Midtrans-dashboard refund. */
  refundedBy: UserSummaryInput | null
  /** Null once the payer deleted their account (the payment is kept). */
  user: UserSummaryInput | null
  /** Priced with the partner buy 1 get 1 (docs/PLAN-promos.md). */
  bogo: boolean
  /** How many scrapbook bundles (one scrapbook + 3 strips) priced it. */
  bundles: number
  /** How many strip packs (3 strips for one price) priced it. */
  packs: number
  /** The payment method's admin fee, already inside `grossAmount`; 0 for none. */
  adminFee: number
  _count: { strips: number; scrapbooks: number }
}

/** A payment row for the admin transactions table. */
export function serializeAdminPayment(p: AdminPaymentInput) {
  return {
    id: p.id,
    orderId: p.orderId,
    grossAmount: p.grossAmount,
    currency: p.currency,
    status: p.status,
    midtransStatus: p.midtransStatus,
    stripCount: p._count.strips,
    // Strips and scrapbooks can share one order (since 2026-10-17): the portal's items column.
    scrapbookCount: p._count.scrapbooks,
    // The promos that priced it, as tags beside the items (docs/PLAN-promos.md §7).
    bogo: p.bogo,
    bundled: p.bundles,
    packs: p.packs,
    adminFee: p.adminFee,
    user: p.user ? serializeUserSummary(p.user) : null,
    createdAt: p.createdAt.toISOString(),
    paidAt: p.paidAt ? p.paidAt.toISOString() : null,
    paymentType: p.paymentType,
    refundedAt: p.refundedAt ? p.refundedAt.toISOString() : null,
    refundReason: p.refundReason,
    refundedBy: p.refundedBy ? serializeUserSummary(p.refundedBy) : null,
  }
}

// ── Feedback ────────────────────────────────────────────────────────────────────
export interface AdminFeedbackInput {
  id: string
  rating: number | null
  message: string
  email: string | null
  context: string | null
  analyticsSessionId: string | null
  userAgent: string | null
  createdAt: Date
  lang: string | null
  sessionMode: string | null
  partnerUserId: string | null
  user: (TestimonialPersonInput & { partnerId: string | null }) | null
  partner: TestimonialPersonInput | null
  testimonial: { id: string } | null
  sourceNote: string | null
  enteredBy: UserSummaryInput | null
}

/** A rating/comment row for the admin feedback inbox. */
export function serializeAdminFeedback(f: AdminFeedbackInput) {
  return {
    id: f.id,
    rating: f.rating,
    message: f.message,
    email: f.email,
    context: f.context,
    analyticsSessionId: f.analyticsSessionId,
    userAgent: f.userAgent,
    user: f.user ? serializeUserSummary(f.user) : null,
    createdAt: f.createdAt.toISOString(),
    lang: f.lang,
    sessionMode: f.sessionMode,
    testimonialId: f.testimonial?.id ?? null,
    // Admin-entered feedback: where it came from, and who typed it in (null once that
    // admin's account is gone — the note still marks the row).
    sourceNote: f.sourceNote,
    enteredBy: f.enteredBy ? serializeUserSummary(f.enteredBy) : null,
    eligible: isEligibleFeedback({
      hasAuthor: f.user !== null,
      message: f.message,
      rating: f.rating,
      hasTestimonial: f.testimonial !== null,
    }),
    author: f.user ? serializeTestimonialPerson(f.user) : null,
    // Who a testimonial built from this row would show beside the author: the partner
    // captured with the comment, and only while the author is still linked to them.
    partner:
      f.partner && f.user?.partnerId === f.partnerUserId
        ? serializeTestimonialPerson(f.partner)
        : null,
  }
}

// ── Support tickets ─────────────────────────────────────────────────────────────
export interface AdminSupportTicketInput {
  id: string
  ticketNumber: number
  topic: string | null
  message: string
  email: string | null
  context: string | null
  analyticsSessionId: string | null
  userAgent: string | null
  lang: string | null
  createdAt: Date
  resolvedAt: Date | null
  user: UserSummaryInput | null
  replies: AdminSupportReplyInput[]
}

export interface AdminSupportReplyInput {
  id: string
  message: string
  sentTo: string
  createdAt: Date
  sentBy: UserSummaryInput | null
}

/** A help request for the admin support inbox. */
export function serializeAdminSupportTicket(t: AdminSupportTicketInput) {
  return {
    id: t.id,
    ticketNumber: t.ticketNumber,
    topic: t.topic,
    message: t.message,
    email: t.email,
    context: t.context,
    analyticsSessionId: t.analyticsSessionId,
    userAgent: t.userAgent,
    lang: t.lang,
    user: t.user ? serializeUserSummary(t.user) : null,
    createdAt: t.createdAt.toISOString(),
    resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
    replies: t.replies.map((r) => ({
      id: r.id,
      message: r.message,
      sentTo: r.sentTo,
      sentBy: r.sentBy ? serializeUserSummary(r.sentBy) : null,
      createdAt: r.createdAt.toISOString(),
    })),
  }
}

// ── Testimonials ──────────────────────────────────────────────────────────────
export interface TestimonialPersonInput extends UserSummaryInput {
  avatarKey: string | null
  avatarUpdatedAt: Date | null
  countryCode: string | null
  regionCode: string | null
  cityName: string | null
}

/** Someone who appears on a testimonial card, as the console previews them. */
export function serializeTestimonialPerson(p: TestimonialPersonInput) {
  return {
    id: p.id,
    username: p.username,
    displayName: p.displayName,
    place: placeLabel(p),
    // The card only ever shows an uploaded picture from the CDN (never a Google-hosted
    // one), so the preview follows the same rule. `hasUploadedAvatar` is separate because
    // a setup without a public bucket URL has uploads but no CDN link to show.
    avatarUrl: p.avatarKey ? publicUrl('avatar', p.avatarKey) : null,
    hasUploadedAvatar: p.avatarUpdatedAt !== null,
  }
}

export interface AdminTestimonialInput {
  id: string
  feedbackId: string | null
  originalText: string
  originalLang: string | null
  quoteEn: string
  quoteId: string
  feature: string
  rating: number
  publishedAt: Date | null
  showPartner: boolean
  partnerUserId: string | null
  createdAt: Date
  updatedAt: Date
  user: TestimonialPersonInput & { partnerId: string | null }
  partner: TestimonialPersonInput | null
}

/** A testimonial row for the console, drafts and published alike. */
export function serializeAdminTestimonial(t: AdminTestimonialInput) {
  return {
    id: t.id,
    feedbackId: t.feedbackId,
    originalText: t.originalText,
    originalLang: t.originalLang,
    quoteEn: t.quoteEn,
    quoteId: t.quoteId,
    feature: t.feature,
    rating: t.rating,
    published: t.publishedAt !== null,
    publishedAt: t.publishedAt ? t.publishedAt.toISOString() : null,
    showPartner: t.showPartner,
    author: serializeTestimonialPerson(t.user),
    partner: t.partner ? serializeTestimonialPerson(t.partner) : null,
    coupleStatus: coupleStatus({
      partnerUserId: t.partnerUserId,
      showPartner: t.showPartner,
      authorPartnerId: t.user.partnerId,
    }),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }
}

// ── Strip templates ───────────────────────────────────────────────────────────

/** An uploaded strip template for the console, drafts included. */
export function serializeAdminStripTemplate(t: StripTemplate) {
  return {
    id: t.id,
    nameEn: t.nameEn,
    nameId: t.nameId,
    layout: t.layout,
    category: t.category,
    width: t.width,
    height: t.height,
    slots: t.slots,
    footer:
      t.footerY !== null && t.footerColor !== null ? { y: t.footerY, color: t.footerColor } : null,
    // Null when the bucket's settings were removed after it was uploaded.
    artUrl: mediaStorageEnabled ? publicUrl('media', t.artKey) : null,
    thumbUrl: mediaStorageEnabled ? publicUrl('media', t.thumbKey) : null,
    sortOrder: t.sortOrder,
    published: t.publishedAt !== null,
    publishedAt: t.publishedAt?.toISOString() ?? null,
    /** Only a template that was never published can be deleted. */
    deletable: t.firstPublishedAt === null,
    startsAt: t.startsAt?.toISOString() ?? null,
    endsAt: t.endsAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }
}

// ── Landing banners ───────────────────────────────────────────────────────────

/** An uploaded landing banner for the console, drafts included. */
export function serializeAdminBanner(b: Banner) {
  const url = (key: string | null) => (key && mediaStorageEnabled ? publicUrl('media', key) : null)
  return {
    id: b.id,
    altEn: b.altEn,
    altId: b.altId,
    destination: b.destination,
    sameArt: b.sameArt,
    /** By upload name; null until uploaded. English art is kept even while `sameArt` hides it. */
    images: {
      'id-wide': url(b.idWideKey),
      'id-phone': url(b.idPhoneKey),
      'en-wide': url(b.enWideKey),
      'en-phone': url(b.enPhoneKey),
    },
    sortOrder: b.sortOrder,
    published: b.publishedAt !== null,
    publishedAt: b.publishedAt?.toISOString() ?? null,
    startsAt: b.startsAt?.toISOString() ?? null,
    endsAt: b.endsAt?.toISOString() ?? null,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  }
}

// ── Strips ────────────────────────────────────────────────────────────────────
export interface AdminStripInput {
  id: string
  storageKey: string | null
  thumbnailKey: string | null
  width: number
  height: number
  sessionId: string | null
  sessionMode: string | null
  paid: boolean
  paidAt: Date | null
  removedAt: Date | null
  createdAt: Date
  user: UserSummaryInput
}

/** A strip row (metadata only — never bytes) for the admin strips table. */
export function serializeAdminStrip(s: AdminStripInput) {
  // Removed from the owner's gallery: the row is kept for the payment record, but its
  // files are deleted, so there is no image to point at. Null rather than the
  // `/strips/:id` fallback below, which would only 404.
  if (s.removedAt) {
    return {
      ...stripMeta(s),
      url: null,
      thumbnailUrl: null,
    }
  }
  const cdn = s.storageKey ? publicUrl('public', s.storageKey) : null
  // The CDN URL when the image is in storage — this table renders a page of images
  // at once, so keeping them off the API is where it matters most. Otherwise
  // relative to the API origin, which the admin app prefixes.
  const url = cdn ?? `/strips/${s.id}`
  const thumbCdn = s.thumbnailKey ? publicUrl('public', s.thumbnailKey) : null
  return {
    url,
    // What the table actually renders, in an 80px-tall row. Falls back to the full
    // image so the column is never empty.
    thumbnailUrl: thumbCdn ?? (s.thumbnailKey ? `/strips/${s.id}/thumb` : url),
    ...stripMeta(s),
  }
}

/** Everything an admin strip row carries besides its image URLs. */
function stripMeta(s: AdminStripInput) {
  return {
    id: s.id,
    width: s.width,
    height: s.height,
    sessionId: s.sessionId,
    sessionMode: s.sessionMode,
    paid: s.paid,
    user: serializeUserSummary(s.user),
    paidAt: s.paidAt ? s.paidAt.toISOString() : null,
    removedAt: s.removedAt ? s.removedAt.toISOString() : null,
    createdAt: s.createdAt.toISOString(),
  }
}

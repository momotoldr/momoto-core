// The rules for uploaded landing banners (docs/PLAN-template-uploads.md §7).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  bannerBlockers,
  bannerFiles,
  isBannerSlot,
  readBannerEdit,
  shownArt,
} from '../src/lib/banners.js'

const none = { idWideKey: null, idPhoneKey: null, enWideKey: null, enPhoneKey: null }
const all = { idWideKey: 'iw', idPhoneKey: 'ip', enWideKey: 'ew', enPhoneKey: 'ep' }

describe('banner images', () => {
  it('knows the four names only', () => {
    assert.equal(isBannerSlot('id-wide'), true)
    assert.equal(isBannerSlot('en-phone'), true)
    assert.equal(isBannerSlot('fr-wide'), false)
    assert.equal(isBannerSlot('constructor'), false)
  })

  it('shows the Indonesian art to everyone when asked, but still owns the rest', () => {
    const id = { wide: 'iw', phone: 'ip' }
    assert.deepEqual(shownArt({ ...all, sameArt: false }), { id, en: { wide: 'ew', phone: 'ep' } })
    assert.deepEqual(shownArt({ ...all, sameArt: true }), { id, en: id })
    assert.deepEqual(bannerFiles(all).sort(), ['ep', 'ew', 'ip', 'iw'])
    assert.deepEqual(bannerFiles(none), [])
  })
})

describe('bannerBlockers', () => {
  it('names what is missing', () => {
    assert.deepEqual(bannerBlockers({ ...none, altEn: '', altId: '', sameArt: false }), [
      'altEn',
      'altId',
      'id-wide',
      'id-phone',
      'en-wide',
      'en-phone',
    ])
    assert.deepEqual(bannerBlockers({ ...all, altEn: 'a', altId: 'b', sameArt: false }), [])
  })

  it('does not ask for English art when both languages share it', () => {
    const shared = { ...none, altEn: 'a', altId: 'b', sameArt: true }
    assert.deepEqual(bannerBlockers(shared), ['id-wide', 'id-phone'])
  })
})

describe('readBannerEdit', () => {
  it('returns only what was sent', () => {
    assert.deepEqual(readBannerEdit({ altEn: ' New ', destination: null, sameArt: true }), {
      data: { altEn: 'New', destination: null, sameArt: true },
    })
  })

  it('names the bad field', () => {
    const bad: [string, Record<string, unknown>][] = [
      ['altId', { altId: 'x'.repeat(201) }],
      ['destination', { destination: 'https://example.com' }],
      ['sameArt', { sameArt: 'yes' }],
      ['sortOrder', { sortOrder: 5000 }],
      ['endsAt', { endsAt: 'later' }],
    ]
    for (const [field, body] of bad) assert.deepEqual(readBannerEdit(body), { error: field }, field)
  })
})

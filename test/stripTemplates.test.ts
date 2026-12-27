// The rules for uploaded strip templates (docs/PLAN-template-uploads.md).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TEMPLATE_ART_MAX_BYTES,
  TEMPLATE_THUMB_MAX_BYTES,
  publishBlockers,
  readSlots,
  readTemplateEdit,
  splitTemplateUpload,
  templateLayout,
  thumbnailMatches,
} from '../src/lib/stripTemplates.js'

const RIBBON = { width: 1400, height: 4200, layout: '4x1' }
const CARD = { width: 1400, height: 1244, layout: '2x2' }

/** The built-in Mother's Day 2: same-size slots, the last one further left. */
const mothersDay2 = [
  { x: 0.109303, y: 0.009227, w: 0.804861, h: 0.178009 },
  { x: 0.109303, y: 0.200295, w: 0.804861, h: 0.178009 },
  { x: 0.109303, y: 0.391961, w: 0.804861, h: 0.178009 },
  { x: 0.098611, y: 0.583628, w: 0.804861, h: 0.178009 },
]
const card = [
  { x: 0.04, y: 0.05, w: 0.44, h: 0.37 },
  { x: 0.52, y: 0.05, w: 0.44, h: 0.37 },
  { x: 0.04, y: 0.47, w: 0.44, h: 0.37 },
  { x: 0.52, y: 0.47, w: 0.44, h: 0.37 },
]

function upload(art: Buffer, thumbnail: Buffer, magic = 'MOTP', length = art.length): Buffer {
  const size = Buffer.alloc(4)
  size.writeUInt32BE(length)
  return Buffer.concat([Buffer.from(magic), size, art, thumbnail])
}

describe('splitTemplateUpload', () => {
  const art = Buffer.from('the art')
  const thumb = Buffer.from('small')

  it('splits the two images', () => {
    assert.deepEqual(splitTemplateUpload(upload(art, thumb)), { art, thumbnail: thumb })
  })

  it('refuses anything malformed or oversized', () => {
    assert.equal(splitTemplateUpload(Buffer.from('MOT')), null)
    assert.equal(splitTemplateUpload(upload(art, thumb, 'MOMO')), null)
    assert.equal(splitTemplateUpload(upload(Buffer.alloc(0), thumb)), null)
    assert.equal(splitTemplateUpload(upload(art, Buffer.alloc(0))), null)
    assert.equal(splitTemplateUpload(upload(art, thumb, 'MOTP', 5000)), null)
    assert.equal(splitTemplateUpload(upload(Buffer.alloc(TEMPLATE_ART_MAX_BYTES + 1), thumb)), null)
    assert.equal(splitTemplateUpload(upload(art, Buffer.alloc(TEMPLATE_THUMB_MAX_BYTES + 1))), null)
  })
})

describe('shapes', () => {
  it('knows the two families and nothing else', () => {
    assert.equal(templateLayout({ width: 1400, height: 4200 }), '4x1')
    assert.equal(templateLayout({ width: 1400, height: 4199 }), '4x1')
    assert.equal(templateLayout({ width: 1400, height: 1326 }), '2x2') // green-red
    assert.equal(templateLayout({ width: 1400, height: 1244 }), '2x2') // terrazzo
    assert.equal(templateLayout({ width: 1400, height: 2100 }), null)
    assert.equal(templateLayout({ width: 1400, height: 1000 }), null)
  })

  it('wants a thumbnail of the same shape', () => {
    assert.equal(thumbnailMatches(RIBBON, { width: 132, height: 396 }), true)
    assert.equal(thumbnailMatches(CARD, { width: 446, height: 396 }), true)
    assert.equal(thumbnailMatches(RIBBON, { width: 396, height: 396 }), false)
    assert.equal(thumbnailMatches(RIBBON, { width: 1400, height: 4200 }), false)
  })
})

describe('readSlots', () => {
  it('accepts uneven positions, and radius', () => {
    assert.deepEqual(readSlots(mothersDay2, '4x1', RIBBON), mothersDay2)
    const rounded = card.map((slot) => ({ ...slot, radius: 0.02 }))
    assert.deepEqual(readSlots(rounded, '2x2', CARD), rounded)
  })

  it('puts slots in the order photos go in, whatever order they came', () => {
    assert.deepEqual(readSlots([...mothersDay2].reverse(), '4x1', RIBBON), mothersDay2)
    const [tl, tr, bl, br] = card
    assert.deepEqual(readSlots([br, bl, tr, tl], '2x2', CARD), card)
  })

  it('refuses what the booth could not draw', () => {
    const change = (index: number, patch: object) =>
      mothersDay2.map((slot, i) => (i === index ? { ...slot, ...patch } : slot))
    const bad: [string, unknown][] = [
      ['three slots', mothersDay2.slice(0, 3)],
      ['not an array', { 0: mothersDay2[0] }],
      ['a different size', change(1, { w: 0.7 })],
      ['overlapping', change(1, { y: 0.1 })],
      ['past the right edge', mothersDay2.map((slot) => ({ ...slot, x: 0.3 }))],
      ['negative', change(0, { y: -0.01 })],
      ['not a number', change(0, { x: '0.1' })],
      ['NaN', change(0, { x: NaN })],
      ['huge radius', change(0, { radius: 0.5 })],
      ['too tall for the camera', mothersDay2.map((slot) => ({ ...slot, w: 0.4 }))],
    ]
    for (const [name, slots] of bad) assert.equal(readSlots(slots, '4x1', RIBBON), null, name)
  })
})

describe('readTemplateEdit', () => {
  it('returns only what was sent', () => {
    assert.deepEqual(readTemplateEdit({ nameEn: '  Mom  ' }, RIBBON), { data: { nameEn: 'Mom' } })
    assert.deepEqual(readTemplateEdit({}, RIBBON), { data: {} })
    assert.deepEqual(
      readTemplateEdit({ footer: { y: 0.93, color: '#AABBCC' }, endsAt: null }, RIBBON),
      { data: { footerY: 0.93, footerColor: '#aabbcc', endsAt: null } },
    )
    assert.deepEqual(readTemplateEdit({ footer: null }, RIBBON), {
      data: { footerY: null, footerColor: null },
    })
  })

  it('names the bad field', () => {
    const bad: [string, Record<string, unknown>][] = [
      ['nameId', { nameId: 'x'.repeat(41) }],
      ['category', { category: 'fancy' }],
      ['slots', { slots: [] }],
      ['footer', { footer: { y: 0.9, color: 'red' } }],
      ['footer', { footer: 'yes' }],
      ['sortOrder', { sortOrder: 1.5 }],
      ['startsAt', { startsAt: 'soon' }],
    ]
    for (const [field, body] of bad) {
      assert.deepEqual(readTemplateEdit(body, RIBBON), { error: field }, field)
    }
  })
})

describe('publishing', () => {
  it('lists what is missing', () => {
    const empty = { nameEn: '', nameId: '', category: null, slots: null }
    assert.deepEqual(publishBlockers(empty), ['nameEn', 'nameId', 'category', 'slots'])
    const ready = { nameEn: 'Mom', nameId: 'Ibu', category: 'cute', slots: mothersDay2 }
    assert.deepEqual(publishBlockers(ready), [])
  })
})

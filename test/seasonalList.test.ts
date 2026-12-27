// Published lists with seasons: uploaded templates and landing banners.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { SeasonalList, inSeason, readSeasonDate, takesPlace } from '../src/lib/seasonalList.js'

const now = new Date('2026-12-27T00:00:00Z')
const before = new Date('2026-12-01T00:00:00Z')
const later = new Date('2027-01-01T00:00:00Z')

describe('seasons', () => {
  it('frees a place once the season ends', () => {
    assert.equal(takesPlace({ publishedAt: before, endsAt: null }, now), true)
    assert.equal(takesPlace({ publishedAt: before, endsAt: later }, now), true)
    assert.equal(takesPlace({ publishedAt: before, endsAt: now }, now), false)
    assert.equal(takesPlace({ publishedAt: null, endsAt: null }, now), false)
  })

  it('starts on the first instant and stops on the last', () => {
    assert.equal(inSeason({ startsAt: null, endsAt: null }, now), true)
    assert.equal(inSeason({ startsAt: now, endsAt: later }, now), true)
    assert.equal(inSeason({ startsAt: later, endsAt: null }, now), false)
    assert.equal(inSeason({ startsAt: before, endsAt: now }, now), false)
  })

  it('reads dates, and tells clearing one from a bad one', () => {
    assert.deepEqual(readSeasonDate('2026-12-27T00:00:00Z'), now)
    assert.equal(readSeasonDate(null), null)
    assert.equal(readSeasonDate('soon'), undefined)
    assert.equal(readSeasonDate(5), undefined)
  })
})

describe('SeasonalList', () => {
  const always = { startsAt: null, endsAt: null }

  it('asks the database once until something changes', async () => {
    let loads = 0
    const list = new SeasonalList('test', () => Promise.resolve([{ ...always, item: ++loads }]))
    assert.deepEqual(await Promise.all([list.items(), list.items()]), [[1], [1]])
    assert.deepEqual(await list.items(), [1])
    list.changed()
    assert.deepEqual(await list.items(), [2])
  })

  it('does not keep a result that a change overtook', async () => {
    let finish: (value: string) => void = () => {}
    const slow = new Promise<string>((resolve) => (finish = resolve))
    const results = [slow, Promise.resolve('new')]
    const list = new SeasonalList('test', async () => [{ ...always, item: await results.shift()! }])
    const first = list.items()
    list.changed()
    assert.deepEqual(await list.items(), ['new'])
    finish('old')
    await first
    assert.deepEqual(await list.items(), ['new'])
  })

  it('answers null rather than something that may be unpublished', async () => {
    let broken = false
    const list = new SeasonalList('test', () =>
      broken ? Promise.reject(new Error('down')) : Promise.resolve([{ ...always, item: 'a' }]),
    )
    assert.deepEqual(await list.items(), ['a'])
    broken = true
    assert.deepEqual(await list.items(), ['a'])
    list.changed()
    assert.equal(await list.items(), null)
  })
})

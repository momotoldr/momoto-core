// Which log events email the team, and how often (src/lib/opsAlerts.ts).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { logger, setLogListener } from '../src/lib/logger.js'
import { createAlerter, type OpsAlert } from '../src/lib/opsAlerts.js'

const MINUTE = 60_000
const T0 = Date.parse('2026-12-23T00:00:00Z')

function setup() {
  const sent: OpsAlert[] = []
  const alerter = createAlerter((alert) => {
    sent.push(alert)
    return Promise.resolve()
  })
  return { sent, onLog: alerter.onLog, settled: alerter.settled }
}

const mismatch = (orderId: string) => ({ orderId, expected: 12999, reported: '1.00' })

describe('ops alerts', () => {
  it('emails the first amount mismatch, with the order and both amounts', () => {
    const { sent, onLog } = setup()
    onLog('payments.amount_mismatch', { ...mismatch('A'), userId: 'someone' }, T0)
    assert.equal(sent.length, 1)
    assert.equal(sent[0]!.count, 1)
    assert.deepEqual(sent[0]!.details, [
      { label: 'orderId', value: 'A' },
      { label: 'expected', value: '12999' },
      { label: 'reported', value: '1.00' },
    ])
  })

  it('emails once a day about an order the sweep re-checks every 5 minutes', () => {
    const { sent, onLog } = setup()
    for (let at = 0; at < 3 * 24 * 60; at += 5) {
      onLog('payments.amount_mismatch', mismatch('A'), T0 + at * MINUTE)
    }
    assert.equal(sent.length, 3)
    assert.equal(sent[1]!.count, 288)
  })

  it('never lets one order silence another', () => {
    const { sent, onLog } = setup()
    onLog('payments.amount_mismatch', mismatch('A'), T0)
    onLog('payments.amount_mismatch', mismatch('B'), T0 + 1)
    assert.equal(sent.length, 2)
  })

  it('waits for a burst before calling the API broken', () => {
    const { sent, onLog } = setup()
    const fail = (at: number) => onLog('http.unhandled_error', { route: '/strips', err: 'x' }, at)
    // One every two minutes is never ten within ten minutes.
    for (let i = 0; i < 60; i += 1) fail(T0 + i * 2 * MINUTE)
    assert.equal(sent.length, 0)

    const later = T0 + 5 * 60 * MINUTE
    for (let i = 0; i < 30; i += 1) fail(later + i * 1000)
    assert.equal(sent.length, 1)
    assert.deepEqual(sent[0]!.details, [{ label: 'route', value: '/strips' }])
  })

  it('ignores every other event, and a sender that fails', async () => {
    const { sent, onLog } = setup()
    onLog('notify.unreachable', {}, T0)
    onLog('constructor', {}, T0)
    assert.equal(sent.length, 0)

    const failing = createAlerter(() => Promise.reject(new Error('down')))
    failing.onLog('process.uncaught_exception', {}, T0)
    await failing.settled()
  })

  it('hears warnings and errors from the logger, not routine lines', (t) => {
    for (const method of ['log', 'warn', 'error'] as const) t.mock.method(console, method, () => {})
    const heard: string[] = []
    setLogListener((event) => heard.push(event))
    t.after(() => setLogListener(null))
    logger.info('a')
    logger.warn('b')
    logger.error('c', { orderId: 'A' })
    assert.deepEqual(heard, ['b', 'c'])
  })
})

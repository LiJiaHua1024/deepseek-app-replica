import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// node --experimental-transform-types --test scripts/test-usage-breakdown.mjs
const source = new URL('../src/', import.meta.url)

registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL?.startsWith(source.href) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const target = new URL(specifier.slice(0, -3) + '.ts', context.parentURL)
      if (existsSync(target)) {
        return next(target.href, context)
      }
    }
    return next(specifier, context)
  },
})

globalThis.window = new EventTarget()
globalThis.__API_ORIGIN__ = 'https://mock.invalid'

const { readMessageEvent } = await import('../src/services/api/parseEvent.ts')
const { applyEvent } = await import('../src/services/chat/reply.ts')
const { computeUsageBreakdown, hasMessageUsage, isOffPeakBeijingTime } =
  await import('../src/services/chat/usageBreakdown.ts')
const { WINDOW_TOKENS } = await import('../src/services/chat/context.ts')

const bjTime = (iso) => Date.parse(`${iso}+08:00`)

const makeMsg = (overrides = {}) => ({
  id: 'm1',
  role: 'assistant',
  createdAt: bjTime('2026-12-21T10:00:00'),
  model: 'deepseek-flash',
  prefix: true,
  status: 'done',
  blocks: [{ type: 'text', text: 'hi' }],
  usage: {
    input_tokens: 60,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 8,
  },
  ...overrides,
})

test('Beijing peak and off-peak time boundaries', () => {
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T08:59:59')), true)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T09:00:00')), false)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T11:59:59')), false)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T12:00:00')), true)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T13:59:59')), true)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T14:00:00')), false)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T17:59:59')), false)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-21T18:00:00')), true)
  // Weekends
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-19T10:00:00')), true)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-12-20T15:00:00')), true)
  // 2026 Chinese public holiday (National Day, Thursday 10:00)
  assert.equal(isOffPeakBeijingTime(bjTime('2026-10-01T10:00:00')), true)
})

test('Flash peak CNY matches official app screenshot exactly', () => {
  const result = computeUsageBreakdown(makeMsg(), 'zh-CN')
  assert.ok(result)
  assert.equal(result.hasPricing, true)
  assert.equal(result.currency, 'CNY')
  assert.equal(result.isOffPeak, false)
  assert.equal(result.totalAmount, '0.000184')
  assert.equal(result.contextPercent, 0)
  assert.deepEqual(result.items, [
    { kind: 'cache_miss', tokens: 60, unitPrice: '2', amount: '0.00012 元' },
    { kind: 'output', tokens: 8, unitPrice: '8', amount: '0.000064 元' },
  ])
})

test('Flash off-peak CNY with cache hit and cache miss', () => {
  const result = computeUsageBreakdown(
    makeMsg({
      createdAt: bjTime('2026-12-20T18:44:00'),
      usage: {
        input_tokens: 100,
        cache_creation_input_tokens: 50,
        cache_read_input_tokens: 1000,
        output_tokens: 250,
      },
    }),
    'zh-CN'
  )
  assert.ok(result)
  assert.equal(result.isOffPeak, true)
  assert.equal(result.totalAmount, '0.00117')
  assert.deepEqual(result.items, [
    { kind: 'cache_hit', tokens: 1000, unitPrice: '0.02', amount: '0.00002 元' },
    { kind: 'cache_miss', tokens: 150, unitPrice: '1', amount: '0.00015 元' },
    { kind: 'output', tokens: 250, unitPrice: '4', amount: '0.001 元' },
  ])
})

test('Pro peak USD formatting and precision', () => {
  const result = computeUsageBreakdown(
    makeMsg({
      model: 'deepseek-v4-pro',
      usage: {
        input_tokens: 1000,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 1000,
        output_tokens: 1000,
      },
    }),
    'en-US'
  )
  assert.ok(result)
  assert.equal(result.currency, 'USD')
  assert.equal(result.totalAmount, '0.005324')
  assert.equal(result.items[0].unitPrice, '$0.044')
  assert.equal(result.items[1].unitPrice, '$1.32')
  assert.equal(result.items[2].unitPrice, '$3.96')
})

test('Custom endpoint degrades cleanly without fabricated price', () => {
  const result = computeUsageBreakdown(
    makeMsg({
      customEndpoint: true,
      model: 'gpt-custom',
      usage: {
        input_tokens: 65536,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
      },
    }),
    'zh-CN'
  )
  assert.ok(result)
  assert.equal(result.hasPricing, false)
  assert.equal(result.totalAmount, null)
  assert.equal(result.items[0].unitPrice, null)
  assert.equal(result.items[0].amount, null)
  assert.equal(result.contextPercent, 50)
})

test('Context percentage rounding and clamping', () => {
  assert.equal(
    computeUsageBreakdown(
      makeMsg({
        usage: {
          input_tokens: Math.round(WINDOW_TOKENS * 0.01),
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: 0,
        },
      }),
      'zh-CN'
    ).contextPercent,
    1
  )
  assert.equal(
    computeUsageBreakdown(
      makeMsg({
        usage: {
          input_tokens: WINDOW_TOKENS + 5000,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: 0,
        },
      }),
      'zh-CN'
    ).contextPercent,
    100
  )
})

test('Refusal and zero-token messages hide usage entry', () => {
  assert.equal(hasMessageUsage(makeMsg({ stopReason: 'refusal' })), false)
  assert.equal(
    hasMessageUsage(
      makeMsg({
        usage: {
          input_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: 0,
        },
      })
    ),
    false
  )
})

test('parseEvent and applyEvent tolerate missing cache fields and incremental delta usage', () => {
  const startEvent = readMessageEvent({
    type: 'message_start',
    message: {
      id: 'msg_1',
      model: 'deepseek-flash',
      usage: { input_tokens: 120, output_tokens: 0 },
    },
  })
  assert.ok(startEvent && startEvent.type === 'message_start')
  assert.deepEqual(startEvent.message.usage, {
    input_tokens: 120,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 0,
  })

  const deltaEvent = readMessageEvent({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 45 },
  })
  assert.ok(deltaEvent && deltaEvent.type === 'message_delta')

  let reply = makeMsg({ usage: undefined, status: 'pending' })
  const blockMap = new Map()
  reply = applyEvent(reply, startEvent, Date.now(), blockMap)
  reply = applyEvent(reply, deltaEvent, Date.now(), blockMap)
  assert.deepEqual(reply.usage, {
    input_tokens: 120,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 45,
  })

  const fullDelta = readMessageEvent({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: {
      input_tokens: 60,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 30,
      output_tokens: 8,
    },
  })
  reply = applyEvent(reply, fullDelta, Date.now(), blockMap)
  assert.deepEqual(reply.usage, {
    input_tokens: 60,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 30,
    output_tokens: 8,
  })
})

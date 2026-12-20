import type { Locale } from '../../i18n/locale.js'
import type { MessageUsage } from '../api/types.js'
import { WINDOW_TOKENS } from './context.js'
import type { AssistantMessage } from './types.js'

const CUSTOM_CONTEXT_WINDOW = 128 * 1024
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

export type UsageCurrency = 'CNY' | 'USD'

/** 单位：每百万 tokens，整数放大 1000 倍存储（milli-unit），避免浮点误差。 */
type ScaledPricing = {
  cacheHit: number
  cacheMiss: number
  output: number
}

type ModelPricingTable = {
  cny: { peak: ScaledPricing; offPeak: ScaledPricing }
  usd: { peak: ScaledPricing; offPeak: ScaledPricing }
}

const FLASH_PRICING: ModelPricingTable = {
  cny: {
    peak: { cacheHit: 40, cacheMiss: 2_000, output: 8_000 },
    offPeak: { cacheHit: 20, cacheMiss: 1_000, output: 4_000 },
  },
  usd: {
    peak: { cacheHit: 6, cacheMiss: 300, output: 1_200 },
    offPeak: { cacheHit: 3, cacheMiss: 150, output: 600 },
  },
}

const PRO_PRICING: ModelPricingTable = {
  cny: {
    peak: { cacheHit: 300, cacheMiss: 9_000, output: 27_000 },
    offPeak: { cacheHit: 150, cacheMiss: 4_500, output: 13_500 },
  },
  usd: {
    peak: { cacheHit: 44, cacheMiss: 1_320, output: 3_960 },
    offPeak: { cacheHit: 22, cacheMiss: 660, output: 1_980 },
  },
}

/** 2026 年中国法定节假日（不含普通周末，周末已由 getUTCDay 判定）。 */
const CHINA_HOLIDAYS_2026 = new Set<string>([
  // 元旦 01-01 .. 01-03
  '2026-01-01',
  '2026-01-02',
  '2026-01-03',
  // 春节 02-15 .. 02-23
  '2026-02-15',
  '2026-02-16',
  '2026-02-17',
  '2026-02-18',
  '2026-02-19',
  '2026-02-20',
  '2026-02-21',
  '2026-02-22',
  '2026-02-23',
  // 清明 04-04 .. 04-06
  '2026-04-04',
  '2026-04-05',
  '2026-04-06',
  // 劳动节 05-01 .. 05-05
  '2026-05-01',
  '2026-05-02',
  '2026-05-03',
  '2026-05-04',
  '2026-05-05',
  // 端午 06-19 .. 06-21
  '2026-06-19',
  '2026-06-20',
  '2026-06-21',
  // 中秋 09-25 .. 09-27
  '2026-09-25',
  '2026-09-26',
  '2026-09-27',
  // 国庆 10-01 .. 10-07
  '2026-10-01',
  '2026-10-02',
  '2026-10-03',
  '2026-10-04',
  '2026-10-05',
  '2026-10-06',
  '2026-10-07',
])

const isProModel = (model: string): boolean => {
  const normalized = model.trim().toLowerCase()
  return /^deepseek-.*-pro(?:$|-)/.test(normalized) || normalized.startsWith('claude-opus')
}

const isOfficialFlashModel = (model: string | null): boolean => {
  if (model === null) {
    return true
  }
  const normalized = model.trim().toLowerCase()
  if (!normalized) {
    return true
  }
  return (
    normalized === 'deepseek-flash' ||
    normalized === 'deepseek-v4-flash' ||
    normalized === 'deepseek-v4-flash-vision-exp' ||
    normalized === 'deepseek-chat' ||
    normalized === 'deepseek-reasoner' ||
    /^deepseek-.*-flash(?:$|-)/.test(normalized)
  )
}

const resolveModelPricing = (
  model: string | null,
  customEndpoint?: boolean
): ModelPricingTable | null => {
  if (customEndpoint) {
    return null
  }
  if (model !== null && isProModel(model)) {
    return PRO_PRICING
  }
  if (isOfficialFlashModel(model)) {
    return FLASH_PRICING
  }
  return null
}

const pad2 = (value: number) => (value < 10 ? `0${value}` : String(value))

/**
 * 按北京时间（UTC+8）判定是否处于空闲时段：
 * 周末及中国法定节假日全天空闲；工作日 09:00-12:00、14:00-18:00 为高峰时段，其余为空闲时段。
 */
export const isOffPeakBeijingTime = (timestampMs: number): boolean => {
  const bj = new Date(timestampMs + BEIJING_OFFSET_MS)
  const day = bj.getUTCDay()
  if (day === 0 || day === 6) {
    return true
  }
  const dateKey = `${bj.getUTCFullYear()}-${pad2(bj.getUTCMonth() + 1)}-${pad2(bj.getUTCDate())}`
  if (CHINA_HOLIDAYS_2026.has(dateKey)) {
    return true
  }
  const hour = bj.getUTCHours()
  const isPeak = (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
  return !isPeak
}

/** 将整数按 10^decimals 缩放格式化为定点十进制字符串，去掉多余尾零，绝不产生科学计数法。 */
const formatScaledDecimal = (scaled: bigint, decimals: number): string => {
  if (scaled === 0n) {
    return '0'
  }
  const negative = scaled < 0n
  const digits = (negative ? -scaled : scaled).toString()
  let result: string
  if (digits.length <= decimals) {
    result = `0.${'0'.repeat(decimals - digits.length)}${digits}`
  } else {
    const split = digits.length - decimals
    result = `${digits.slice(0, split)}.${digits.slice(split)}`
  }
  if (result.includes('.')) {
    result = result.replace(/\.?0+$/, '')
  }
  return negative ? `-${result}` : result
}

const getTotalUsageTokens = (usage: MessageUsage): number =>
  usage.input_tokens +
  usage.cache_creation_input_tokens +
  usage.cache_read_input_tokens +
  usage.output_tokens

/** 仅非拒绝且总 token 大于 0 的助手消息显示「本轮用量」入口。 */
export const hasMessageUsage = (message: AssistantMessage): boolean => {
  if (message.stopReason === 'refusal' || !message.usage) {
    return false
  }
  const total = getTotalUsageTokens(message.usage)
  return Number.isFinite(total) && total > 0
}

export const resolveUsageCurrency = (locale: Locale): UsageCurrency =>
  locale === 'zh-CN' || locale === 'zh-Hant' || locale === 'zh-HK' ? 'CNY' : 'USD'

export type UsageBreakdownItem = {
  kind: 'cache_hit' | 'cache_miss' | 'output'
  tokens: number
  unitPrice: string | null
  amount: string | null
}

export type UsageBreakdown = {
  currency: UsageCurrency
  hasPricing: boolean
  isOffPeak: boolean
  totalAmount: string | null
  items: UsageBreakdownItem[]
  totalTokens: number
  windowTokens: number
  contextProgress: number
  contextPercent: number
}

const formatCost = (value: string, currency: UsageCurrency) =>
  currency === 'CNY' ? `${value} 元` : `$${value}`

const formatUnitPriceValue = (scaledPerMillion: number, currency: UsageCurrency) => {
  const num = formatScaledDecimal(BigInt(scaledPerMillion), 3)
  return currency === 'CNY' ? num : `$${num}`
}

export const computeUsageBreakdown = (
  message: AssistantMessage,
  locale: Locale
): UsageBreakdown | null => {
  if (!hasMessageUsage(message) || !message.usage) {
    return null
  }
  const { usage } = message
  const currency = resolveUsageCurrency(locale)
  const pricingTable = resolveModelPricing(message.model, message.customEndpoint)
  const isOffPeak = isOffPeakBeijingTime(message.createdAt)
  const rates = pricingTable
    ? currency === 'CNY'
      ? isOffPeak
        ? pricingTable.cny.offPeak
        : pricingTable.cny.peak
      : isOffPeak
        ? pricingTable.usd.offPeak
        : pricingTable.usd.peak
    : null

  const cacheHitTokens = Math.max(0, Math.round(usage.cache_read_input_tokens))
  const cacheMissTokens = Math.max(
    0,
    Math.round(usage.input_tokens + usage.cache_creation_input_tokens)
  )
  const outputTokens = Math.max(0, Math.round(usage.output_tokens))
  const totalTokens = cacheHitTokens + cacheMissTokens + outputTokens

  const items: UsageBreakdownItem[] = []
  let totalScaledCost = 0n

  const pushItem = (
    kind: UsageBreakdownItem['kind'],
    tokens: number,
    rateScaledPerMillion: number | null
  ) => {
    if (rateScaledPerMillion === null) {
      items.push({ kind, tokens, unitPrice: null, amount: null })
      return
    }
    const itemScaled = BigInt(tokens) * BigInt(rateScaledPerMillion)
    totalScaledCost += itemScaled
    items.push({
      kind,
      tokens,
      unitPrice: formatUnitPriceValue(rateScaledPerMillion, currency),
      amount: formatCost(formatScaledDecimal(itemScaled, 9), currency),
    })
  }

  if (cacheHitTokens > 0) {
    pushItem('cache_hit', cacheHitTokens, rates?.cacheHit ?? null)
  }
  if (cacheMissTokens > 0 || (cacheHitTokens === 0 && outputTokens === 0)) {
    pushItem('cache_miss', cacheMissTokens, rates?.cacheMiss ?? null)
  }
  if (outputTokens > 0) {
    pushItem('output', outputTokens, rates?.output ?? null)
  }

  const windowTokens = message.customEndpoint ? CUSTOM_CONTEXT_WINDOW : WINDOW_TOKENS
  const contextProgress = Math.min(1, Math.max(0, totalTokens / windowTokens))
  const contextPercent = Math.min(100, Math.round(contextProgress * 100))

  return {
    currency,
    hasPricing: rates !== null,
    isOffPeak,
    totalAmount: rates ? formatScaledDecimal(totalScaledCost, 9) : null,
    items,
    totalTokens,
    windowTokens,
    contextProgress,
    contextPercent,
  }
}

import { localeLabels } from './localeLabels.js'

export type Locale = keyof typeof localeLabels
export type LocalePreference = Locale | 'system'

export const defaultLocale: Locale = 'en-US'

export const getLocaleDirection = (locale: Locale): 'rtl' | 'ltr' =>
  locale === 'ar' || locale === 'fa' || locale === 'he' || locale === 'ur' ? 'rtl' : 'ltr'

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && Object.hasOwn(localeLabels, value)

export const localeOptions = (Object.entries(localeLabels) as [Locale, string][]).map(
  ([id, label]) => ({ id, label, lang: id })
)

const localeByTag = new Map(localeOptions.map(({ id }) => [id.toLowerCase(), id]))
const latinAmericanSpanish =
  /^es-(?:ar|bo|br|bz|cl|co|cr|cu|do|ec|gt|hn|mx|ni|pa|pe|pr|py|sv|uy|ve)$/

export const resolveSystemLocale = (languages: readonly string[]): Locale => {
  for (const language of languages) {
    const tag = language.toLowerCase().replace(/-(?:u|x)-.*$/, '')
    const exact = localeByTag.get(tag)
    if (exact) {
      return exact
    }

    const base = tag.split('-')[0]
    if (base === 'zh') {
      if (tag.includes('-hans')) {
        return 'zh-CN'
      }
      if (tag.endsWith('-hk')) {
        return 'zh-HK'
      }
      return /-(hant|mo|tw)(-|$)/.test(tag) ? 'zh-Hant' : 'zh-CN'
    }
    if (base === 'en') {
      return 'en-US'
    }
    if (base === 'pt') {
      return tag === 'pt' || tag.endsWith('-br') ? 'pt-BR' : 'pt-PT'
    }
    if (base === 'iw') {
      return 'he'
    }
    if (base === 'in') {
      return 'id'
    }
    if (latinAmericanSpanish.test(tag)) {
      return 'es-419'
    }

    const fallback = localeByTag.get(base)
    if (fallback) {
      return fallback
    }
  }
  return defaultLocale
}

export const getSystemLocale = (): Locale =>
  typeof navigator === 'undefined'
    ? 'zh-CN'
    : resolveSystemLocale(navigator.languages?.length ? navigator.languages : [navigator.language])

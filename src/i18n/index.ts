import { useSettings } from '../services/settings.js'
import { defaultLocale, localeOptions, type Locale } from './locale.js'
import officialMessages from './officialMessages.json' with { type: 'json' }
import projectMessages from './projectMessages.json' with { type: 'json' }
import {
  androidColdStartGreeting as enAndroidColdStartGreeting,
  androidWelcomeMessages as enAndroidWelcomeMessages,
  en,
} from './en.js'
import {
  androidColdStartGreeting as zhAndroidColdStartGreeting,
  androidWelcomeMessages as zhAndroidWelcomeMessages,
  zh,
} from './zh.js'

export type TranslationKey = keyof typeof zh
export type TranslationParams = Record<string, string | number | TranslationMessage>
export type TranslationMessage = { key: TranslationKey; params?: TranslationParams }
/** 带文字链接的提示：link 跟在正文后，在新窗口打开；type 为 error 时前面带错误图标 */
export type LinkedMessage = TranslationMessage & {
  type?: 'error'
  link?: { key: TranslationKey; href: string }
}

export const isTranslationKey = (key: unknown): key is TranslationKey =>
  typeof key === 'string' && Object.hasOwn(zh, key)

type AdditionalLocale = Exclude<Locale, 'en-US' | 'zh-CN'>
type OfficialKey = keyof (typeof officialMessages)[AdditionalLocale]
type ProjectKey = Exclude<TranslationKey, OfficialKey>

const official: Record<AdditionalLocale, Record<OfficialKey, string>> = officialMessages
const project: Record<
  AdditionalLocale,
  Record<ProjectKey, string> & Partial<Record<OfficialKey, string>>
> = projectMessages

const getMessages = (locale: Locale): Record<TranslationKey, string> => {
  if (locale === 'en-US') {
    return { ...en, ...officialMessages[locale] }
  }
  if (locale === 'zh-CN') {
    return { ...zh, ...officialMessages[locale] }
  }
  return { ...official[locale], ...project[locale] }
}

const oneChatMessages: Partial<Record<TranslationKey, TranslationKey>> = {
  androidPinConfirm: 'androidPinConfirmOne',
  androidUnpinConfirm: 'androidUnpinConfirmOne',
  androidPinnedChats: 'androidPinnedChatsOne',
  androidUnpinnedChats: 'androidUnpinnedChatsOne',
}

const createTranslate = (locale: Locale) => {
  const messages = getMessages(locale)
  const translateMessage = (key: TranslationKey, params?: TranslationParams): string => {
    const singular = params?.count === 1 ? oneChatMessages[key] : undefined
    const messageKey = singular ?? key
    const message = messages[messageKey]
    return message.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = params?.[name]
      if (typeof value === 'string' || typeof value === 'number') {
        return String(value)
      }
      return value && isTranslationKey(value.key)
        ? translateMessage(value.key, value.params)
        : placeholder
    })
  }
  return translateMessage
}

const translators = new Map(localeOptions.map(({ id }) => [id, createTranslate(id)]))
const defaultTranslate = createTranslate(defaultLocale)

const androidWelcomeMessages = new Map<Locale, readonly string[]>([
  ['zh-CN', zhAndroidWelcomeMessages],
  ['en-US', enAndroidWelcomeMessages],
])

const androidColdStartGreeting = new Map<Locale, string>([
  ['zh-CN', zhAndroidColdStartGreeting],
  ['en-US', enAndroidColdStartGreeting],
])

export const useAndroidWelcomeMessages = () =>
  useSettings((state) => androidWelcomeMessages.get(state.locale))

export const useAndroidColdStartGreeting = () =>
  useSettings((state) => androidColdStartGreeting.get(state.locale))

export const getTranslate = (locale: Locale) => translators.get(locale) ?? defaultTranslate

/** 组件订阅语言变化；普通函数在调用时读取当前语言。 */
export const useTranslate = () => useSettings((state) => getTranslate(state.locale))

export const translate = (key: TranslationKey, params?: TranslationParams): string =>
  getTranslate(useSettings.getState().locale)(key, params)

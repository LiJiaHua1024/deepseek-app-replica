import { getHighlightLang, isHighlightLoaded, loadHighlight } from '../markdown/highlight.js'
import { loadFile } from './db.js'
import { describeReply } from './describe.js'
import type { AssistantMessage, Message, UserMessage } from './types.js'

export type ShareTurn = {
  groupId: string
  user?: UserMessage
  assistant?: AssistantMessage
}

export const isShareableAssistant = (message: AssistantMessage): boolean => {
  if ((message.status !== 'done' && message.status !== 'stopped') || message.stopReason === 'refusal') {
    return false
  }
  for (const block of message.blocks) {
    if (block.type === 'text') {
      if (block.text.trim()) {
        return true
      }
    } else if (block.type === 'thinking') {
      if (block.thinking) {
        return true
      }
    } else if (block.type === 'server_tool_use') {
      if (block.input.action !== 'read_link') {
        return true
      }
    }
  }
  const notice = describeReply(message)
  return Boolean(notice?.presentation === 'response' && notice.text.trim())
}

export const buildShareTurns = (messages: readonly Message[]): ShareTurn[] => {
  const turns: ShareTurn[] = []
  for (let i = 0; i < messages.length; i++) {
    const current = messages[i]
    if (current.role === 'user') {
      const next = messages[i + 1]
      if (next?.role === 'assistant' && isShareableAssistant(next)) {
        turns.push({ groupId: current.id, user: current, assistant: next })
        i++
      } else if (current.content.trim() || current.files.length > 0) {
        turns.push({ groupId: current.id, user: current })
      }
      continue
    }
    if (isShareableAssistant(current)) {
      turns.push({ groupId: current.id, assistant: current })
    }
  }
  return turns
}

export const findTurnGroupId = (turns: readonly ShareTurn[], messageId: string): string | null => {
  for (const turn of turns) {
    if (turn.user?.id === messageId || turn.assistant?.id === messageId) {
      return turn.groupId
    }
  }
  return null
}

const FENCE_LANG_PATTERN = /^ {0,3}(?:`{3,}|~{3,})([^\s`~]*)/gm

const collectCodeLanguages = (markdown: string, langs: Set<string>) => {
  FENCE_LANG_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = FENCE_LANG_PATTERN.exec(markdown)) !== null) {
    const raw = match[1]?.trim().toLowerCase()
    if (!raw) {
      continue
    }
    const prismLang = getHighlightLang(raw)
    if (prismLang && !isHighlightLoaded(prismLang)) {
      langs.add(prismLang)
    }
  }
}

const blobToDataUrl = (blob: Blob, signal: AbortSignal): Promise<string> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const reader = new FileReader()
    const onAbort = () => {
      reader.abort()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    reader.onload = () => {
      signal.removeEventListener('abort', onAbort)
      resolve(typeof reader.result === 'string' ? reader.result : '')
    }
    reader.onerror = () => {
      signal.removeEventListener('abort', onAbort)
      reject(reader.error ?? new Error('Unable to read attachment'))
    }
    reader.readAsDataURL(blob)
  })

export const preloadShareResources = async (
  turns: readonly ShareTurn[],
  signal: AbortSignal
): Promise<Record<string, string>> => {
  signal.throwIfAborted()
  const langs = new Set<string>()
  const imageIds = new Set<string>()
  for (const turn of turns) {
    if (turn.user) {
      for (const file of turn.user.files) {
        if (file.isImage) {
          imageIds.add(file.id)
        }
      }
    }
    if (turn.assistant) {
      for (const block of turn.assistant.blocks) {
        if (block.type === 'text') {
          collectCodeLanguages(block.text, langs)
        } else if (block.type === 'thinking') {
          collectCodeLanguages(block.thinking, langs)
        }
      }
    }
  }

  const imageEntries: Array<readonly [string, string]> = []
  await Promise.all([
    ...[...langs].map((lang) => loadHighlight(lang).catch(() => undefined)),
    ...[...imageIds].map(async (id) => {
      try {
        const blob = await loadFile(id)
        signal.throwIfAborted()
        if (!blob) {
          return
        }
        const dataUrl = await blobToDataUrl(blob, signal)
        if (dataUrl) {
          imageEntries.push([id, dataUrl] as const)
        }
      } catch (error) {
        if (signal.aborted) {
          throw error
        }
      }
    }),
  ])
  signal.throwIfAborted()
  return Object.fromEntries(imageEntries)
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

const waitForPendingMermaid = (stageEl: HTMLElement, signal: AbortSignal) => {
  const isPending = () => stageEl.querySelector('[data-mermaid-pending="true"]') !== null
  if (!isPending()) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const done = () => {
      observer.disconnect()
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve()
    }
    const onAbort = () => {
      observer.disconnect()
      window.clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const observer = new MutationObserver(() => {
      if (!isPending()) {
        done()
      }
    })
    observer.observe(stageEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-mermaid-pending'],
    })
    const timer = window.setTimeout(done, 4000)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

const waitForStageImages = (stageEl: HTMLElement, signal: AbortSignal) => {
  const images = Array.from(stageEl.querySelectorAll('img'))
  if (images.every((img) => img.complete)) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const check = () => {
      if (images.every((img) => img.complete)) {
        finish()
      }
    }
    const finish = () => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      images.forEach((img) => {
        img.removeEventListener('load', check)
        img.removeEventListener('error', check)
      })
      resolve()
    }
    const onAbort = () => {
      window.clearTimeout(timer)
      images.forEach((img) => {
        img.removeEventListener('load', check)
        img.removeEventListener('error', check)
      })
      reject(new DOMException('Aborted', 'AbortError'))
    }
    images.forEach((img) => {
      if (!img.complete) {
        img.addEventListener('load', check, { once: true })
        img.addEventListener('error', check, { once: true })
      }
    })
    const timer = window.setTimeout(finish, 2500)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export const waitForShareStageReady = async (
  stageEl: HTMLElement,
  signal: AbortSignal
): Promise<void> => {
  await waitForPendingMermaid(stageEl, signal)
  if (document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
    ])
  }
  signal.throwIfAborted()
  await waitForStageImages(stageEl, signal)
  await nextFrame()
  signal.throwIfAborted()
  await nextFrame()
  signal.throwIfAborted()
}

const escapeAttr = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

const collectStylesheets = () => {
  const parts: string[] = []
  for (const node of document.querySelectorAll('link[rel="stylesheet"], style')) {
    if (node instanceof HTMLLinkElement && node.href) {
      parts.push(`<link rel="stylesheet" href="${escapeAttr(node.href)}" />`)
    } else if (node instanceof HTMLStyleElement && node.textContent) {
      parts.push(`<style>${node.textContent.replace(/<\/style/gi, '<\\/style')}</style>`)
    }
  }
  return parts.join('\n')
}

export const buildShareCaptureHtml = (
  shareRoot: HTMLElement,
  widthCssPx: number,
  bgColor: string
): string => {
  const htmlEl = document.documentElement
  const bodyEl = document.body
  const htmlAttrs = [
    htmlEl.lang ? `lang="${escapeAttr(htmlEl.lang)}"` : '',
    htmlEl.hasAttribute('data-android') ? 'data-android=""' : '',
    htmlEl.hasAttribute('data-no-flex-gap') ? 'data-no-flex-gap=""' : '',
    htmlEl.style.cssText ? `style="${escapeAttr(htmlEl.style.cssText)}"` : '',
  ]
    .filter(Boolean)
    .join(' ')
  const bodyAttrs = bodyEl.hasAttribute('data-ds-dark-theme')
    ? 'class="dark" data-ds-dark-theme="dark"'
    : 'class="light"'
  const overrideCss = `
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      overflow: hidden !important;
      background: ${bgColor} !important;
    }
    *, *::before, *::after {
      animation: none !important;
      transition: none !important;
    }
    #share-stage {
      position: relative;
      top: 0;
      left: 0;
      width: 100%;
      box-sizing: border-box;
      background: ${bgColor};
    }
    #share-stage pre,
    #share-stage .markdown-table-wrapper,
    #share-stage .ds-markdown-math,
    #share-stage .md-mermaid-diagram {
      overflow: hidden !important;
    }
    ::-webkit-scrollbar {
      display: none !important;
    }
  `

  return `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${widthCssPx},initial-scale=1" />
${collectStylesheets()}
<style>${overrideCss}</style>
</head>
<body ${bodyAttrs}>
<div id="share-stage">${shareRoot.outerHTML}</div>
</body>
</html>`
}

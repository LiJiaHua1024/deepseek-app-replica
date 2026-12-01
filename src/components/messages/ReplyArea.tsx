import { useTranslate } from '../../i18n/index.js'
import { android } from '../../app/android.js'
import { useSettings } from '../../services/settings.js'
import { setInert } from '../../utils/inert.js'
import clsx from 'clsx'
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconBrowseOutline16,
  IconBrowseWarningOutline16,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconCheckedOutline14,
  IconCloseFill14,
  IconLinkOutline16,
  IconRightUpOutline14,
  IconSearchOutline16,
  IconSearchWarningOutline16,
  IconThinkOutline16,
} from '../base/icons.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import {
  getAreaTitle,
  isDeepSearchKind,
  isImageSearchKind,
  type FindStep,
  type OpenStep,
  type PageItem,
  type ReadLinkStep,
  type ReplyView,
  type SearchStep,
  type Source,
  type Step,
} from '../../services/chat/view.js'
import { Tooltip } from '../base/Tooltip.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import { findScrollContainer, useStopFollowing } from './scrollContext.js'
import styles from './ReplyArea.module.css'
import './thinking.markdown.css'

/** 进行中时每秒刷新，用于思考用时与搜索词轮播 */
const useTicker = (active: boolean, interval: number) => {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) {
      return
    }
    const timer = setInterval(() => setTick((value) => value + 1), interval)
    return () => clearInterval(timer)
  }, [active, interval])
  return tick
}

const ANDROID_THINKING_PREVIEW_HEIGHT = 128

/**
 * 思考与工具步骤的时间线：
 * 开启深度思考时带可折叠的标题（正在思考 / 正在搜索 / 正在浏览网页 / 已思考（用时 N 秒））；
 * 未开启时只有工具步骤（如普通搜索的「已阅读 N 个网页」）。
 */
export const ReplyArea = memo(function ReplyArea({
  message,
  view,
  streaming,
  hasResponse,
  staticOpen,
  initialOpen,
  onOpenChange,
}: {
  message: AssistantMessage
  view: ReplyView
  streaming: boolean
  hasResponse: boolean
  staticOpen?: boolean
  initialOpen?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  useTranslate()
  const fold = useSettings((state) => state.foldThinking)
  const [override, setOverride] = useState<boolean | undefined>(initialOpen)
  const [streamExpanded, setStreamExpanded] = useState(false)
  const [previewOverflow, setPreviewOverflow] = useState(false)
  const [retainPreview, setRetainPreview] = useState(false)
  const [stuck, setStuck] = useState(false)
  const [instantCollapse, setInstantCollapse] = useState(false)
  const areaRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const collapseScrollRef = useRef<{ scrollEl: HTMLElement; targetScrollTop: number } | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const stepsRef = useRef<HTMLDivElement>(null)
  const clipRef = useRef<HTMLDivElement>(null)
  const stopFollowing = useStopFollowing()
  const isStatic = staticOpen !== undefined
  const open = staticOpen ?? override ?? (!android || !fold || !hasResponse)
  const titleActive = !isStatic && streaming && !hasResponse
  // 未记录请求开关时，按是否有思考内容显示标题。
  const thinking = message.thinking ?? view.steps.some((step) => step.type === 'thinking')
  const previewActive = Boolean(!isStatic && android && thinking && titleActive)
  const title = thinking ? getAreaTitle(view, streaming, Date.now(), hasResponse) : null
  const stickyHeader = Boolean(!isStatic && android && title && open && (!previewActive || streamExpanded))
  useTicker(titleActive, 1000)

  useEffect(() => {
    if (override !== undefined) {
      onOpenChange?.(override)
    }
  }, [onOpenChange, override])

  useLayoutEffect(() => {
    setInert(clipRef.current, !open)
  }, [open, view.steps.length])

  useLayoutEffect(() => {
    if (!open && collapseScrollRef.current) {
      const { scrollEl, targetScrollTop } = collapseScrollRef.current
      collapseScrollRef.current = null
      scrollEl.scrollTop = targetScrollTop
    }
  }, [open])

  useEffect(() => {
    if (!stickyHeader) {
      setStuck(false)
      return
    }
    const sentinelEl = sentinelRef.current
    const scrollEl = findScrollContainer(areaRef.current)
    if (!sentinelEl || !scrollEl) {
      setStuck(false)
      return
    }
    const updateFallback = () => {
      const sentinelRect = sentinelEl.getBoundingClientRect()
      const scrollRect = scrollEl.getBoundingClientRect()
      setStuck(sentinelRect.bottom <= scrollRect.top + 1)
    }
    if (typeof IntersectionObserver === 'undefined') {
      updateFallback()
      scrollEl.addEventListener('scroll', updateFallback, { passive: true })
      return () => scrollEl.removeEventListener('scroll', updateFallback)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) {
          return
        }
        const rootTop = entry.rootBounds?.top ?? scrollEl.getBoundingClientRect().top
        setStuck(!entry.isIntersecting && entry.boundingClientRect.top <= rootTop + 1)
      },
      { root: scrollEl, threshold: 0 }
    )
    observer.observe(sentinelEl)
    return () => observer.disconnect()
  }, [stickyHeader])

  useLayoutEffect(() => {
    const preview = previewRef.current
    const steps = stepsRef.current
    if (!previewActive || !preview || !steps) {
      setPreviewOverflow(false)
      return
    }
    let frame = 0
    let previousTime = 0
    const follow = (time: number) => {
      frame = 0
      const target = preview.scrollHeight - preview.clientHeight
      const top = preview.scrollTop
      const remaining = target - top
      if (remaining <= 0.5) {
        previousTime = 0
        return
      }
      const elapsed = previousTime ? Math.min(time - previousTime, 50) : 16
      previousTime = time
      preview.scrollTop = top + remaining * (1 - Math.exp(-elapsed / 70))
      if (preview.scrollTop === top) {
        preview.scrollTop = target
        previousTime = 0
        return
      }
      frame = requestAnimationFrame(follow)
    }
    const update = () => {
      const overflow = steps.scrollHeight > ANDROID_THINKING_PREVIEW_HEIGHT
      setPreviewOverflow(overflow)
      if (overflow && !streamExpanded && !frame) {
        frame = requestAnimationFrame(follow)
      }
    }
    const observer = new ResizeObserver(update)
    observer.observe(steps)
    update()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [previewActive, streamExpanded, view.steps.length])

  useEffect(() => {
    if (!previewActive) {
      setStreamExpanded(false)
    }
  }, [previewActive])

  useLayoutEffect(() => {
    if (previewActive) {
      setRetainPreview(previewOverflow && !streamExpanded)
      return
    }
    if (!retainPreview) {
      return
    }
    if (open) {
      setRetainPreview(false)
      return
    }
    const timer = setTimeout(() => setRetainPreview(false), 220)
    return () => clearTimeout(timer)
  }, [previewActive, previewOverflow, streamExpanded, open, retainPreview])

  if (view.steps.length === 0 && (android || !(message.thinking && streaming))) {
    return null
  }
  const stopped = !streaming && !hasResponse
  const compactPreview = (previewActive && !streamExpanded) || (!open && retainPreview)
  const toggle = () => {
    if (previewActive) {
      if (previewOverflow) {
        stopFollowing()
        setStreamExpanded(!streamExpanded)
      }
    } else {
      const nextOpen = !open
      if (android && nextOpen) {
        stopFollowing()
        setInstantCollapse(false)
      } else if (android && !nextOpen && areaRef.current) {
        const scrollEl = findScrollContainer(areaRef.current)
        const overflowAbove = scrollEl
          ? scrollEl.getBoundingClientRect().top - areaRef.current.getBoundingClientRect().top
          : 0
        if (scrollEl && overflowAbove > 1) {
          stopFollowing()
          collapseScrollRef.current = {
            scrollEl,
            targetScrollTop: Math.max(0, scrollEl.scrollTop - overflowAbove),
          }
          setInstantCollapse(true)
        } else {
          setInstantCollapse(false)
        }
      }
      setOverride(nextOpen)
    }
  }
  const steps = view.steps.map((step, index) => (
    <StepItem
      key={stepKey(step, index)}
      step={step}
      message={message}
      sources={view.sources}
      streaming={streaming}
      isLast={index === view.steps.length - 1}
    />
  ))
  return (
    <div
      ref={areaRef}
      className={styles.area}
      data-expanded={android && title && open ? '' : undefined}
      data-sticky-header={stickyHeader ? '' : undefined}
    >
      {stickyHeader ? (
        <div ref={sentinelRef} className={styles.stickySentinel} aria-hidden="true" />
      ) : null}
      {title ? (
        <div
          className={styles.title}
          data-stuck={stuck ? 'true' : undefined}
          role={isStatic ? undefined : 'button'}
          tabIndex={isStatic ? undefined : 0}
          aria-expanded={isStatic ? open : previewActive ? !previewOverflow || streamExpanded : open}
          onClick={isStatic ? undefined : toggle}
          onKeyDown={
            isStatic
              ? undefined
              : (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    toggle()
                  }
                }
          }
        >
          {!android ? (
            <span className={clsx(styles.titleIcon, stopped && styles.stoppedIcon)}>
              <IconThinkOutline16 />
            </span>
          ) : null}
          <span className={clsx(styles.titleText, titleActive && styles.shimmer)}>{title}</span>
          {previewActive ? (
            previewOverflow ? (
              streamExpanded ? (
                <span className={styles.androidChevron} data-open="true" aria-hidden="true">
                  <IconChevronRightOutline14 />
                </span>
              ) : (
                <span className={styles.previewIcon} aria-hidden="true">
                  <IconChevronDownOutline14 />
                  <IconChevronDownOutline14 />
                </span>
              )
            ) : null
          ) : android ? (
            <span className={styles.androidChevron} data-open={open} aria-hidden="true">
              <IconChevronRightOutline14 />
            </span>
          ) : open ? (
            <IconChevronDownOutline14 />
          ) : (
            <IconChevronRightOutline14 />
          )}
        </div>
      ) : null}
      {android && title ? (
        <div
          className={styles.disclosure}
          data-open={open}
          data-instant={isStatic || instantCollapse ? 'true' : undefined}
          aria-hidden={!open}
        >
          <div ref={clipRef} className={styles.disclosureClip}>
            <div
              ref={previewRef}
              className={clsx(
                styles.steps,
                compactPreview && styles.preview,
                compactPreview && (previewOverflow || retainPreview) && styles.previewFade
              )}
            >
              <div ref={stepsRef}>{steps}</div>
            </div>
          </div>
        </div>
      ) : open || !title ? (
        <div className={styles.steps}>{steps}</div>
      ) : null}
    </div>
  )
})

const stepKey = (step: Step, index: number) =>
  step.type === 'thinking' || step.type === 'text' || step.type === 'search'
    ? step.key
    : `${step.type}-${index}`

const StepItem = ({
  step,
  message,
  sources,
  streaming,
  isLast,
}: {
  step: Step
  message: AssistantMessage
  sources: Source[]
  streaming: boolean
  isLast: boolean
}) => {
  switch (step.type) {
    case 'thinking': {
      const lastBlock = step.blocks.at(-1)
      const thinking =
        streaming && lastBlock?.startedAt !== undefined && lastBlock.endedAt === undefined
      return (
        <ContentItem isLast={isLast} active={thinking}>
          <Markdown
            content={step.blocks.map((block) => block.thinking).join('')}
            loading={thinking}
            cacheKey={`${message.id}-${step.key}`}
            disableLink
          />
        </ContentItem>
      )
    }
    case 'text':
      return (
        <ContentItem isLast={isLast} active={false}>
          <Markdown
            content={step.markdown}
            loading={streaming && isLast}
            cacheKey={`${message.id}-${step.key}`}
            disableLink={false}
            sources={sources}
          />
        </ContentItem>
      )
    case 'search':
      return <SearchRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'open':
      return android ? (
        <AndroidOpenRow step={step} messageId={message.id} isLast={isLast} />
      ) : (
        <OpenRow step={step} sources={sources} isLast={isLast} />
      )
    case 'find':
      return <FindRow step={step} isLast={isLast} />
    case 'read_link':
      return <ReadLinkRow step={step} isLast={isLast} />
    default:
      return null
  }
}

/** 思考或过程性文字：左侧圆点 + 竖线，小号 markdown */
const ContentItem = ({
  children,
  active,
  isLast,
}: {
  children: ReactNode
  active: boolean
  isLast: boolean
}) => (
  <div className={clsx(styles.content, 'ds-think-content', isLast && styles.lastItem)}>
    <span className={styles.dot}>
      <span className={clsx(styles.dotInner, !active && styles.inactive)} />
    </span>
    {children}
  </div>
)

/** 搜索：普通搜索为「已阅读 N 个网页」，边想边搜为「搜索到 N 个网页」，点击打开搜索结果 */
const SearchRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: SearchStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const entry = useSearchPanel((state) => state.entry)
  const wip = step.status === 'wip'
  const tick = useTicker(wip && step.queries.length > 1, 2000)
  const count = step.results.length
  const clickable = !wip && count > 0
  const panelEntry = `${message.id}-search-${step.key}`
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'

  let body: ReactNode
  if (wip) {
    body =
      step.queries.length > 0 ? (
        <>
          <span className={styles.prefix}>{t('toolSearchIntro')}</span>
          <span className={styles.query} key={tick}>
            {step.queries[tick % step.queries.length]}
          </span>
        </>
      ) : (
        <span>{t(isImageSearchKind(step.kind) ? 'imageSearching' : 'messageSearching')}</span>
      )
  } else if (interrupted) {
    body = <span>{t('searchStopped')}</span>
  } else if (failed) {
    body = <span>{t('toolSearchFail')}</span>
  } else if (count === 0) {
    body = (
      <span>{t(isDeepSearchKind(step.kind) ? 'toolSearchNoResult' : 'messageSearchNoResult')}</span>
    )
  } else {
    const text = t(
      isDeepSearchKind(step.kind)
        ? count === 1
          ? 'toolSearch1Result'
          : 'toolSearchResults'
        : count === 1
          ? 'messageSearchResult'
          : 'messageSearchResults',
      { count }
    )
    body = (
      <>
        <span className={styles.summary}>{text}</span>
        <SiteThumbnails sources={step.results} />
      </>
    )
  }
  return (
    <div
      className={clsx(
        styles.row,
        !isLast && styles.withLine,
        clickable && styles.clickable,
        entry === panelEntry && styles.active
      )}
      onClick={clickable ? () => toggleSearchPanel(panelEntry, step.results) : undefined}
    >
      <span className={styles.rowIcon}>
        {failed ? <IconSearchWarningOutline16 /> : <IconSearchOutline16 />}
      </span>
      {body}
    </div>
  )
}

/** 工具行外壳：左侧图标，右侧可换行的内容 */
const ToolRow = ({
  icon,
  children,
  isLast,
}: {
  icon: ReactNode
  children: ReactNode
  isLast: boolean
}) => (
  <div className={clsx(styles.tool, !isLast && styles.withLine)}>
    <span className={clsx(styles.rowIcon, styles.toolIcon)}>{icon}</span>
    <div className={styles.toolBody}>{children}</div>
  </div>
)

const PageLink = ({ page, failedTip }: { page: PageItem; failedTip?: string }) => (
  <span
    className={clsx(styles.page, page.status === 'failed' ? styles.pageFailed : styles.pageDone)}
  >
    {page.status === 'failed' ? (
      <Tooltip content={failedTip}>
        <span className={styles.pageText}>{page.title}</span>
      </Tooltip>
    ) : (
      <a className={styles.pageText} href={page.url} target="_blank" rel="noreferrer">
        {page.title}
      </a>
    )}
    <span className={styles.pageIcon}>
      <IconRightUpOutline14 />
    </span>
  </span>
)

const AndroidOpenRow = ({
  step,
  messageId,
  isLast,
}: {
  step: OpenStep
  messageId: string
  isLast: boolean
}) => {
  const t = useTranslate()
  const panelEntry = `${messageId}-open-${step.pages[0]?.id}`
  const active = useSearchPanel((state) => state.entry === panelEntry)
  const reading = step.pages.some((page) => page.status === 'wip')
  const count = step.results.length
  const failed = !reading && count === 0
  const clickable = !reading && count > 0
  const Row = clickable ? 'button' : 'div'
  const label = reading
    ? t('androidToolOpening')
    : failed
      ? t('toolOpenFail')
      : t(count === 1 ? 'androidToolOpenOne' : 'androidToolOpenMany', { count })

  return (
    <Row
      type={clickable ? 'button' : undefined}
      className={clsx(
        styles.row,
        !isLast && styles.withLine,
        clickable && styles.clickable,
        active && styles.active
      )}
      aria-expanded={clickable ? active : undefined}
      onClick={
        clickable
          ? () => toggleSearchPanel(panelEntry, step.results, 'browsedSearchResult')
          : undefined
      }
    >
      <span className={styles.rowIcon}>
        {failed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      </span>
      <span className={styles.summary}>{label}</span>
      {clickable ? <SiteThumbnails sources={step.results} /> : null}
    </Row>
  )
}

/** 边想边搜打开的网页：「浏览 N 个页面」+ 最多 5 个页面 */
const OpenRow = ({
  step,
  sources,
  isLast,
}: {
  step: OpenStep
  sources: Source[]
  isLast: boolean
}) => {
  const t = useTranslate()
  const allFailed = step.pages.every((page) => page.status === 'failed')
  const count = step.pages.length
  const intro = t(count === 1 ? 'toolOpenOneIntro' : 'toolOpensIntro', { count })
  const panelEntry = `open-${step.pages[0]?.id}`
  return (
    <ToolRow
      icon={allFailed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      isLast={isLast}
    >
      {allFailed ? (
        t('toolOpenFail')
      ) : (
        <>
          <span className={styles.intro}>{intro}</span>
          {step.pages.slice(0, 5).map((page) => (
            <PageLink key={page.id} page={page} failedTip={t('toolOpenFailTooltip')} />
          ))}
          {count > 5 ? (
            <span
              className={styles.chip}
              onClick={() =>
                toggleSearchPanel(
                  panelEntry,
                  sources.filter((source) => step.pages.some((page) => page.url === source.url))
                )
              }
            >
              {t('toolOpenViewAll')}
            </span>
          ) : null}
        </>
      )}
    </ToolRow>
  )
}

/** 边想边搜的页内查找：「查找关键词」+ 关键词标签 */
const FindRow = ({ step, isLast }: { step: FindStep; isLast: boolean }) => {
  const t = useTranslate()
  const allFailed = step.patterns.every((item) => item.status === 'failed')
  return (
    <ToolRow
      icon={allFailed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      isLast={isLast}
    >
      {allFailed ? (
        t('toolFindFail')
      ) : (
        <>
          <span className={styles.intro}>{t('toolFindIntro')}</span>
          {step.patterns.map((item) => (
            <Tooltip
              key={item.id}
              content={item.status === 'failed' ? t('toolFindFailTooltip') : null}
            >
              <span className={clsx(styles.chip, item.status === 'failed' && styles.chipFailed)}>
                {item.status === 'wip' ? null : (
                  <span className={styles.chipIcon}>
                    {item.status === 'failed' ? <IconCloseFill14 /> : <IconCheckedOutline14 />}
                  </span>
                )}
                <span className={styles.chipText}>{item.pattern}</span>
              </span>
            </Tooltip>
          ))}
        </>
      )}
    </ToolRow>
  )
}

/** 阅读用户消息中的链接：视图只保留仍在读取的链接。 */
const ReadLinkRow = ({ step, isLast }: { step: ReadLinkStep; isLast: boolean }) => {
  const t = useTranslate()
  return (
    <ToolRow icon={<IconLinkOutline16 />} isLast={isLast}>
      <span className={clsx(styles.intro, styles.shimmer)}>{t('readingLink')}</span>
      {step.links.map((link) => (
        <PageLink key={link.id} page={link} />
      ))}
    </ToolRow>
  )
}

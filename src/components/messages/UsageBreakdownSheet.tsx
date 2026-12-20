import clsx from 'clsx'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { android } from '../../app/android.js'
import { useAndroidBackInterception } from '../../app/useAndroidBackInterception.js'
import { useIsAndroidWide } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  computeUsageBreakdown,
  type UsageBreakdownItem,
} from '../../services/chat/usageBreakdown.js'
import { IconInfoOutline16, IconUsageOutline20 } from '../base/icons.js'
import { closeUsageSheet, useUsageSheet } from './usageSheetState.js'
import styles from './UsageBreakdownSheet.module.css'

const TRANSITION_MS = 240
const RING_SIZE = 18
const RING_CENTER = RING_SIZE / 2
const RING_STROKE = 2.5
const RING_RADIUS = 7.25
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
const ARROW_HEIGHT = 7.5

/** 按官方 Lgu0;.M0 风格混排：ASCII 非空白字符使用等宽字体，空格与中文等使用正文字体。 */
const FormattedMonoText = ({ text }: { text: string }) => {
  const parts = useMemo(() => {
    const result: { text: string; mono: boolean }[] = []
    for (let i = 0; i < text.length; ) {
      const code = text.charCodeAt(i)
      const isMono = code >= 33 && code <= 126
      let end = i + 1
      while (end < text.length) {
        const next = text.charCodeAt(end)
        if ((next >= 33 && next <= 126) !== isMono) {
          break
        }
        end++
      }
      result.push({ text: text.slice(i, end), mono: isMono })
      i = end
    }
    return result
  }, [text])

  return (
    <>
      {parts.map((part, index) =>
        part.mono ? (
          <span key={index} className={styles.mono}>
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        )
      )}
    </>
  )
}

type TooltipPlacement = {
  top: number
  left: number
  arrowLeft: number
  placement: 'below' | 'above'
  maxWidth: number
}

export const UsageBreakdownSheet = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const isAndroidWide = useIsAndroidWide()
  const isDialog = !android || isAndroidWide
  const activeMessage = useUsageSheet((state) => state.message)
  const [displayedMessage, setDisplayedMessage] = useState(activeMessage)
  const [open, setOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [tooltipLayout, setTooltipLayout] = useState<TooltipPlacement | null>(null)
  const [stacked, setStacked] = useState(false)

  const overlayRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)

  const breakdown = useMemo(
    () => (displayedMessage ? computeUsageBreakdown(displayedMessage, locale) : null),
    [displayedMessage, locale]
  )

  useAndroidBackInterception(activeMessage !== null || displayedMessage !== null)

  useLayoutEffect(() => {
    if (activeMessage) {
      overlayRef.current?.style.removeProperty('--usage-drag-offset')
      overlayRef.current?.style.removeProperty('--usage-scrim-opacity')
      setDisplayedMessage(activeMessage)
      setTooltipOpen(false)
      setTooltipLayout(null)
      const frame = requestAnimationFrame(() => setOpen(true))
      return () => cancelAnimationFrame(frame)
    }
    setOpen(false)
    setTooltipOpen(false)
    const timer = setTimeout(() => setDisplayedMessage(null), TRANSITION_MS)
    return () => clearTimeout(timer)
  }, [activeMessage])

  const updateTooltipPosition = useCallback(() => {
    const content = contentRef.current
    const trigger = triggerRef.current
    const notice = noticeRef.current
    const tooltip = tooltipRef.current
    if (!content || !trigger || !notice || !tooltip) {
      return
    }
    const contentRect = content.getBoundingClientRect()
    const triggerRect = trigger.getBoundingClientRect()
    const noticeRect = notice.getBoundingClientRect()
    const style = getComputedStyle(content)
    const padLeft = parseFloat(style.paddingLeft) || 0
    const padRight = parseFloat(style.paddingRight) || 0
    const availableWidth = Math.max(180, contentRect.width - padLeft - padRight)
    const bubbleHeight = tooltip.offsetHeight || 60
    const bubbleWidth = Math.min(tooltip.offsetWidth || availableWidth, availableWidth)

    const noticeTopInContent = noticeRect.top - contentRect.top + content.scrollTop
    const noticeBottomInContent = noticeRect.bottom - contentRect.top + content.scrollTop
    const spaceBelow = contentRect.bottom - noticeRect.bottom
    const placement: 'below' | 'above' =
      spaceBelow >= bubbleHeight + ARROW_HEIGHT + 12 ||
      noticeRect.top - contentRect.top < bubbleHeight + ARROW_HEIGHT + 12
        ? 'below'
        : 'above'

    const left = padLeft
    const triggerCenter = triggerRect.left + triggerRect.width / 2 - contentRect.left
    const arrowLeft = Math.max(18, Math.min(bubbleWidth - 18, triggerCenter - left))
    const top =
      placement === 'below'
        ? noticeBottomInContent + 4 + ARROW_HEIGHT
        : noticeTopInContent - 4 - ARROW_HEIGHT - bubbleHeight

    setTooltipLayout({ top, left, arrowLeft, placement, maxWidth: availableWidth })
  }, [])

  useLayoutEffect(() => {
    if (!tooltipOpen) {
      setTooltipLayout(null)
      return
    }
    updateTooltipPosition()
    const frame = requestAnimationFrame(updateTooltipPosition)
    return () => cancelAnimationFrame(frame)
  }, [tooltipOpen, updateTooltipPosition])

  useEffect(() => {
    if (!activeMessage) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (tooltipOpen) {
          setTooltipOpen(false)
        } else {
          closeUsageSheet()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [activeMessage, tooltipOpen])

  useEffect(() => {
    if (!tooltipOpen) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (
        target &&
        (triggerRef.current?.contains(target) || tooltipRef.current?.contains(target))
      ) {
        return
      }
      setTooltipOpen(false)
    }
    const onResize = () => updateTooltipPosition()
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('resize', onResize)
    }
  }, [tooltipOpen, updateTooltipPosition])

  // 当卡片极窄且系统字号放大到 >= 1.3 倍时退化为单栏堆叠，避免字段换行拥挤
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card || !displayedMessage) {
      setStacked(false)
      return
    }
    const check = () => {
      const scale =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--android-chat-font-scale')
        ) || 1
      setStacked(scale >= 1.3 && card.clientWidth < 360)
    }
    check()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(check)
    observer.observe(card)
    return () => observer.disconnect()
  }, [displayedMessage])

  // 窄屏 Bottom Sheet 下拉手势关闭
  useEffect(() => {
    const overlay = overlayRef.current
    const sheet = sheetRef.current
    const content = contentRef.current
    if (!activeMessage || !overlay || !sheet || !content) {
      return
    }
    if (isDialog) {
      delete overlay.dataset.dragging
      overlay.style.removeProperty('--usage-drag-offset')
      overlay.style.removeProperty('--usage-scrim-opacity')
      return
    }

    let gesture: {
      id: number
      x: number
      y: number
      startY: number
      startTime: number
      inContent: boolean
      dragging: boolean
      offset: number
      height: number
    } | null = null

    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !(event.target instanceof Node)) {
        return
      }
      const touch = event.touches[0]
      gesture = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        startY: touch.clientY,
        startTime: Date.now(),
        inContent: content.contains(event.target),
        dragging: false,
        offset: 0,
        height: sheet.getBoundingClientRect().height || 1,
      }
    }

    const touchMove = (event: TouchEvent) => {
      if (!gesture) {
        return
      }
      const touch = Array.from(event.touches).find((item) => item.identifier === gesture?.id)
      if (!touch) {
        return
      }
      if (!gesture.dragging && gesture.inContent && content.scrollTop > 0) {
        gesture.x = touch.clientX
        gesture.y = touch.clientY
        return
      }
      const deltaY = touch.clientY - gesture.y
      if (!gesture.dragging && (deltaY <= 0 || deltaY <= Math.abs(touch.clientX - gesture.x))) {
        return
      }
      if (event.cancelable) {
        event.preventDefault()
      }
      if (!gesture.dragging && deltaY < 6) {
        return
      }
      if (!gesture.dragging) {
        setTooltipOpen(false)
      }
      gesture.dragging = true
      gesture.offset = Math.max(0, Math.min(deltaY - 6, gesture.height))
      overlay.dataset.dragging = 'true'
      overlay.style.setProperty('--usage-drag-offset', `${gesture.offset}px`)
      overlay.style.setProperty(
        '--usage-scrim-opacity',
        String(0.32 * (1 - gesture.offset / gesture.height))
      )
    }

    const touchEnd = (event: TouchEvent) => {
      if (
        !gesture ||
        !Array.from(event.changedTouches).some((item) => item.identifier === gesture?.id)
      ) {
        return
      }
      const { dragging, offset, height, startTime } = gesture
      gesture = null
      if (!dragging) {
        return
      }
      if (event.cancelable) {
        event.preventDefault()
      }
      delete overlay.dataset.dragging
      const elapsed = Math.max(1, Date.now() - startTime)
      const velocity = offset / elapsed
      if (event.type !== 'touchcancel' && (offset > height * 0.4 || velocity > 0.65)) {
        closeUsageSheet()
      } else {
        overlay.style.removeProperty('--usage-drag-offset')
        overlay.style.removeProperty('--usage-scrim-opacity')
      }
    }

    sheet.addEventListener('touchstart', touchStart, { passive: true })
    sheet.addEventListener('touchmove', touchMove, { passive: false })
    sheet.addEventListener('touchend', touchEnd, { passive: false })
    sheet.addEventListener('touchcancel', touchEnd, { passive: false })
    return () => {
      sheet.removeEventListener('touchstart', touchStart)
      sheet.removeEventListener('touchmove', touchMove)
      sheet.removeEventListener('touchend', touchEnd)
      sheet.removeEventListener('touchcancel', touchEnd)
    }
  }, [activeMessage, isDialog])

  if (!displayedMessage || !breakdown) {
    return null
  }

  const itemHeading = (item: UsageBreakdownItem) => {
    switch (item.kind) {
      case 'cache_hit':
        return { title: t('usageInput'), subtitle: t('usageCacheHit') }
      case 'cache_miss':
        return { title: t('usageInput'), subtitle: t('usageCacheMiss') }
      case 'output':
        return { title: t('usageOutput'), subtitle: null }
    }
  }

  const formatUnitPrice = (unitPrice: string) =>
    t('usagePerMillionTokens', { price: unitPrice })

  const dashOffset = RING_CIRCUMFERENCE * (1 - breakdown.contextProgress)

  return (
    <div
      ref={overlayRef}
      className={styles.overlay}
      data-open={open}
      data-layout={isDialog ? 'dialog' : 'sheet'}
      data-drawer-gesture-ignore=""
    >
      <div className={styles.scrim} onClick={closeUsageSheet} aria-hidden="true" />
      <section
        ref={sheetRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={t('messageQuotaUsed')}
      >
        {isDialog ? null : (
          <div className={styles.handleWrap} aria-hidden="true">
            <span className={styles.handle} />
          </div>
        )}
        <div
          ref={contentRef}
          className={styles.content}
          onScroll={() => {
            if (tooltipOpen) {
              setTooltipOpen(false)
            }
          }}
        >
          <div className={styles.summary}>
            <div className={styles.headingRow}>
              <div className={styles.titleGroup}>
                <span className={styles.titleIcon} aria-hidden="true">
                  <IconUsageOutline20 size={18} />
                </span>
                <span className={styles.title}>{t('messageQuotaUsed')}</span>
              </div>
              {breakdown.hasPricing && breakdown.totalAmount !== null ? (
                <div className={styles.headerCost}>
                  {breakdown.currency === 'USD' ? (
                    <>
                      <span className={styles.currency}>$</span>
                      <span className={styles.costValue}>{breakdown.totalAmount}</span>
                    </>
                  ) : (
                    <>
                      <span className={styles.costValue}>{breakdown.totalAmount}</span>
                      <span className={styles.currency}>{'\u00a0元'}</span>
                    </>
                  )}
                </div>
              ) : null}
            </div>
            {breakdown.hasPricing ? (
              <div className={styles.rateNote}>
                {t(breakdown.isOffPeak ? 'usageOffPeakRateNote' : 'usagePeakRateNote')}
              </div>
            ) : null}
          </div>

          {breakdown.hasPricing ? (
            <div ref={noticeRef} className={styles.notice}>
              <span className={styles.noticeIcon} aria-hidden="true">
                <IconInfoOutline16 size={14} />
              </span>
              <span className={styles.noticeText}>
                <button
                  ref={triggerRef}
                  type="button"
                  className={styles.noticeTrigger}
                  aria-expanded={tooltipOpen}
                  onClick={() => setTooltipOpen((prev) => !prev)}
                >
                  {t('usageOffPeakNoticeLink')}
                </button>{' '}
                {t('usageOffPeakNoticeRest')}
              </span>
            </div>
          ) : null}

          <div ref={cardRef} className={styles.card} data-stacked={stacked ? 'true' : undefined}>
            {breakdown.items.map((item, index) => {
              const heading = itemHeading(item)
              return (
                <Fragment key={item.kind}>
                  {index > 0 ? <div className={styles.divider} aria-hidden="true" /> : null}
                  <div className={styles.item}>
                    <div className={styles.itemHeading}>
                      <div className={styles.itemTitle}>{heading.title}</div>
                      {heading.subtitle ? (
                        <div className={styles.itemSubtitle}>{heading.subtitle}</div>
                      ) : null}
                    </div>
                    <div className={styles.itemFields}>
                      {item.unitPrice !== null ? (
                        <div className={styles.fieldRow}>
                          <span className={styles.fieldLabel}>{t('usageUnitPrice')}</span>
                          <span className={styles.fieldValue}>
                            <FormattedMonoText text={formatUnitPrice(item.unitPrice)} />
                          </span>
                        </div>
                      ) : null}
                      <div className={styles.fieldRow}>
                        <span className={styles.fieldLabel}>{t('usageQuantity')}</span>
                        <span className={styles.fieldValue}>
                          <FormattedMonoText text={t('usageTokens', { count: item.tokens })} />
                        </span>
                      </div>
                      {item.amount !== null ? (
                        <div className={styles.fieldRow}>
                          <span className={styles.fieldLabel}>{t('usageAmount')}</span>
                          <span className={styles.fieldValue}>
                            <FormattedMonoText text={item.amount} />
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </Fragment>
              )
            })}
          </div>

          <div className={styles.footer}>
            <svg
              className={styles.progressRing}
              width={RING_SIZE}
              height={RING_SIZE}
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              aria-hidden="true"
            >
              <circle
                className={styles.ringTrack}
                cx={RING_CENTER}
                cy={RING_CENTER}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={RING_STROKE}
              />
              {breakdown.contextPercent > 0 ? (
                <circle
                  className={styles.ringIndicator}
                  cx={RING_CENTER}
                  cy={RING_CENTER}
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth={RING_STROKE}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${RING_CENTER} ${RING_CENTER})`}
                />
              ) : null}
            </svg>
            <span className={styles.footerText}>
              {t('usageContextUsed', { percent: breakdown.contextPercent })}
            </span>
          </div>

          {tooltipOpen ? (
            <div
              ref={tooltipRef}
              role="tooltip"
              className={clsx(
                styles.tooltip,
                tooltipLayout?.placement === 'above' && styles.tooltipAbove
              )}
              style={
                tooltipLayout
                  ? {
                      top: tooltipLayout.top,
                      left: tooltipLayout.left,
                      width: tooltipLayout.maxWidth,
                      opacity: 1,
                    }
                  : { top: 0, left: 0, opacity: 0, pointerEvents: 'none' }
              }
            >
              <svg
                className={styles.tooltipArrow}
                width="15"
                height="8"
                viewBox="0 0 15 8"
                style={{ left: (tooltipLayout?.arrowLeft ?? 32) - 7.5 }}
                aria-hidden="true"
              >
                {tooltipLayout?.placement === 'above' ? (
                  <>
                    <path d="M0,0 L7.5,7.5 L15,0" className={styles.tooltipArrowFill} />
                    <path d="M0,0 L7.5,7.5 L15,0" className={styles.tooltipArrowStroke} />
                  </>
                ) : (
                  <>
                    <path d="M0,8 L7.5,0.5 L15,8" className={styles.tooltipArrowFill} />
                    <path d="M0,8 L7.5,0.5 L15,8" className={styles.tooltipArrowStroke} />
                  </>
                )}
              </svg>
              <div className={styles.tooltipBody}>{t('usageOffPeakTooltip')}</div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}

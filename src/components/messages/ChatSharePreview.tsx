import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { saveCapturedShareImage, shareCapturedShareImage } from '../../app/android.js'
import { useAndroidBackInterception } from '../../app/useAndroidBackInterception.js'
import { useIsAndroidWide } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { IconDownloadOutline16, IconShareOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { ChatShareDocument } from './ChatShareDocument.js'
import { closeSharePreview, type SharePreviewData } from './chatShareState.js'
import styles from './ChatSharePreview.module.css'

const TRANSITION_MS = 240
const MAX_BITMAP_PREVIEW_HEIGHT = 8192

export const ChatSharePreview = ({ preview }: { preview: SharePreviewData }) => {
  const t = useTranslate()
  const isDialog = useIsAndroidWide()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<'share' | 'save' | null>(null)
  const [docScale, setDocScale] = useState<{ width: number; height: number; scale: number }>()
  const overlayRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const docRef = useRef<HTMLDivElement>(null)
  const closingTimerRef = useRef<number | undefined>(undefined)
  const closingRef = useRef(false)

  const useDomFallback = preview.height > MAX_BITMAP_PREVIEW_HEIGHT

  useAndroidBackInterception(true)

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(
    () => () => {
      window.clearTimeout(closingTimerRef.current)
    },
    []
  )

  const dismiss = useCallback((keepFile = false) => {
    if (closingRef.current) {
      return
    }
    closingRef.current = true
    setOpen(false)
    closingTimerRef.current = window.setTimeout(() => {
      closeSharePreview(keepFile)
    }, TRANSITION_MS)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!busy) {
          dismiss(false)
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, dismiss])

  useLayoutEffect(() => {
    if (!useDomFallback) {
      return
    }
    const card = cardRef.current
    const doc = docRef.current
    if (!card || !doc) {
      return
    }
    const update = () => {
      const cardWidth = card.clientWidth
      const docHeight = doc.scrollHeight
      if (cardWidth > 0 && docHeight > 0 && preview.captureWidth > 0) {
        const scale = cardWidth / preview.captureWidth
        setDocScale({ width: cardWidth, height: Math.ceil(docHeight * scale), scale })
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(card)
    observer.observe(doc)
    return () => observer.disconnect()
  }, [preview.captureWidth, useDomFallback])

  useEffect(() => {
    const overlay = overlayRef.current
    const sheet = sheetRef.current
    const card = cardRef.current
    if (!overlay || !sheet || !card) {
      return
    }
    if (isDialog) {
      delete overlay.dataset.dragging
      overlay.style.removeProperty('--share-drag-offset')
      overlay.style.removeProperty('--share-scrim-opacity')
      return
    }

    let gesture: {
      id: number
      x: number
      y: number
      inCard: boolean
      dragging: boolean
      offset: number
      height: number
    } | null = null

    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !(event.target instanceof Node) || closingRef.current) {
        return
      }
      const touch = event.touches[0]
      gesture = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        inCard: card.contains(event.target),
        dragging: false,
        offset: 0,
        height: sheet.getBoundingClientRect().height,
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
      if (!gesture.dragging && gesture.inCard && card.scrollTop > 0) {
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
      gesture.dragging = true
      gesture.offset = Math.max(0, Math.min(deltaY - 6, gesture.height))
      overlay.dataset.dragging = 'true'
      overlay.style.setProperty('--share-drag-offset', `${gesture.offset}px`)
      overlay.style.setProperty(
        '--share-scrim-opacity',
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
      const { dragging, offset, height } = gesture
      gesture = null
      if (!dragging) {
        return
      }
      if (event.cancelable) {
        event.preventDefault()
      }
      delete overlay.dataset.dragging
      if (event.type !== 'touchcancel' && offset > height * 0.45 && !busy) {
        dismiss(false)
      } else {
        overlay.style.removeProperty('--share-drag-offset')
        overlay.style.removeProperty('--share-scrim-opacity')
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
  }, [busy, dismiss, isDialog])

  const handleShare = async () => {
    if (busy || closingRef.current) {
      return
    }
    setBusy('share')
    try {
      await shareCapturedShareImage(preview.token, t('share'))
      dismiss(true)
    } catch {
      showToast({ key: 'shareImageSheetFailed' })
    } finally {
      setBusy(null)
    }
  }

  const handleSave = async () => {
    if (busy || closingRef.current) {
      return
    }
    setBusy('save')
    try {
      await saveCapturedShareImage(preview.token, `deepseek_share_${Date.now()}.png`)
      showToast({ key: 'shareImageSaved' }, 1990)
      dismiss(false)
    } catch {
      showToast({ key: 'androidImageSaveFailed' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      ref={overlayRef}
      className={styles.overlay}
      data-open={open}
      data-layout={isDialog ? 'dialog' : 'sheet'}
      data-drawer-gesture-ignore=""
    >
      <div
        className={styles.scrim}
        onClick={() => {
          if (!busy) {
            dismiss(false)
          }
        }}
        aria-hidden="true"
      />
      <section
        ref={sheetRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={t('sharePreviewLabel')}
      >
        <div className={styles.handleBar} aria-hidden="true">
          <span className={styles.handle} />
        </div>
        <div className={styles.cardStage}>
          <div ref={cardRef} className={styles.card} tabIndex={0}>
            {useDomFallback ? (
              <div
                className={styles.scaledWrap}
                style={
                  docScale
                    ? { width: docScale.width, height: docScale.height }
                    : undefined
                }
              >
                <div
                  className={styles.scaledInner}
                  style={{
                    width: preview.captureWidth,
                    transform: docScale ? `scale(${docScale.scale})` : undefined,
                  }}
                >
                  <ChatShareDocument
                    ref={docRef}
                    turns={preview.turns}
                    thinkingOpen={preview.thinkingOpen}
                    imageUrls={preview.imageUrls}
                  />
                </div>
              </div>
            ) : (
              <img
                className={styles.previewImage}
                src={`/share-preview/${preview.token}.png`}
                alt={t('sharePreviewLabel')}
                draggable={false}
              />
            )}
          </div>
        </div>
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.shareButton}
            disabled={busy !== null}
            onClick={() => void handleShare()}
          >
            <IconShareOutline16 />
            <span>{t('share')}</span>
          </button>
          <button
            type="button"
            className={styles.saveButton}
            disabled={busy !== null}
            onClick={() => void handleSave()}
          >
            <IconDownloadOutline16 />
            <span>{t('shareSaveImage')}</span>
          </button>
        </div>
      </section>
    </div>
  )
}

import clsx from 'clsx'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { android, captureAndroidShareImage } from '../../app/android.js'
import { useAndroidBackInterception } from '../../app/useAndroidBackInterception.js'
import { useIsAndroidWide, useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import {
  buildShareCaptureHtml,
  buildShareTurns,
  preloadShareResources,
  waitForShareStageReady,
  type ShareTurn,
} from '../../services/chat/shareImage.js'
import type { Session } from '../../services/chat/types.js'
import { showToast } from '../base/toastState.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { ChatShareBar } from '../messages/ChatShareBar.js'
import { ChatShareDocument } from '../messages/ChatShareDocument.js'
import { ChatSharePreview } from '../messages/ChatSharePreview.js'
import {
  exitShareMode,
  openSharePreview,
  setShareGenerating,
  setShareGroups,
  useChatShare,
} from '../messages/chatShareState.js'
import { MessageList } from '../messages/MessageList.js'
import { closeUsageSheet } from '../messages/usageSheetState.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './SessionView.module.css'

type ShareStageState = {
  turns: readonly ShareTurn[]
  thinkingOpen: Record<string, boolean>
  imageUrls: Record<string, string>
  captureWidth: number
}

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = memo(function SessionView({
  session,
  streaming,
  siderCollapsed,
}: {
  session: Session
  streaming: boolean
  siderCollapsed: boolean
}) {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const androidWide = useIsAndroidWide()
  const [attachmentPanelOpen, setAttachmentPanelOpen] = useState(false)
  const [stageData, setStageData] = useState<ShareStageState | null>(null)
  const thinkingOpenRef = useRef<Map<string, boolean>>(new Map())
  const captureControllerRef = useRef<AbortController | null>(null)
  const stageDocRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)

  const sharePhase = useChatShare((state) => state.phase)
  const shareSessionId = useChatShare((state) => state.sessionId)
  const selectedGroupIds = useChatShare((state) => state.selectedGroupIds)
  const sharePreview = useChatShare((state) => state.preview)

  const shareForSession = Boolean(android && shareSessionId === session.id)
  const shareSelecting =
    shareForSession && (sharePhase === 'selecting' || sharePhase === 'generating')
  const shareGenerating = shareForSession && sharePhase === 'generating'
  const sharePreviewOpen = shareForSession && sharePhase === 'preview' && sharePreview !== null

  const messages = useMemo(() => getVisibleMessages(session), [session])
  const shareTurns = useMemo(() => (shareSelecting ? buildShareTurns(messages) : []), [messages, shareSelecting])
  const allSelected =
    shareTurns.length > 0 && shareTurns.every((turn) => selectedGroupIds.has(turn.groupId))
  const selectedCount = shareTurns.filter((turn) => selectedGroupIds.has(turn.groupId)).length

  useAndroidBackInterception(shareSelecting)

  const cancelAndExitShare = useCallback(() => {
    captureControllerRef.current?.abort()
    captureControllerRef.current = null
    setStageData(null)
    exitShareMode()
  }, [])

  useEffect(() => {
    thinkingOpenRef.current.clear()
    cancelAndExitShare()
  }, [cancelAndExitShare, session.id])

  useEffect(() => {
    if (streaming && shareForSession) {
      cancelAndExitShare()
    }
  }, [cancelAndExitShare, shareForSession, streaming])

  useEffect(() => {
    if (shareSelecting) {
      closeUsageSheet()
    }
  }, [shareSelecting])

  useEffect(() => {
    if (!shareSelecting) {
      return
    }
    const onExit = () => cancelAndExitShare()
    window.addEventListener('android-exit-chat-share', onExit)
    return () => window.removeEventListener('android-exit-chat-share', onExit)
  }, [cancelAndExitShare, shareSelecting])

  const handleCreateImage = useCallback(async () => {
    if (shareGenerating) {
      return
    }
    const turns = shareTurns.filter((turn) => selectedGroupIds.has(turn.groupId))
    if (!turns.length) {
      return
    }
    const controller = new AbortController()
    captureControllerRef.current = controller
    setShareGenerating(true)
    try {
      const imageUrls = await preloadShareResources(turns, controller.signal)
      const thinkingOpen = Object.fromEntries(thinkingOpenRef.current.entries())
      const viewportWidth = Math.max(
        320,
        Math.round(viewRef.current?.clientWidth || window.innerWidth || 393)
      )
      const captureWidth = androidWide ? 393 : viewportWidth
      setStageData({ turns, thinkingOpen, imageUrls, captureWidth })
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      controller.signal.throwIfAborted()
      const stageEl = stageDocRef.current
      if (!stageEl) {
        throw new Error('Share stage unavailable')
      }
      await waitForShareStageReady(stageEl, controller.signal)
      const dark = document.body.hasAttribute('data-ds-dark-theme')
      const bgColor = dark
        ? getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim() || '#151517'
        : '#ffffff'
      const html = buildShareCaptureHtml(stageEl, captureWidth, bgColor)
      const result = await captureAndroidShareImage(
        html,
        bgColor,
        androidWide ? captureWidth : 0,
        controller.signal
      )
      if (!controller.signal.aborted) {
        openSharePreview({
          ...result,
          turns,
          thinkingOpen,
          imageUrls,
          captureWidth,
        })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setShareGenerating(false)
        const message = error instanceof Error ? error.message : ''
        showToast({ key: message === 'too_tall' ? 'shareImageTooLong' : 'shareImageFailed' })
      }
    } finally {
      if (captureControllerRef.current === controller) {
        captureControllerRef.current = null
      }
      setStageData(null)
    }
  }, [androidWide, selectedGroupIds, shareGenerating, shareTurns])

  const title = session.title || t('untitledChat')
  return (
    <div
      ref={viewRef}
      className={styles.view}
      data-drawer-gesture-ignore={shareSelecting ? '' : undefined}
    >
      {isMobile ? (
        <MobileHeader
          title={title}
          shareSelection={
            shareSelecting
              ? {
                  allSelected,
                  disabled: shareGenerating || !shareTurns.length,
                  onToggleAll: () =>
                    setShareGroups(allSelected ? [] : shareTurns.map((turn) => turn.groupId)),
                }
              : undefined
          }
        />
      ) : (
        <div className={styles.header}>
          <div className={clsx(styles.title, siderCollapsed && styles.withCollapsedSider)}>
            {title}
          </div>
        </div>
      )}
      <MessageList
        session={session}
        streaming={streaming}
        thinkingOpenRef={thinkingOpenRef}
        footer={
          shareSelecting ? (
            <ChatShareBar
              count={selectedCount}
              generating={shareGenerating}
              onCreateImage={() => void handleCreateImage()}
              onClose={cancelAndExitShare}
            />
          ) : (
            <div
              className={styles.inputContainer}
              data-side-shift={android ? 'center' : undefined}
              data-attachment-open={attachmentPanelOpen ? 'true' : undefined}
            >
              <ChatInput sessionId={session.id} onAttachmentPanelChange={setAttachmentPanelOpen} />
              <div className={styles.caveatSlot}>
                <div className={styles.caveat}>
                  {t(android ? 'androidContentCaveat' : 'contentCaveat')}
                </div>
              </div>
            </div>
          )
        }
      />
      {stageData ? (
        <div
          className={styles.shareStage}
          style={{ width: stageData.captureWidth }}
          aria-hidden="true"
        >
          <ChatShareDocument
            ref={stageDocRef}
            turns={stageData.turns}
            thinkingOpen={stageData.thinkingOpen}
            imageUrls={stageData.imageUrls}
          />
        </div>
      ) : null}
      {sharePreviewOpen ? <ChatSharePreview preview={sharePreview} /> : null}
    </div>
  )
})

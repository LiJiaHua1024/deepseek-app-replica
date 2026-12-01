import clsx from 'clsx'
import { forwardRef } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { describeReply } from '../../services/chat/describe.js'
import type { ShareTurn } from '../../services/chat/shareImage.js'
import { buildReplyView } from '../../services/chat/view.js'
import { useSettings } from '../../services/settings.js'
import { DeepSeekBrandLogo } from '../base/icons.js'
import { FileCard } from '../files/FileCard.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { ReplyArea } from './ReplyArea.js'
import styles from './ChatShareDocument.module.css'

export const ChatShareDocument = forwardRef<
  HTMLDivElement,
  {
    turns: readonly ShareTurn[]
    thinkingOpen: Record<string, boolean>
    imageUrls: Record<string, string>
  }
>(function ChatShareDocument({ turns, thinkingOpen, imageUrls }, ref) {
  const t = useTranslate()
  const foldThinking = useSettings((state) => state.foldThinking)

  return (
    <div ref={ref} className={styles.document} data-share-document="">
      <div className={styles.header}>
        <DeepSeekBrandLogo className={styles.brandLogo} />
      </div>
      <div className={styles.body}>
        {turns.map((turn) => {
          const user = turn.user
          const assistant = turn.assistant
          const hasDocs = Boolean(user?.files.some((file) => !file.isImage))
          const view = assistant ? buildReplyView(assistant, false) : null
          const notice = assistant ? describeReply(assistant) : null
          const refused = assistant?.stopReason === 'refusal'
          const answer = refused ? null : view?.answer ?? null
          const hasResponse = Boolean(
            answer?.text || (notice?.presentation === 'response' && notice.text)
          )
          const isThinkingOpen = assistant
            ? (thinkingOpen[assistant.id] ?? (!foldThinking || !hasResponse))
            : false

          return (
            <div key={turn.groupId} className={styles.turn}>
              {user ? (
                <div className={styles.userBlock}>
                  {user.files.length > 0 ? (
                    <div
                      className={clsx(styles.files, hasDocs && styles.filesWithDocuments)}
                    >
                      {user.files.map((file) => {
                        const dataUrl = file.isImage ? imageUrls[file.id] : undefined
                        if (file.isImage && dataUrl) {
                          return (
                            <div key={file.id} className={styles.imageThumb}>
                              <img src={dataUrl} alt={file.name} />
                            </div>
                          )
                        }
                        return (
                          <FileCard
                            key={file.id}
                            name={file.name}
                            size={file.size}
                            status="done"
                          />
                        )
                      })}
                    </div>
                  ) : null}
                  {user.content ? (
                    <div className={styles.userBubble}>
                      <span className={styles.userBubbleText}>{user.content}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {assistant && view ? (
                <div className={styles.assistantBlock}>
                  {refused ? null : (
                    <ReplyArea
                      message={assistant}
                      view={view}
                      streaming={false}
                      hasResponse={hasResponse}
                      staticOpen={isThinkingOpen}
                    />
                  )}
                  {answer ? (
                    <Markdown
                      className="ds-assistant-message-main-content"
                      content={answer.markdown}
                      loading={false}
                      cacheKey={`share-${assistant.id}`}
                      disableLink={false}
                      sources={view.sources}
                    />
                  ) : null}
                  {notice?.presentation === 'response' ? (
                    <Markdown
                      className="ds-assistant-message-main-content"
                      content={notice.text}
                      loading={false}
                      cacheKey={`share-${assistant.id}-template`}
                      disableLink={false}
                    />
                  ) : null}
                  {!refused && view.searchResults.length > 0 ? (
                    <div className={styles.summary}>
                      <SiteThumbnails sources={view.searchResults} />
                      <span>
                        {t(
                          view.searchResults.length === 1
                            ? 'messageSearchSummary'
                            : 'messageSearchSummaries',
                          { count: view.searchResults.length }
                        )}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
      <div className={styles.divider} />
      <div className={styles.footer}>{t('androidContentCaveat')}</div>
    </div>
  )
})

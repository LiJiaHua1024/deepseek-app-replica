import { IconMenuOutline20, IconNewChatOutline20 } from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { android } from '../../app/android.js'
import { useIsAndroidWide } from '../../app/viewport.js'
import { newChat, useChatStore } from '../../services/chat/store.js'
import { setAutoRead, useSettings } from '../../services/settings.js'
import { stopReadAloud, useReadAloud } from '../../services/speech/readAloud.js'
import { AndroidSound } from '../base/AndroidIcons.js'
import { IconButton } from '../base/IconButton.js'
import { showToast, useToast } from '../base/toastState.js'
import {
  openMobileSider,
  toggleMobileSider,
  useMobileSider,
} from '../sider/mobileSiderState.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：左侧菜单打开或切换侧边栏；会话页再显示标题与开启新对话；多选分享时显示全选栏 */
export const MobileHeader = ({
  title,
  shareSelection,
}: {
  title?: string
  shareSelection?: {
    allSelected: boolean
    disabled: boolean
    onToggleAll: () => void
  }
}) => {
  const t = useTranslate()
  const androidWide = useIsAndroidWide()
  const drawerOpen = useMobileSider((state) => state.open)
  const autoRead = useSettings((state) => state.autoRead)
  const readStatus = useReadAloud((state) => state.status)
  const reading = readStatus !== 'idle'
  const activeId = useChatStore((state) => state.activeId)
  if (shareSelection) {
    return (
      <div className={styles.header}>
        <button
          type="button"
          className={styles.selectAll}
          role="checkbox"
          aria-checked={shareSelection.allSelected}
          disabled={shareSelection.disabled}
          onClick={shareSelection.onToggleAll}
        >
          <span className={styles.selectAllCircle} aria-hidden="true" />
          <span>{t('selectAll')}</span>
        </button>
      </div>
    )
  }
  return (
    <div className={styles.header}>
      <IconButton
        size="xl"
        tone="primary"
        className={styles.menu}
        data-side-shift={android ? 'edge' : undefined}
        icon={<IconMenuOutline20 />}
        aria-label={t(androidWide && drawerOpen ? 'collapseSiderbarButton' : 'expandSiderbarButton')}
        aria-expanded={androidWide ? drawerOpen : undefined}
        onClick={androidWide ? toggleMobileSider : openMobileSider}
      />
      {title === undefined && !android ? null : (
        <>
          {title === undefined ? null : (
            <div className={styles.title} data-side-shift={android ? 'edge' : undefined}>
              <span className={styles.titleText}>{title}</span>
            </div>
          )}
          {android ? (
            <IconButton
              size="xl"
              tone="primary"
              className={styles.sound}
              data-read-state={reading ? readStatus : undefined}
              icon={<AndroidSound muted={!autoRead && !reading} />}
              aria-label={t('androidAutoRead')}
              aria-pressed={autoRead}
              onClick={() => {
                setAutoRead(!autoRead)
                if (autoRead) {
                  stopReadAloud()
                }
                showToast({ key: autoRead ? 'androidAutoReadDisabled' : 'androidAutoReadEnabled' })
              }}
            />
          ) : null}
          <IconButton
            size="xl"
            tone="primary"
            className={styles.newChat}
            icon={<IconNewChatOutline20 />}
            aria-label={t('newChat')}
            onClick={() => {
              if (android && activeId === null) {
                const current = useToast.getState().message
                if (typeof current !== 'string' && current?.key === 'androidAlreadyInNewChat') {
                  return
                }
                showToast({ key: 'androidAlreadyInNewChat' }, 2130)
                return
              }
              newChat()
            }}
          />
        </>
      )}
    </div>
  )
}

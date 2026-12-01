import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16, IconCreateImage24 } from '../base/icons.js'
import styles from './ChatShareBar.module.css'

export const ChatShareBar = ({
  count,
  generating,
  onCreateImage,
  onClose,
}: {
  count: number
  generating: boolean
  onCreateImage: () => void
  onClose: () => void
}) => {
  const t = useTranslate()
  const countLabel =
    count === 1 ? t('shareSelectedTurnsOne') : t('shareSelectedTurnsMany', { count })
  return (
    <div className={styles.bar} data-drawer-gesture-ignore="">
      <div className={styles.topRow}>
        <span className={styles.count} aria-live="polite">
          {countLabel}
        </span>
        <button
          type="button"
          className={styles.close}
          aria-label={t('close')}
          onClick={onClose}
        >
          <IconCloseOutline16 />
        </button>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.createButton}
          disabled={count === 0 || generating}
          onClick={onCreateImage}
        >
          <span className={styles.circle} aria-hidden="true">
            {generating ? <span className={styles.spinner} /> : <IconCreateImage24 />}
          </span>
          <span className={styles.label}>{t('shareCreateImage')}</span>
        </button>
      </div>
    </div>
  )
}

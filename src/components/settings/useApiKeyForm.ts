import { useState } from 'react'
import { ApiError, verifyApiKey } from '../../services/api/client.js'
import { classifyApiError, type ApiErrorCondition } from '../../services/api/errors.js'
import { setApiKey } from '../../services/settings.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'

const verificationErrors: Partial<Record<ApiErrorCondition, TranslationKey>> = {
  unauthorized: 'apiKeyInvalid',
  network: 'commonNetworkErrorToast',
  insufficientBalance: 'replyInsufficientBalance',
  rateLimited: 'rateLimited',
  serverBusy: 'completionServerErrorToast',
}

/** 输入 API Key 后先用 GET /models 校验，通过才保存 */
export const useApiKeyForm = (onSaved?: () => void) => {
  const t = useTranslate()
  const [value, setValue] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [failure, setFailure] = useState<TranslationMessage | null>(null)
  const error = failure ? t(failure.key, failure.params) : null

  const submit = async () => {
    const apiKey = value.trim()
    if (!apiKey || verifying) {
      return
    }
    setVerifying(true)
    setFailure(null)
    try {
      await verifyApiKey(apiKey)
      if (!setApiKey(apiKey)) {
        setFailure({ key: 'apiKeyStorageFailed' })
        return
      }
      setValue('')
      onSaved?.()
    } catch (cause) {
      const key = verificationErrors[classifyApiError(cause)]
      setFailure(
        key
          ? { key }
          : {
              key: 'apiKeyVerificationFailed',
              params: {
                message: (cause instanceof ApiError && cause.localMessage) || {
                  key: 'unknownError',
                },
              },
            }
      )
    } finally {
      setVerifying(false)
    }
  }

  return { value, setValue, verifying, error, submit }
}

import { readBlobChunks } from '../utils/blob.js'

export type AndroidBridge = {
  statusInset: () => number
  buttonNavigationInset: () => number
  systemFontScale: () => number
  openAppPermissions: () => void
  updateStatus: () => string
  checkForUpdate: () => void
  installUpdate: () => void
  getMusicVolume?: () => number
  openSourcePage: (
    url: string,
    dark: boolean,
    closeLabel: string,
    browserLabel: string,
    loadingLabel: string,
    errorLabel: string,
    retryLabel: string
  ) => void
  readApiKey: () => string | null
  writeApiKey: (value: string | null) => boolean
  readChatConfig: () => string | null
  writeChatConfig: (value: string | null) => boolean
  beginChatRequest: (endpoint: string, format: string, body: string) => string | null
  cancelChatRequest: (id: string) => void
  readAccountProfile: () => string | null
  writeAccountProfile: (value: string | null) => boolean
  setDarkBars: (dark: boolean) => void
  setHandlesBack: (handlesBack: boolean) => void
  setBackPreviewEnabled: (enabled: boolean) => void
  setImageViewerFullscreen: (fullscreen: boolean) => void
  requestRecentPhotos: () => void
  prefetchRecentPhotos: () => void
  requestHistoryExport: (name: string) => void
  writeHistoryExport: (bytes: string) => boolean
  finishHistoryExport: () => boolean
  chatStorage?: (method: string, payload: string) => string
  chatStorageAsync?: (id: string, method: string, payload: string) => void
  chatStorageAppendAsync?: (id: string, object: string, data: string) => void
  chatStorageAppendTextAsync?: (id: string, object: string, data: string) => void
  chatStorageWriteSessionAsync?: (id: string, metaJson: string, sessionJson: string) => void
  shadowList?: (dir: 'sessions' | 'files') => string | null
  shadowReadChunk?: (path: string, offset: number) => string | null
  shadowClearAll?: () => boolean
  requestImageSavePermission?: () => void
  beginImageSave: (name: string, mime: string) => boolean
  writeImageSave: (bytes: string) => boolean
  finishImageSave: (keep: boolean) => boolean
  beginShareCapture: (requestId: string, html: string, bgColor: string, widthCssPx: number) => void
  cancelShareCapture: (requestId: string) => void
  saveCapturedShareImage: (token: string, fileName: string) => void
  shareCapturedShareImage: (token: string, title: string) => void
  discardCapturedShareImage: (token: string) => void
  requestRecording: () => void
  finishRecording: (keep: boolean) => boolean
  recordingLevel: () => number
  setSelectionExclusion?: (
    startLeft: number,
    startTop: number,
    startRight: number,
    startBottom: number,
    endLeft: number,
    endTop: number,
    endRight: number,
    endBottom: number,
    active: boolean
  ) => void
}

export const android = (window as Window & { DeepSeekAndroid?: AndroidBridge }).DeepSeekAndroid

const writeAndroidBlob = async (blob: Blob, append: (base64: string) => boolean) => {
  const chunkSize = 32768
  for await (const chunk of readBlobChunks(blob)) {
    for (let offset = 0; offset < chunk.length; offset += chunkSize) {
      const base64 = btoa(String.fromCharCode(...chunk.subarray(offset, offset + chunkSize)))
      if (!append(base64)) {
        throw new Error('Unable to write the file')
      }
    }
  }
}

export const saveAndroidHistory = async (name: string, blob: Blob): Promise<boolean> => {
  const device = android
  if (!device) {
    return false
  }
  const status = await new Promise<string>((resolve) => {
    window.addEventListener(
      'android-export',
      (event) => resolve((event as CustomEvent<string>).detail),
      { once: true }
    )
    device.requestHistoryExport(name)
  })
  if (status === 'cancelled') {
    return false
  }
  if (status !== 'ready') {
    throw new Error('Unable to open the export document')
  }
  let closed = false
  try {
    await writeAndroidBlob(blob, (base64) => device.writeHistoryExport(base64))
    closed = device.finishHistoryExport()
    if (!closed) {
      throw new Error('Unable to close the export document')
    }
    return true
  } finally {
    if (!closed) {
      device.finishHistoryExport()
    }
  }
}

const ensureAndroidImageSavePermission = async (device: AndroidBridge) => {
  if (!device.requestImageSavePermission) {
    return
  }
  const status = await new Promise<string>((resolve) => {
    window.addEventListener(
      'android-image-save-permission',
      (event) => resolve((event as CustomEvent<string>).detail),
      { once: true }
    )
    device.requestImageSavePermission?.()
  })
  if (status !== 'granted') {
    throw new Error('Permission denied')
  }
}

export const saveAndroidImage = async (name: string, blob: Blob) => {
  const device = android
  if (!device) {
    throw new Error('Unable to create the image')
  }
  await ensureAndroidImageSavePermission(device)
  if (!device.beginImageSave(name, blob.type)) {
    throw new Error('Unable to create the image')
  }
  try {
    await writeAndroidBlob(blob, (base64) => device.writeImageSave(base64))
  } catch (error) {
    device.finishImageSave(false)
    throw error
  }
  if (!device.finishImageSave(true)) {
    throw new Error('Unable to save the image')
  }
}

type ShareCaptureDetail = {
  id: string
  ok: boolean
  token: string | null
  width: number
  height: number
  error: string | null
}

let shareCaptureSeq = 0

export const captureAndroidShareImage = (
  html: string,
  bgColor: string,
  widthCssPx: number,
  signal: AbortSignal
): Promise<{ token: string; width: number; height: number }> => {
  const device = android
  if (!device) {
    return Promise.reject(new Error('Android bridge unavailable'))
  }
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }
  const requestId = `capture-${++shareCaptureSeq}`
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('android-share-capture', onCapture)
      signal.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      cleanup()
      device.cancelShareCapture(requestId)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const onCapture = (event: Event) => {
      const detail = (event as CustomEvent<ShareCaptureDetail>).detail
      if (!detail || detail.id !== requestId) {
        return
      }
      cleanup()
      if (detail.ok && detail.token) {
        resolve({ token: detail.token, width: detail.width, height: detail.height })
      } else {
        reject(new Error(detail.error ?? 'failed'))
      }
    }
    window.addEventListener('android-share-capture', onCapture)
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      device.beginShareCapture(requestId, html, bgColor, widthCssPx)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

export const saveCapturedShareImage = async (token: string, fileName: string) => {
  const device = android
  if (!device) {
    throw new Error('Android bridge unavailable')
  }
  await ensureAndroidImageSavePermission(device)
  await new Promise<void>((resolve, reject) => {
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ token: string | null; ok: boolean }>).detail
      if (!detail || detail.token !== token) {
        return
      }
      window.removeEventListener('android-share-image-saved', onSaved)
      if (detail.ok) {
        resolve()
      } else {
        reject(new Error('Unable to save the image'))
      }
    }
    window.addEventListener('android-share-image-saved', onSaved)
    try {
      device.saveCapturedShareImage(token, fileName)
    } catch (error) {
      window.removeEventListener('android-share-image-saved', onSaved)
      reject(error)
    }
  })
}

export const shareCapturedShareImage = async (token: string, title: string) => {
  const device = android
  if (!device) {
    throw new Error('Android bridge unavailable')
  }
  await new Promise<void>((resolve, reject) => {
    const onShared = (event: Event) => {
      const detail = (event as CustomEvent<{ token: string | null; ok: boolean }>).detail
      if (!detail || detail.token !== token) {
        return
      }
      window.removeEventListener('android-image-share', onShared)
      if (detail.ok) {
        resolve()
      } else {
        reject(new Error('Unable to open the Android share sheet'))
      }
    }
    window.addEventListener('android-image-share', onShared)
    try {
      device.shareCapturedShareImage(token, title)
    } catch (error) {
      window.removeEventListener('android-image-share', onShared)
      reject(error)
    }
  })
}

export const discardCapturedShareImage = (token: string) => {
  android?.discardCapturedShareImage(token)
}

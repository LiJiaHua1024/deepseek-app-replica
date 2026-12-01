import { create } from 'zustand'
import { discardCapturedShareImage } from '../../app/android.js'
import type { ShareTurn } from '../../services/chat/shareImage.js'

export type SharePreviewData = {
  token: string
  width: number
  height: number
  turns: readonly ShareTurn[]
  thinkingOpen: Record<string, boolean>
  imageUrls: Record<string, string>
  captureWidth: number
}

export type ChatSharePhase = 'idle' | 'selecting' | 'generating' | 'preview'

type ChatShareState = {
  phase: ChatSharePhase
  sessionId: string | null
  selectedGroupIds: Set<string>
  preview: SharePreviewData | null
}

const idleState: ChatShareState = {
  phase: 'idle',
  sessionId: null,
  selectedGroupIds: new Set(),
  preview: null,
}

export const useChatShare = create<ChatShareState>(() => idleState)

export const enterShareSelection = (sessionId: string, initialGroupId: string | null) => {
  const currentPreview = useChatShare.getState().preview
  if (currentPreview) {
    discardCapturedShareImage(currentPreview.token)
  }
  useChatShare.setState({
    phase: 'selecting',
    sessionId,
    selectedGroupIds: initialGroupId ? new Set([initialGroupId]) : new Set(),
    preview: null,
  })
}

export const toggleShareGroup = (groupId: string) =>
  useChatShare.setState((state) => {
    if (state.phase !== 'selecting') {
      return state
    }
    const next = new Set(state.selectedGroupIds)
    if (next.has(groupId)) {
      next.delete(groupId)
    } else {
      next.add(groupId)
    }
    return { selectedGroupIds: next }
  })

export const setShareGroups = (groupIds: readonly string[]) =>
  useChatShare.setState((state) =>
    state.phase === 'selecting' ? { selectedGroupIds: new Set(groupIds) } : state
  )

export const setShareGenerating = (generating: boolean) =>
  useChatShare.setState((state) => {
    if (generating && state.phase === 'selecting') {
      return { phase: 'generating' }
    }
    if (!generating && state.phase === 'generating') {
      return { phase: 'selecting' }
    }
    return state
  })

export const openSharePreview = (preview: SharePreviewData) =>
  useChatShare.setState((state) => {
    if (state.preview && state.preview.token !== preview.token) {
      discardCapturedShareImage(state.preview.token)
    }
    return {
      phase: 'preview',
      selectedGroupIds: new Set(),
      preview,
    }
  })

export const closeSharePreview = (keepFile = false) => {
  const current = useChatShare.getState()
  if (current.preview && !keepFile) {
    discardCapturedShareImage(current.preview.token)
  }
  useChatShare.setState(idleState)
}

export const exitShareMode = () => {
  const current = useChatShare.getState()
  if (current.preview) {
    discardCapturedShareImage(current.preview.token)
  }
  useChatShare.setState(idleState)
}

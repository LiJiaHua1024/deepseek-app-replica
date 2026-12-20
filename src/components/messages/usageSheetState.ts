import { create } from 'zustand'
import type { AssistantMessage } from '../../services/chat/types.js'

type UsageSheetState = {
  message: AssistantMessage | null
}

export const useUsageSheet = create<UsageSheetState>(() => ({
  message: null,
}))

export const openUsageSheet = (message: AssistantMessage) => {
  useUsageSheet.setState({ message })
}

export const closeUsageSheet = () => {
  if (useUsageSheet.getState().message !== null) {
    useUsageSheet.setState({ message: null })
  }
}

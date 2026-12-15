import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import type { ChatMarginsLayerProps } from './ChatMarginsLayer'

const ChatMarginsLayer = lazyWithRetry(() => import('./ChatMarginsLayer'))

export function ChatMarginsMount(props: ChatMarginsLayerProps): React.JSX.Element | null {
  if (!props.pane.isVisible) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <ChatMarginsLayer {...props} />
    </Suspense>
  )
}

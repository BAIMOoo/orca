import { CopyFeedbackIcon } from '@/components/fork-motion/CopyFeedbackIcon'
import { useClipboardTextCopyFeedback } from '@/hooks/clipboard/use-clipboard-text-copy-feedback'
import type { ChatMarginsCopy } from './chat-margins-i18n'

export function SessionMemoCopyButton({ text, copy }: { text: string; copy: ChatMarginsCopy }) {
  const { copyText, status, canCopy } = useClipboardTextCopyFeedback(text)
  const labels =
    copy.locale === 'zh'
      ? { idle: '复制备忘', copied: '已复制', failed: '复制失败' }
      : { idle: 'Copy memo', copied: 'Copied', failed: 'Could not copy' }
  const label = labels[status]
  if (!canCopy) {
    return null
  }
  return (
    <button
      type="button"
      className="orca-cm-op-btn orca-cm-memo-copy"
      aria-label={label}
      title={label}
      onClick={() => void copyText()}
    >
      <CopyFeedbackIcon copied={status === 'copied'} className="size-3.5" />
    </button>
  )
}

import { useState } from 'react'
import { useForkPresence } from '@/components/fork-motion/use-fork-presence'

export function useCanvasPresence<T>(value: T | null) {
  const presence = useForkPresence(value !== null)
  const [last, setLast] = useState(value)
  if ((value !== null || !presence.present) && value !== last) {
    setLast(value)
  }
  return { ...presence, value: presence.present ? (value ?? last) : null }
}

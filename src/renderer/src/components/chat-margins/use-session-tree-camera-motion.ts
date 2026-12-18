import { useLayoutEffect, useRef, useState } from 'react'
import { useForkRafTween } from '@/components/fork-motion/use-fork-raf-tween'
import type { SessionTreeCamera } from './chat-margins-tree-layout'

function sameCamera(a: SessionTreeCamera, b: SessionTreeCamera): boolean {
  return a.x === b.x && a.y === b.y && a.scale === b.scale
}

export function useSessionTreeCameraMotion(target: SessionTreeCamera, smooth: boolean) {
  const { start, cancel } = useForkRafTween()
  const [motion, setMotion] = useState({ target, smooth, frame: target, running: false })
  if (motion.target !== target || motion.smooth !== smooth) {
    setMotion({
      target,
      smooth,
      frame: smooth ? motion.frame : target,
      running: smooth && !sameCamera(motion.frame, target)
    })
  }
  const cameraRef = useRef(target)
  const smoothRef = useRef(false)
  useLayoutEffect(() => {
    const from = cameraRef.current
    if (!smooth) {
      cameraRef.current = target
      smoothRef.current = false
      return
    }
    smoothRef.current = true
    start({
      from: 0,
      to: 1,
      durationMs: sameCamera(from, target) ? 0 : 220,
      onUpdate: (progress) => {
        const frame =
          progress === 1
            ? target
            : {
                x: from.x + (target.x - from.x) * progress,
                y: from.y + (target.y - from.y) * progress,
                scale: from.scale + (target.scale - from.scale) * progress
              }
        cameraRef.current = frame
        setMotion((current) => ({ ...current, frame }))
      },
      onComplete: () => {
        smoothRef.current = false
        setMotion((current) => ({ ...current, running: false }))
      }
    })
    return cancel
  }, [cancel, start, smooth, target])
  return {
    camera: smooth ? motion.frame : target,
    cameraRef,
    smoothRef,
    running: motion.running,
    cancel
  }
}

import { LazyMotion, MotionConfig, domMax } from 'motion/react'
import type { ReactNode } from 'react'
import { FORK_SPRING_GENTLE } from './motion-tokens'
import './fork-motion.css'

export function ForkMotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={FORK_SPRING_GENTLE}>
      <LazyMotion features={domMax} strict={false}>
        {children}
      </LazyMotion>
    </MotionConfig>
  )
}

export { m as ForkMotionElement, LayoutGroup as ForkMotionLayoutGroup } from 'motion/react'

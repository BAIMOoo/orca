export const FORK_SPRING_GENTLE = {
  type: 'spring',
  stiffness: 185,
  damping: 24,
  mass: 0.95
} as const

export const FORK_EASE_OUT = [0.22, 1, 0.36, 1] as const
export const FORK_DURATION_ENTER_MS = 480
export const FORK_DURATION_EXIT_MS = 280
export const FORK_STAGGER_MS = 42

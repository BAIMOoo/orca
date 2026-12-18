import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import './fork-motion.css'

type Press = { pointerId: number } | { key: 'Enter' | ' ' }
type PressCycle = { press: Press; timer: number | null }

export type HoldConfirmButtonProps = Pick<
  ComponentProps<typeof Button>,
  'variant' | 'size' | 'disabled' | 'className' | 'children' | 'aria-label'
> & {
  holdDurationMs?: number
  onConfirm: () => void
}

export function HoldConfirmButton({
  holdDurationMs = 800,
  onConfirm,
  className,
  disabled,
  children,
  ...props
}: HoldConfirmButtonProps) {
  const active = useRef<PressCycle | null>(null)
  const [holding, setHolding] = useState(false)
  const style: CSSProperties & { '--fm-hold-duration': string } = {
    '--fm-hold-duration': `${holdDurationMs}ms`
  }

  const release = useCallback(() => {
    const timer = active.current?.timer
    if (timer != null) {
      window.clearTimeout(timer)
    }
    active.current = null
    setHolding(false)
  }, [])

  useLayoutEffect(() => {
    if (disabled) {
      release()
    }
  }, [disabled, release])

  useLayoutEffect(() => {
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('blur', release)
      const timer = active.current?.timer
      if (timer != null) {
        window.clearTimeout(timer)
      }
      active.current = null
    }
  }, [release])

  function begin(press: Press) {
    if (disabled || active.current) {
      return
    }
    const cycle: PressCycle = { press, timer: null }
    active.current = cycle
    setHolding(true)
    cycle.timer = window.setTimeout(() => {
      if (active.current !== cycle) {
        return
      }
      cycle.timer = null
      setHolding(false)
      onConfirm()
    }, holdDurationMs)
  }

  function releasePointer(event: PointerEvent<HTMLButtonElement>) {
    const press = active.current?.press
    if (press && 'pointerId' in press && press.pointerId === event.pointerId) {
      release()
    }
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && active.current) {
      event.preventDefault()
      event.stopPropagation()
      release()
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) {
        begin({ key: event.key })
      }
    }
  }

  return (
    <Button
      {...props}
      type="button"
      disabled={disabled}
      data-fm-holding={holding}
      className={cn('relative overflow-hidden', className)}
      style={style}
      onPointerDown={(event) => {
        if (event.button === 0 && event.isPrimary) {
          begin({ pointerId: event.pointerId })
        }
      }}
      onPointerMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          releasePointer(event)
        }
      }}
      onPointerUp={releasePointer}
      onPointerLeave={releasePointer}
      onPointerCancel={releasePointer}
      onLostPointerCapture={releasePointer}
      onBlur={release}
      onKeyDown={keyDown}
      onKeyUp={(event) => {
        const press = active.current?.press
        if (press && 'key' in press && press.key === event.key) {
          event.preventDefault()
          release()
        }
      }}
      onClick={(event) => event.preventDefault()}
    >
      <span aria-hidden="true" className="orca-fm-hold-progress" />
      <span className="orca-fm-hold-content relative inline-flex items-center">{children}</span>
    </Button>
  )
}

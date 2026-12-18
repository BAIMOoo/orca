import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { FORK_DURATION_ENTER_MS } from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarRowArrivalKind = 'pin' | 'settle' | 'restore'

const EMPTY_ARRIVALS: ReadonlyMap<string, MinimalSidebarRowArrivalKind> = new Map()

const RowArrivalContext =
  createContext<ReadonlyMap<string, MinimalSidebarRowArrivalKind>>(EMPTY_ARRIVALS)

export const MinimalSidebarRowArrivalProvider = RowArrivalContext.Provider

export function useMinimalSidebarRowArrival(
  row: MinimalSidebarRow
): MinimalSidebarRowArrivalKind | undefined {
  const arrivals = useContext(RowArrivalContext)
  if (arrivals.size === 0) {
    return undefined
  }
  return arrivals.get(row.id) ?? arrivals.get(minimalSidebarRowSettlementKey(row))
}

export function useMinimalSidebarRowArrivals() {
  const prefersReduced = usePrefersReducedMotion()
  const [arrivals, setArrivals] =
    useState<ReadonlyMap<string, MinimalSidebarRowArrivalKind>>(EMPTY_ARRIVALS)
  const timersRef = useRef<Map<string, number>>(new Map())

  const clearArrivals = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer)
    }
    timersRef.current.clear()
    setArrivals((prev) => (prev.size === 0 ? prev : EMPTY_ARRIVALS))
  }, [])

  const markRowArrival = useCallback(
    (row: MinimalSidebarRow, kind: MinimalSidebarRowArrivalKind) => {
      if (prefersReduced || readPrefersReducedMotion()) {
        return
      }
      const keys = [row.id, minimalSidebarRowSettlementKey(row)]
      const uniqueKeys = keys[0] === keys[1] ? [keys[0]] : keys
      setArrivals((prev) => {
        const next = new Map(prev)
        for (const key of uniqueKeys) {
          next.set(key, kind)
        }
        return next
      })
      for (const key of uniqueKeys) {
        const existing = timersRef.current.get(key)
        if (existing !== undefined) {
          window.clearTimeout(existing)
        }
        const timer = window.setTimeout(() => {
          timersRef.current.delete(key)
          setArrivals((prev) => {
            if (!prev.has(key)) {
              return prev
            }
            const next = new Map(prev)
            next.delete(key)
            return next.size === 0 ? EMPTY_ARRIVALS : next
          })
        }, FORK_DURATION_ENTER_MS)
        timersRef.current.set(key, timer)
      }
    },
    [prefersReduced]
  )

  useEffect(() => {
    if (prefersReduced) {
      clearArrivals()
    }
  }, [clearArrivals, prefersReduced])

  useEffect(() => clearArrivals, [clearArrivals])

  return { arrivals, markRowArrival, clearArrivals }
}

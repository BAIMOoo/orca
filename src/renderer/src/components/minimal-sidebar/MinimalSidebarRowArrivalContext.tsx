import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { FORK_DURATION_ENTER_MS } from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarRowArrivalKind = 'pin' | 'settle' | 'restore'

export const ROW_PIN_ARRIVAL_MS = 320
export const ROW_ARRIVAL_PENDING_TIMEOUT_MS = 2000

type RowArrivalEntry = {
  readonly kind: MinimalSidebarRowArrivalKind
  readonly token: number
  readonly keys: readonly string[]
}

export type MinimalSidebarRowArrivalContextValue = {
  readonly entries: ReadonlyMap<string, RowArrivalEntry>
  readonly claimArrival: (token: number) => void
}

const EMPTY_ENTRIES: ReadonlyMap<string, RowArrivalEntry> = new Map()
const NOOP_CLAIM = (): void => {}
const DEFAULT_CONTEXT: MinimalSidebarRowArrivalContextValue = {
  entries: EMPTY_ENTRIES,
  claimArrival: NOOP_CLAIM
}

const RowArrivalContext = createContext<MinimalSidebarRowArrivalContextValue>(DEFAULT_CONTEXT)

export const MinimalSidebarRowArrivalProvider = RowArrivalContext.Provider

function matchesArrivalDestination(
  kind: MinimalSidebarRowArrivalKind,
  row: MinimalSidebarRow,
  isSettledRow: boolean
): boolean {
  if (kind === 'settle') {
    return isSettledRow
  }
  if (kind === 'restore') {
    return !isSettledRow
  }
  return Boolean(row.isPinned) && !isSettledRow
}

export function useMinimalSidebarRowArrival(
  row: MinimalSidebarRow,
  isSettledRow = false
): MinimalSidebarRowArrivalKind | undefined {
  const { entries, claimArrival } = useContext(RowArrivalContext)
  const entry =
    entries.size === 0
      ? undefined
      : (entries.get(row.id) ?? entries.get(minimalSidebarRowSettlementKey(row)))
  const matched =
    entry && matchesArrivalDestination(entry.kind, row, isSettledRow) ? entry : undefined
  const matchedToken = matched?.token

  useEffect(() => {
    if (matchedToken !== undefined) {
      claimArrival(matchedToken)
    }
  }, [claimArrival, matchedToken])

  return matched?.kind
}

export function useMinimalSidebarRowArrivals() {
  const prefersReduced = usePrefersReducedMotion()
  const [entries, setEntries] = useState<ReadonlyMap<string, RowArrivalEntry>>(EMPTY_ENTRIES)
  const nextTokenRef = useRef(0)
  const entriesByTokenRef = useRef<Map<number, RowArrivalEntry>>(new Map())
  const timersByTokenRef = useRef<Map<number, number>>(new Map())
  const claimedTokensRef = useRef<Set<number>>(new Set())

  const removeToken = useCallback((token: number) => {
    const timer = timersByTokenRef.current.get(token)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersByTokenRef.current.delete(token)
    }
    claimedTokensRef.current.delete(token)
    const entry = entriesByTokenRef.current.get(token)
    if (!entry) {
      return
    }
    entriesByTokenRef.current.delete(token)
    setEntries((prev) => {
      let hasTarget = false
      for (const key of entry.keys) {
        if (prev.get(key)?.token === token) {
          hasTarget = true
          break
        }
      }
      if (!hasTarget) {
        return prev
      }
      const next = new Map(prev)
      for (const key of entry.keys) {
        if (next.get(key)?.token === token) {
          next.delete(key)
        }
      }
      return next.size === 0 ? EMPTY_ENTRIES : next
    })
  }, [])

  const scheduleTokenExpiry = useCallback(
    (token: number, delayMs: number) => {
      const existing = timersByTokenRef.current.get(token)
      if (existing !== undefined) {
        window.clearTimeout(existing)
      }
      const timer = window.setTimeout(() => {
        timersByTokenRef.current.delete(token)
        removeToken(token)
      }, delayMs)
      timersByTokenRef.current.set(token, timer)
    },
    [removeToken]
  )

  const clearArrivals = useCallback(() => {
    for (const timer of timersByTokenRef.current.values()) {
      window.clearTimeout(timer)
    }
    timersByTokenRef.current.clear()
    entriesByTokenRef.current.clear()
    claimedTokensRef.current.clear()
    setEntries((prev) => (prev.size === 0 ? prev : EMPTY_ENTRIES))
  }, [])

  const claimArrival = useCallback(
    (token: number) => {
      const entry = entriesByTokenRef.current.get(token)
      if (!entry || claimedTokensRef.current.has(token)) {
        return
      }
      claimedTokensRef.current.add(token)
      scheduleTokenExpiry(token, entry.kind === 'pin' ? ROW_PIN_ARRIVAL_MS : FORK_DURATION_ENTER_MS)
    },
    [scheduleTokenExpiry]
  )

  const markRowArrival = useCallback(
    (row: MinimalSidebarRow, kind: MinimalSidebarRowArrivalKind) => {
      if (prefersReduced || readPrefersReducedMotion()) {
        return
      }
      const settlementKey = minimalSidebarRowSettlementKey(row)
      const keys = row.id === settlementKey ? [row.id] : [row.id, settlementKey]
      const supersededTokens = new Set<number>()
      for (const [existingToken, existingEntry] of entriesByTokenRef.current) {
        if (existingEntry.keys.some((key) => keys.includes(key))) {
          supersededTokens.add(existingToken)
          const timer = timersByTokenRef.current.get(existingToken)
          if (timer !== undefined) {
            window.clearTimeout(timer)
            timersByTokenRef.current.delete(existingToken)
          }
          claimedTokensRef.current.delete(existingToken)
          entriesByTokenRef.current.delete(existingToken)
        }
      }
      const token = ++nextTokenRef.current
      const entry: RowArrivalEntry = { kind, token, keys }
      entriesByTokenRef.current.set(token, entry)
      setEntries((prev) => {
        const next = new Map(prev)
        for (const [key, existingEntry] of next) {
          if (supersededTokens.has(existingEntry.token)) {
            next.delete(key)
          }
        }
        for (const key of keys) {
          next.set(key, entry)
        }
        return next
      })
      scheduleTokenExpiry(token, ROW_ARRIVAL_PENDING_TIMEOUT_MS)
    },
    [prefersReduced, scheduleTokenExpiry]
  )

  useEffect(() => {
    if (prefersReduced) {
      clearArrivals()
    }
  }, [clearArrivals, prefersReduced])

  useEffect(() => clearArrivals, [clearArrivals])

  const arrivals = useMemo<MinimalSidebarRowArrivalContextValue>(
    () => ({ entries, claimArrival }),
    [claimArrival, entries]
  )

  return { arrivals, markRowArrival, clearArrivals }
}

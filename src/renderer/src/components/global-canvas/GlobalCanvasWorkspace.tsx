import { useEffect, useMemo, useState } from 'react'
import { useMinimalSidebarCanvasData } from '@/components/minimal-sidebar/MinimalSidebarSharedOwnerProvider'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { buildCanvasProjectFrames, scopeForCanvasFocus } from './canvas-workspace-layout'
import {
  canvasLayoutGroupKey,
  getCanvasGroupPosition,
  getCanvasHostPosition,
  layoutCanvasCards,
  layoutCanvasHostColumns
} from './core/global-canvas-layout-engine'
import {
  createGlobalCanvasLayoutStore,
  useGlobalCanvasLayout
} from './core/global-canvas-layout-store'
import { buildGlobalCanvasModel, canvasQuickPeekInput } from './core/global-canvas-model'
import { readCanvasContextUsage } from './core/global-canvas-quick-peek-loader'
import { useGlobalCanvasResources } from './core/global-canvas-resources'
import type { GlobalCanvasScopeFilter } from './core/global-canvas-types'
import {
  clearCanvasFocusJump,
  closeCanvas,
  readGlobalCanvasVisibility,
  useGlobalCanvasVisibility
} from './core/global-canvas-visibility-store'
import { GlobalCanvasBoard } from './ui/GlobalCanvasBoard'
import type { CanvasPoint } from './ui/global-canvas-ui-types'
import { useCanvasLineageEdges } from './use-canvas-lineage-edges'
import { useCanvasQuickPeek } from './use-canvas-quick-peek'
import { useGlobalCanvasNotes } from './use-global-canvas-notes'

type CanvasData = NonNullable<ReturnType<typeof useMinimalSidebarCanvasData>>

export default function GlobalCanvasWorkspace(): React.JSX.Element | null {
  const data = useMinimalSidebarCanvasData()
  return data ? <CanvasWorkspace data={data} /> : null
}

function CanvasWorkspace({ data }: { data: CanvasData }): React.JSX.Element {
  const t = useTranslate()
  const { allActiveRows, settledRows, hosts, now, openConversation, settleConversation } = data
  const model = useMemo(
    () => buildGlobalCanvasModel({ allActiveRows, settledRows, hosts }),
    [allActiveRows, settledRows, hosts]
  )
  const [layoutStore] = useState(createGlobalCanvasLayoutStore)
  const { groupingMode, modes, scope, tray, undo, viewport } = useGlobalCanvasLayout(layoutStore)
  const mode = modes[groupingMode]
  const resources = useGlobalCanvasResources(hosts)
  const { quickPeek, peekedRows, open: openPeek, close: closePeek } = useCanvasQuickPeek()
  const notes = useGlobalCanvasNotes()
  const { pendingFocusJump, focusJumpSeq } = useGlobalCanvasVisibility()
  const [focusedOutOfScope, setFocusedOutOfScope] = useState<string>()
  const pendingRowKey = pendingFocusJump?.rowKey
  const cardByKey = useMemo(
    () => new Map(model.cards.map((card) => [card.rowKey, card])),
    [model.cards]
  )
  const onlineHostIds = useMemo(
    () => new Set(hosts.filter(({ isOnline }) => isOnline).map(({ hostId }) => hostId)),
    [hosts]
  )
  const placedCards = useMemo(
    () =>
      layoutCanvasCards({
        cards: model.cards,
        layout: mode,
        groupingMode,
        scope,
        tray,
        now,
        focusRowKey: pendingRowKey ?? focusedOutOfScope
      }),
    [model.cards, mode, groupingMode, scope, tray, now, pendingRowKey, focusedOutOfScope]
  )
  const onBoard = useMemo(() => placedCards.filter(({ card }) => !card.tuckedInTray), [placedCards])
  const lineageCards = useMemo(() => {
    const visibleKeys = new Set(onBoard.map(({ card }) => card.rowKey))
    return model.lineageCards.filter(({ rowKey }) => visibleKeys.has(rowKey))
  }, [model.lineageCards, onBoard])
  const edges = useCanvasLineageEdges(lineageCards, onlineHostIds)

  useEffect(() => {
    layoutStore.registerCards(model.cards, model.hosts)
  }, [layoutStore, model.cards, model.hosts])
  useEffect(() => layoutStore.flush, [layoutStore])

  const focusCard = pendingRowKey ? cardByKey.get(pendingRowKey) : undefined
  const focusRow = pendingRowKey ? model.rows.get(pendingRowKey) : undefined
  const focusHostOnline = focusCard
    ? onlineHostIds.has(focusCard.executionHostId ?? focusCard.hostId)
    : false
  const focusScope = focusCard ? scopeForCanvasFocus(focusCard, scope, now) : scope

  useEffect(() => {
    if (!pendingRowKey || !focusRow) {
      return
    }
    layoutStore.setTuckedInTray(pendingRowKey, false)
    layoutStore.setScope(focusScope)
    openPeek(canvasQuickPeekInput(focusRow), focusHostOnline)
  }, [focusJumpSeq, pendingRowKey, focusRow, focusScope, focusHostOnline, layoutStore, openPeek])

  const focusJumpRequest =
    pendingRowKey &&
    focusScope === scope &&
    quickPeek?.rowKey === pendingRowKey &&
    onBoard.some(({ card }) => card.rowKey === pendingRowKey)
      ? { rowKey: pendingRowKey, seq: focusJumpSeq }
      : null

  const commitCardPosition = (rowKey: string, position: CanvasPoint): void => {
    const card = cardByKey.get(rowKey)
    if (card) {
      const origin = getCanvasGroupPosition(
        mode,
        groupingMode,
        canvasLayoutGroupKey(card, groupingMode)
      )
      layoutStore.setCardPosition(groupingMode, rowKey, position, origin)
    }
  }

  return (
    <>
      {notes.error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b px-3 py-2 text-sm text-destructive"
        >
          <span className="select-text break-words">{notes.error}</span>
          <Button variant="outline" size="sm" onClick={() => void notes.actions.load()}>
            {t(
              'auto.components.error.boundaries.RecoverableRenderErrorBoundary.55001880db',
              'Retry'
            )}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <GlobalCanvasBoard
          hosts={model.hosts.map((host) => ({
            ...host,
            resources: resources.get(host.hostId) ?? null
          }))}
          cards={onBoard.map(({ card }) => {
            const row = model.rows.get(card.rowKey)
            return row && peekedRows.has(card.rowKey)
              ? {
                  ...card,
                  contextUsagePercent: onlineHostIds.has(card.executionHostId ?? card.hostId)
                    ? readCanvasContextUsage(canvasQuickPeekInput(row))
                    : null
                }
              : card
          })}
          cardPositions={Object.fromEntries(
            onBoard.map(({ card, position }) => [card.rowKey, position])
          )}
          resolveHostCardPositions={
            groupingMode === 'host'
              ? (sizes) =>
                  layoutCanvasHostColumns(
                    onBoard.map(({ card }) => card),
                    mode,
                    sizes
                  )
              : undefined
          }
          hostPositions={
            groupingMode === 'host'
              ? Object.fromEntries(
                  model.hosts.map(({ hostId }) => [hostId, getCanvasHostPosition(mode, hostId)])
                )
              : {}
          }
          projectFrames={groupingMode === 'project' ? buildCanvasProjectFrames(onBoard) : []}
          edges={edges}
          notes={notes.notes}
          trayCards={placedCards.flatMap(({ card }) => (card.tuckedInTray ? [card] : []))}
          groupingMode={groupingMode}
          scopeFilter={scope}
          viewport={viewport}
          canUndoArrange={undo.length > 0}
          quickPeek={quickPeek}
          focusJumpRequest={focusJumpRequest}
          onChangeGroupingMode={layoutStore.setGroupingMode}
          onChangeScopeFilter={(next: GlobalCanvasScopeFilter) => {
            setFocusedOutOfScope(undefined)
            layoutStore.setScope(next)
          }}
          onCommitViewport={layoutStore.setViewport}
          onCommitCardPosition={commitCardPosition}
          onCommitHostColumnMove={(hostId, _position, delta) => {
            if (groupingMode === 'host') {
              const offsets = layoutStore.getSnapshot().modes.host.hostOffsets
              const offset = Object.hasOwn(offsets, hostId) ? offsets[hostId] : { x: 0, y: 0 }
              layoutStore.setHostOffset(hostId, { x: offset.x + delta.x, y: offset.y + delta.y })
            }
          }}
          onArrange={() => layoutStore.organize(groupingMode, model.cards, model.hosts)}
          onUndoArrange={layoutStore.undoOrganize}
          onOpenQuickPeek={(rowKey) => {
            const row = model.rows.get(rowKey)
            const card = cardByKey.get(rowKey)
            if (row && card) {
              openPeek(
                canvasQuickPeekInput(row),
                onlineHostIds.has(card.executionHostId ?? card.hostId)
              )
            }
          }}
          onCloseQuickPeek={closePeek}
          onOpenFullConversation={(rowKey) => {
            const row = model.rows.get(rowKey)
            if (row) {
              closeCanvas()
              openConversation(row)
            }
          }}
          onSettleCard={(rowKey) => {
            const row = model.rows.get(rowKey)
            if (row && cardByKey.get(rowKey)?.canSettle) {
              settleConversation(row)
            }
          }}
          onTuckToTray={(rowKey) => layoutStore.setTuckedInTray(rowKey, true)}
          onRestoreFromTray={(rowKey, dropPosition) => {
            layoutStore.setTuckedInTray(rowKey, false)
            if (dropPosition) {
              commitCardPosition(rowKey, dropPosition)
            }
          }}
          onCreateNote={notes.actions.create}
          onUpdateNote={notes.actions.update}
          onDeleteNote={notes.actions.remove}
          onCommitNotePosition={notes.actions.move}
          onCloseCanvas={closeCanvas}
          onConsumeFocusJump={(seq) => {
            if (seq === readGlobalCanvasVisibility().focusJumpSeq) {
              setFocusedOutOfScope(pendingRowKey)
              clearCanvasFocusJump(seq)
            }
          }}
        />
      </div>
    </>
  )
}

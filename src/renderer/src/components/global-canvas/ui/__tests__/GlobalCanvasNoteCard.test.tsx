// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlobalCanvasBoard } from '../GlobalCanvasBoard'
import { GlobalCanvasNoteCard } from '../GlobalCanvasNoteCard'
import { makeBoardProps, makeNoteRecord, makeQuickPeekState } from './canvas-test-data'

const COMPONENTS_CSS = readFileSync(
  resolve(import.meta.dirname, '../global-canvas-components.css'),
  'utf8'
)

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match?.[1] ?? ''
}

afterEach(() => {
  cleanup()
})

describe('GlobalCanvasNoteCard', () => {
  it('renders plain-text textarea only with zero checkboxes or rich-text toolbars (gc-1b-plain-note-no-todo)', () => {
    const onUpdateNote = vi.fn()
    const onDeleteNote = vi.fn()
    const onPointerDownDrag = vi.fn()

    const { container } = render(
      <GlobalCanvasNoteCard
        note={makeNoteRecord({ id: 'n-plain', text: 'Ship Wave 1-B cleanly', color: 'amber' })}
        dragOffset={null}
        isDragging={false}
        onPointerDownDrag={onPointerDownDrag}
        onUpdateNote={onUpdateNote}
        onDeleteNote={onDeleteNote}
      />
    )

    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(container.querySelectorAll('[role="checkbox"]')).toHaveLength(0)
    expect(container.querySelectorAll('[role="toolbar"]')).toHaveLength(0)

    const textarea = container.querySelector<HTMLTextAreaElement>('[data-note-textarea="n-plain"]')!
    expect(textarea.value).toBe('Ship Wave 1-B cleanly')

    fireEvent.change(textarea, { target: { value: 'Updated coordination note' } })
    expect(onUpdateNote).toHaveBeenCalledWith('n-plain', { text: 'Updated coordination note' })

    fireEvent.click(container.querySelector('[data-note-swatch="sage"]')!)
    expect(onUpdateNote).toHaveBeenCalledWith('n-plain', { color: 'sage' })

    fireEvent.pointerDown(container.querySelector('[data-canvas-note="n-plain"]')!, {
      button: 0,
      clientX: 40,
      clientY: 40
    })
    expect(onPointerDownDrag).toHaveBeenCalledTimes(1)

    fireEvent.click(container.querySelector('[data-note-delete="n-plain"]')!)
    expect(onDeleteNote).toHaveBeenCalledWith('n-plain')
  })

  it('blurs textarea and stops propagation on Esc while editing', () => {
    const parentKeyDown = vi.fn()
    const { container } = render(
      <div onKeyDown={parentKeyDown}>
        <GlobalCanvasNoteCard
          note={makeNoteRecord({ id: 'n-esc' })}
          dragOffset={null}
          isDragging={false}
          onPointerDownDrag={vi.fn()}
          onUpdateNote={vi.fn()}
          onDeleteNote={vi.fn()}
        />
      </div>
    )

    const textarea = container.querySelector<HTMLTextAreaElement>('[data-note-textarea="n-esc"]')!
    textarea.focus()
    expect(document.activeElement).toBe(textarea)

    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(document.activeElement).not.toBe(textarea)
    expect(parentKeyDown).not.toHaveBeenCalled()
  })

  it('passes Esc through to IME without preventing default or blurring while composing (B11)', () => {
    const props = makeBoardProps({
      quickPeek: makeQuickPeekState({ rowKey: 'card-need' }),
      notes: [makeNoteRecord({ id: 'n-ime', text: '测试' })]
    })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const textarea = container.querySelector<HTMLTextAreaElement>('[data-note-textarea="n-ime"]')!
    textarea.focus()
    expect(document.activeElement).toBe(textarea)

    // 1. isComposing=true Esc must remain unprevented and keep textarea focused.
    const composingEscAllowed = fireEvent.keyDown(textarea, { key: 'Escape', isComposing: true })
    expect(composingEscAllowed).toBe(true)
    expect(document.activeElement).toBe(textarea)
    expect(props.onCloseQuickPeek).toHaveBeenCalledTimes(0)
    expect(props.onCloseCanvas).toHaveBeenCalledTimes(0)

    // 2. keyCode=229 Esc must also pass through to IME.
    const keyCode229Allowed = fireEvent.keyDown(textarea, { key: 'Escape', keyCode: 229 })
    expect(keyCode229Allowed).toBe(true)
    expect(document.activeElement).toBe(textarea)

    // 3. Active compositionstart..compositionend window also protects Esc.
    fireEvent.compositionStart(textarea)
    const activeCompAllowed = fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(activeCompAllowed).toBe(true)
    expect(document.activeElement).toBe(textarea)
    fireEvent.compositionEnd(textarea)

    // 4. Plain non-IME Esc after composition finishes exits editing cleanly.
    const plainEscAllowed = fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(plainEscAllowed).toBe(false)
    expect(document.activeElement).not.toBe(textarea)
    expect(props.onCloseQuickPeek).toHaveBeenCalledTimes(0)
    expect(props.onCloseCanvas).toHaveBeenCalledTimes(0)
  })

  it('provides 24x24px color swatch hit targets with centered dots and a visible textarea focus ring (B13)', () => {
    const { container } = render(
      <GlobalCanvasNoteCard
        note={makeNoteRecord({ id: 'n-a11y', color: 'amber' })}
        dragOffset={null}
        isDragging={false}
        onPointerDownDrag={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
      />
    )

    const swatches = container.querySelectorAll<HTMLButtonElement>('[data-note-swatch]')
    expect(swatches).toHaveLength(5)
    for (const swatch of swatches) {
      expect(swatch.querySelector('.orca-gc-note-swatch-dot')).toBeTruthy()
    }

    const swatchCss = cssBlock(COMPONENTS_CSS, '.orca-gc-note-swatch')
    expect(swatchCss).toContain('width: 24px')
    expect(swatchCss).toContain('height: 24px')

    const dotCss = cssBlock(COMPONENTS_CSS, '.orca-gc-note-swatch-dot')
    expect(dotCss).toContain('width: 12px')
    expect(dotCss).toContain('height: 12px')

    const textareaFocusCss = cssBlock(COMPONENTS_CSS, '.orca-gc-note-textarea:focus-visible')
    expect(textareaFocusCss).toContain('outline: 2px solid var(--gc-focus-ring)')

    const deleteBtn = container.querySelector<HTMLButtonElement>('[data-note-delete="n-a11y"]')!
    expect(deleteBtn.classList.contains('orca-gc-note-delete')).toBe(true)
    const deleteCss = cssBlock(COMPONENTS_CSS, '.orca-gc-note-delete')
    expect(deleteCss).toContain('width: 24px')
    expect(deleteCss).toContain('height: 24px')

    expect(COMPONENTS_CSS).toContain('.orca-gc-world.is-overview .orca-gc-note-controls')
  })

  it('hides note controls in Overview LOD (< 0.58 zoom) and restores them at 100% zoom (B13)', () => {
    const props = makeBoardProps({
      notes: [makeNoteRecord({ id: 'n-lod', color: 'amber', text: 'Zoom note' })],
      viewport: { panX: 0, panY: 0, zoom: 0.5 }
    })
    const { container, rerender } = render(<GlobalCanvasBoard {...props} />)

    expect(container.querySelector('[data-canvas-world]')?.classList.contains('is-overview')).toBe(
      true
    )
    expect(container.querySelectorAll('[data-note-swatch]')).toHaveLength(0)
    expect(container.querySelector('[data-note-delete="n-lod"]')).toBeNull()

    rerender(<GlobalCanvasBoard {...props} viewport={{ panX: 0, panY: 0, zoom: 1 }} />)
    expect(container.querySelectorAll('[data-note-swatch]')).toHaveLength(5)
    expect(container.querySelector('[data-note-delete="n-lod"]')).toBeTruthy()
  })
})

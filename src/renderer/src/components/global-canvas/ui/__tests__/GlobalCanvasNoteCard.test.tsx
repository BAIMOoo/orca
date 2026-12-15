// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlobalCanvasNoteCard } from '../GlobalCanvasNoteCard'
import { makeNoteRecord } from './canvas-test-data'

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
})

// @vitest-environment jsdom
/**
 * Expandable card fields (card #292): a focused editable field opens from its
 * collapsed rows to the real content height capped at 15 rendered lines, and
 * closes back on blur; a read-only clamp body opens when the pointer rests on
 * it for a second and closes when the pointer leaves. jsdom has no layout
 * engine, so the tests drive the one geometry signal the components consume
 * (scrollHeight) through a prototype stub, and the millisecond timers and the
 * animation frame through fake timers.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClampedMarkdown } from '../src/client/board/ClampedMarkdown.tsx'
import { ExpandableTextarea } from '../src/client/board/ExpandableTextarea.tsx'
import { EXPAND_TRANSITION_MS } from '../src/client/board/field-expand.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Mount a component into a fresh container; returns the rendered container. */
async function mount(node: React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(node) })
  return container
}

/** Stub the rendered content height both components read. */
function stubContentHeight(px: number): void {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(px) // test-standards-allow: jsdom has no layout engine, so the one geometry signal the components consume (scrollHeight) is stubbed at the prototype
}

describe('expandable editable field', () => {
  it('user clicking into a short field sees it stay at its real content height', async () => {
    // Given a two-row field whose written text needs five rendered lines
    // (the box chrome is pinned so the unit-test line of 20px is the whole box)
    stubContentHeight(100)
    const container = await mount(
      <ExpandableTextarea rows={2} defaultValue="a few lines" style={{ padding: 0, border: 0 }} />,
    )
    const field = container.querySelector('textarea') as HTMLTextAreaElement

    // When the user focuses it and the opening frame runs
    act(() => { field.focus() })
    act(() => { vi.advanceTimersByTime(30) })

    // Then the field opened to the content height, below the 15-line cap
    expect(field.style.height).toBe('100px')
  })

  it('user focusing a long field gets 15 lines and no more, then blur collapses it back', async () => {
    // Given a two-row field holding far more than fifteen lines (in the unit
    // test metrics one line is 20px, so the cap is 300px)
    stubContentHeight(5000)
    const container = await mount(
      <ExpandableTextarea rows={2} defaultValue="a very long text" style={{ padding: 0, border: 0 }} />,
    )
    const field = container.querySelector('textarea') as HTMLTextAreaElement

    // When the user focuses it
    act(() => { field.focus() })
    act(() => { vi.advanceTimersByTime(30) })

    // Then it opened to exactly the 15-line height, not the content height
    expect(field.style.height).toBe('300px')

    // When the user tabs out (blur)
    act(() => { field.blur() })

    // Then it returns to its collapsed rows during the closing leg...
    expect(field.style.height).toBe('40px')

    // ...and hands the height back to the rows attribute once the leg finished
    act(() => { vi.advanceTimersByTime(EXPAND_TRANSITION_MS + 50) })
    expect(field.style.height).toBe('')
  })

  it('user blur right after focus leaves no pending state behind', async () => {
    // Given a field opened by focus
    stubContentHeight(5000)
    const container = await mount(<ExpandableTextarea rows={2} style={{ padding: 0, border: 0 }} />)
    const field = container.querySelector('textarea') as HTMLTextAreaElement
    act(() => { field.focus() })
    act(() => { vi.advanceTimersByTime(30) })

    // When it blurs and immediately focuses again (rapid cycling)
    act(() => { field.blur() })
    act(() => { field.focus() })
    act(() => { vi.advanceTimersByTime(1000) })

    // Then the field is open again and the unpin did not fire under it
    expect(field.style.height).toBe('300px')

    // When the field unmounts mid-cycle
    await act(async () => { roots.pop()!.unmount() })

    // Then nothing throws afterwards
    expect(() => { vi.advanceTimersByTime(5000) }).not.toThrow()
  })
})

describe('expandable read-only body', () => {
  /** The clamp body element of a rendered ClampedMarkdown. */
  function bodyOf(container: HTMLElement): HTMLDivElement {
    return container.querySelector('[data-clamped]') as HTMLDivElement
  }

  it('user resting the pointer for a second opens the body to the capped height', async () => {
    // Given a clamped body whose content runs past the 15-line cap
    stubContentHeight(500)
    const container = await mount(<ClampedMarkdown source={'line\n'.repeat(60)} />)
    const body = bodyOf(container)
    expect(body.getAttribute('data-clamped')).toBe('true')

    // When the pointer enters and rests one second
    act(() => { body.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(1000) })

    // Then the body opened to the 15-line cap, faded because the text runs past it
    expect(body.getAttribute('data-clamped')).toBe('false')
    expect(body.getAttribute('data-hover')).toBe('truncated')
    expect(body.style.maxHeight).toBe('300px')
  })

  it('user moving the pointer away before the second passes opens nothing', async () => {
    // Given a clamped body
    stubContentHeight(500)
    const container = await mount(<ClampedMarkdown source={'line\n'.repeat(60)} />)
    const body = bodyOf(container)

    // When the pointer enters and leaves inside the dwell
    act(() => { body.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(999) })
    act(() => { body.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(5000) })

    // Then the body never opened and stays clamped
    expect(body.getAttribute('data-clamped')).toBe('true')
    expect(body.getAttribute('data-hover')).toBe('false')
    expect(body.style.maxHeight).toBe('')
  })

  it('user leaving the opened body collapses it back to the clamp', async () => {
    // Given a body opened by the hover dwell
    stubContentHeight(500)
    const container = await mount(<ClampedMarkdown source={'line\n'.repeat(60)} />)
    const body = bodyOf(container)
    act(() => { body.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(body.getAttribute('data-hover')).toBe('truncated')

    // When the pointer leaves
    act(() => { body.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })) })

    // Then the clamp returns and the inline height is gone
    expect(body.getAttribute('data-clamped')).toBe('true')
    expect(body.getAttribute('data-hover')).toBe('false')
    expect(body.style.maxHeight).toBe('')
  })

  it('user resting on a body shorter than fifteen lines sees the real height without the fade', async () => {
    // Given a body past the clamp but below the 15-line cap (the unit test
    // cap is 300px, so 200px sits between the two)
    stubContentHeight(200)
    const container = await mount(<ClampedMarkdown source={'line\n'.repeat(10)} />)
    const body = bodyOf(container)
    expect(body.getAttribute('data-clamped')).toBe('true')

    // When the pointer rests one second
    act(() => { body.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(1000) })

    // Then the body opened to its real content height and fades nothing
    expect(body.getAttribute('data-hover')).toBe('full')
    expect(body.style.maxHeight).toBe('200px')
  })

  it('user entering the area by its heading opens the body and the move to the toggle keeps it open', async () => {
    // Given a clamped body whose area carries a heading above it
    stubContentHeight(500)
    const container = await mount(<ClampedMarkdown source={'line\n'.repeat(60)} heading={<h4>Label</h4>} />)
    const body = bodyOf(container)
    const heading = container.querySelector('h4') as HTMLElement

    // When the pointer enters by the heading and rests one second
    act(() => { heading.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(1000) })

    // Then the body opened: the heading belongs to the area (card 311 round four)
    expect(body.getAttribute('data-hover')).toBe('truncated')

    // When the pointer moves from the text onto the toggle inside the same area
    const toggle = container.querySelector('button[aria-label]') as HTMLElement
    act(() => { body.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: toggle })) })
    act(() => { toggle.dispatchEvent(new MouseEvent('pointerover', { bubbles: true, relatedTarget: body })) })

    // Then the body stays open: the pointer never left the area, so the
    // chevron is reachable without the collapse chasing the mouse
    expect(body.getAttribute('data-hover')).toBe('truncated')

    // When the pointer leaves the whole area
    act(() => { toggle.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })) })

    // Then the area closes back to the clamp
    expect(body.getAttribute('data-hover')).toBe('false')
    expect(body.getAttribute('data-clamped')).toBe('true')
  })

  it('user cycling the pointer over two bodies leaves both fully collapsed', async () => {
    // Given two clamped bodies side by side (the detail description and prompt)
    stubContentHeight(500)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <>
          <ClampedMarkdown source={'first\n'.repeat(60)} />
          <ClampedMarkdown source={'second\n'.repeat(60)} />
        </>,
      )
    })
    const bodies = container.querySelectorAll<HTMLDivElement>('[data-clamped]')

    // When the pointer enters, waits, and immediately leaves both bodies
    for (const cycle of [0, 1]) {
      for (const body of bodies) {
        act(() => { body.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
        act(() => { vi.advanceTimersByTime(cycle === 0 ? 1000 : 10) })
        act(() => { body.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })) })
      }
    }
    act(() => { vi.advanceTimersByTime(5000) })

    // Then every body sits clamped again, none half-open
    for (const body of bodies) {
      expect(body.getAttribute('data-clamped')).toBe('true')
      expect(body.getAttribute('data-hover')).toBe('false')
      expect(body.style.maxHeight).toBe('')
    }
  })
})

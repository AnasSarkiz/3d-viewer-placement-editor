export interface DraggedSteps {
  ids: number[]
  group?: number
  breakpoint?: boolean
}
export interface DropTarget {
  node: HTMLElement
  id: number
  group: number
  after: boolean
}
type SortingGesture = {
  node: HTMLElement
  pointer: number
  startX: number
  startY: number
  x: number
  y: number
  move?: DraggedSteps
}
// Coordinate dragging in the same list as buttons, range selection and native
// touch scrolling. A click becomes a reorder only after the drag threshold.
export function mountHistorySorting(
  tree: HTMLElement,
  onStart: (node: HTMLElement) => DraggedSteps,
  onDrop: (move: DraggedSteps, target: DropTarget | null) => void,
  signal: AbortSignal,
) {
  const scroll = tree.parentElement!
  let gesture: SortingGesture | null = null,
    highlighted: HTMLElement | null = null,
    frame = 0,
    ignoreClick = false

  function destination(x: number, y: number): DropTarget | null | undefined {
    const area = scroll.getBoundingClientRect()
    if (x < area.left || x > area.right || y < area.top || y > area.bottom)
      return undefined
    const node = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-node],[data-node-group]")
    if (!node || !tree.contains(node)) return null
    const rect = node.getBoundingClientRect()
    return {
      node,
      id: Number(node.dataset.node),
      group: Number(node.dataset.nodeGroup),
      after: y > rect.top + rect.height / 2,
    }
  }
  function preview() {
    frame = 0
    if (!gesture?.move) return
    const { x, y } = gesture,
      area = scroll.getBoundingClientRect()
    const edge = Math.min(32, area.height / 5),
      atEdge =
        y >= area.top && y <= area.bottom && x >= area.left && x <= area.right
    const speed = atEdge
      ? y < area.top + edge
        ? -6
        : y > area.bottom - edge
          ? 6
          : 0
      : 0
    const old = scroll.scrollTop
    if (speed) scroll.scrollTop += speed
    const target = destination(x, y)
    highlighted?.classList.remove("drop-before", "drop-after")
    highlighted = target?.node ?? null
    if (target)
      target.node.classList.add(target.after ? "drop-after" : "drop-before")
    if (scroll.scrollTop !== old) frame = requestAnimationFrame(preview)
  }
  function advance(event: PointerEvent) {
    if (!gesture || gesture.pointer !== event.pointerId) return
    gesture.x = event.clientX
    gesture.y = event.clientY
    if (!gesture.move) {
      if (
        Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) < 5
      )
        return
      gesture.move = onStart(gesture.node)
      gesture.node.classList.add("dragging")
      if (event.type === "pointermove") tree.setPointerCapture(event.pointerId)
    }
    event.preventDefault()
    if (!frame) frame = requestAnimationFrame(preview)
  }
  function finish(commit = false) {
    if (!gesture) return
    const { node, move, x, y, pointer } = gesture
    gesture = null
    cancelAnimationFrame(frame)
    frame = 0
    node.classList.remove("dragging")
    highlighted?.classList.remove("drop-before", "drop-after")
    highlighted = null
    if (tree.hasPointerCapture(pointer)) tree.releasePointerCapture(pointer)
    if (!move) return
    ignoreClick = true
    const target = destination(x, y)
    if (commit && target !== undefined) onDrop(move, target)
  }
  tree.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary || gesture) return
    ignoreClick = false
    if (!(event.target instanceof Element)) return
    const node = event.target.closest<HTMLElement>(
      "[data-node],[data-node-group],[data-break]",
    )
    if (
      !node ||
      event.target.closest(
        "[data-step-options],[data-group-menu],[data-expand],[data-action],input",
      )
    )
      return
    gesture = {
      node,
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
    }
  })
  tree.addEventListener("dragstart", (event) => event.preventDefault())
  tree.addEventListener(
    "click",
    (event) => {
      if (!ignoreClick) return
      ignoreClick = false
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
  window.addEventListener("pointermove", advance, { passive: false, signal })
  window.addEventListener(
    "pointerup",
    (event) => {
      if (gesture?.pointer !== event.pointerId) return
      advance(event)
      finish(true)
    },
    { signal },
  )
  window.addEventListener(
    "pointercancel",
    (event) => {
      if (gesture?.pointer === event.pointerId) finish()
    },
    { signal },
  )
  window.addEventListener("blur", () => finish(), { signal })
  window.addEventListener(
    "keydown",
    (event) => {
      if (gesture && event.key === "Escape") {
        finish()
        event.preventDefault()
      }
    },
    { capture: true, signal },
  )
  signal.addEventListener("abort", () => finish(), { once: true })
}

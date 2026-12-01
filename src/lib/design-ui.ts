import type { PlacementMode } from "./viewport-gesture"
import type { PivotMode } from "./placement-types"
import type { PlacementDialog } from "./placement-dialogs"

export type RotationKind = "by" | "to"

interface RotationOptions {
  angle: number
  ref: string
  count: number
  anchor?: HTMLElement
}

interface RotationCommands {
  applyRotation(kind: RotationKind, angle: number): void
  cancelRotation(): void
}

interface DesignCommands extends RotationCommands {
  togglePivot(): void
  toggleOutline(): void
  selectAll(): void
  frameSelection(): void
  selectNone(): void
  toggleGrid(): void
  setMode(mode: PlacementMode): void
  openDialog(name: PlacementDialog): void
  reset(): void
}

interface DesignState {
  mode: PlacementMode | "outline"
  pivot: PivotMode
  selected: readonly string[]
  grid: boolean
}

import { renderIcons } from "./icons"
import { requireElement } from "./viewer-markup"

function mountAngleEntry(root: HTMLElement, api: RotationCommands) {
  const panel = requireElement<HTMLFormElement>(root, "#rotation-entry")
  const input = requireElement<HTMLInputElement>(panel, "#rotation-angle")
  const by = requireElement<HTMLButtonElement>(panel, "#rotation-by")
  const to = requireElement<HTMLButtonElement>(panel, "#rotation-to")
  const reference = requireElement(panel, "#rotation-reference")
  const triggers = [
    ...root.querySelectorAll('[aria-controls="' + panel.id + '"]'),
  ]
  let target: RotationOptions | null = null
  let anchor: HTMLElement | null = null
  let kind: RotationKind = "by"
  function position() {
    if (!target) return
    const rect = anchor?.getBoundingClientRect(),
      view = window.visualViewport,
      margin = 8
    const x = view?.offsetLeft ?? 0,
      y = view?.offsetTop ?? 0
    const width = view?.width ?? innerWidth,
      height = view?.height ?? innerHeight
    const w = panel.offsetWidth,
      h = panel.offsetHeight
    let left = x + (width - w) / 2,
      top = y + height - h - margin
    if (rect?.width) {
      const tools = anchor?.closest(".design-toolset")?.getBoundingClientRect()
      if (
        tools &&
        tools.height > tools.width &&
        rect.right + margin + w <= x + width - margin
      ) {
        left = rect.right + margin
        top = rect.top
      } else {
        left = rect.left
        top =
          rect.bottom + margin + h <= y + height - margin
            ? rect.bottom + margin
            : rect.top - margin - h
      }
    }
    panel.style.left =
      Math.max(x + margin, Math.min(left, x + width - margin - w)) + "px"
    panel.style.top =
      Math.max(y + margin, Math.min(top, y + height - margin - h)) + "px"
  }
  function setKind(next: RotationKind) {
    if (!target) return
    kind = next
    by.setAttribute("aria-pressed", String(kind === "by"))
    to.setAttribute("aria-pressed", String(kind === "to"))
    input.value = kind === "by" ? "0" : String(target.angle)
    reference.hidden = kind !== "to" || target.count < 2
    if (!reference.hidden) {
      reference.textContent =
        "Sets " + target.ref + " to this angle and turns the group with it."
      input.setAttribute("aria-describedby", reference.id)
    } else input.removeAttribute("aria-describedby")
    position()
    input.focus({ preventScroll: true })
    input.select()
  }
  by.onclick = () => setKind("by")
  to.onclick = () => setKind("to")
  requireElement<HTMLButtonElement>(panel, "#rotation-close").onclick = () =>
    api.cancelRotation()
  panel.onkeydown = (e) => {
    if (e.key !== "Escape") return
    e.preventDefault()
    e.stopPropagation()
    api.cancelRotation()
  }
  panel.onsubmit = (e) => {
    e.preventDefault()
    if (panel.reportValidity() && Number.isFinite(input.valueAsNumber))
      api.applyRotation(kind, input.valueAsNumber)
  }
  function showRotation(options: RotationOptions) {
    target = options
    anchor =
      options.anchor?.getClientRects().length &&
      !options.anchor.closest(".menu-popup")
        ? options.anchor
        : requireElement(root, "#design-mode-rotate")
    panel.hidden = false
    for (const button of triggers) button.setAttribute("aria-expanded", "true")
    setKind("by")
    window.addEventListener("resize", position)
    window.visualViewport?.addEventListener("resize", position)
    window.visualViewport?.addEventListener("scroll", position)
  }
  function hideRotation() {
    if (!target) return
    target = null
    anchor = null
    panel.hidden = true
    for (const button of triggers) button.setAttribute("aria-expanded", "false")
    window.removeEventListener("resize", position)
    window.visualViewport?.removeEventListener("resize", position)
    window.visualViewport?.removeEventListener("scroll", position)
  }
  return { showRotation, hideRotation }
}

function installMenus(root: HTMLElement, signal: AbortSignal) {
  const entries = [...root.querySelectorAll<HTMLElement>(".viewport-menu")].map(
    (group) => ({
      group,
      trigger: requireElement<HTMLButtonElement>(group, ".menu-trigger"),
      popup: requireElement(group, ".menu-popup"),
    }),
  )
  type Menu = (typeof entries)[number]
  let active: Menu | null = null
  function close() {
    if (!active) return
    active.popup.hidden = true
    active.trigger.setAttribute("aria-expanded", "false")
    active = null
  }
  function open(entry: Menu) {
    close()
    entry.popup.hidden = false
    entry.trigger.setAttribute("aria-expanded", "true")
    active = entry
    // Below narrow viewports even the rightmost menu stays inside the editor.
    const margin = 6
    const rect = entry.trigger.getBoundingClientRect()
    const left = Math.min(
      rect.left,
      document.documentElement.clientWidth - entry.popup.offsetWidth - margin,
    )
    entry.popup.style.left = Math.max(margin, left) - rect.left + "px"
  }
  for (const entry of entries) {
    const { trigger, popup, group } = entry
    trigger.addEventListener("click", () =>
      active === entry ? close() : open(entry),
    )
    group.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && active === entry) {
        event.preventDefault()
        close()
        trigger.focus()
        return
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      if (active !== entry) open(entry)
      const items = [
        ...popup.querySelectorAll<HTMLButtonElement>(
          "button:not([hidden]):not(:disabled)",
        ),
      ].filter((button) => button.getClientRects().length)
      const index = items.findIndex((item) => item === document.activeElement)
      const last = items.length - 1
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? last
            : event.key === "ArrowDown"
              ? (index + 1) % items.length
              : index < 1
                ? last
                : index - 1
      items[next]?.focus()
    })
    popup.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("button"))
        close()
    })
    group.addEventListener("focusout", (event) => {
      if (
        active === entry &&
        event.relatedTarget instanceof Node &&
        !group.contains(event.relatedTarget)
      )
        close()
    })
  }
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        active &&
        event.target instanceof Node &&
        !active.group.contains(event.target)
      )
        close()
    },
    { capture: true, signal },
  )
  window.addEventListener("resize", close, { signal })
}

export function installDesignUI(
  root: HTMLElement,
  api: DesignCommands,
  signal: AbortSignal,
) {
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    requireElement<T>(root, selector)
  const tools = [
    ...root.querySelectorAll<HTMLButtonElement>(".design-toolset [data-mode]"),
  ]
  const grid = $("#viewport-grid")
  const clear = $<HTMLButtonElement>("#select-none")
  const frame = $<HTMLButtonElement>("#frame-selection")
  const selectionRule = $(".selection-rule")
  const handleSettingsMenu = $(".menu-tool-settings")
  for (const button of tools) {
    button.onclick = () => {
      const mode = button.dataset.mode
      if (mode === "outline") api.toggleOutline()
      else if (mode === "pan" || mode === "move" || mode === "rotate")
        api.setMode(mode)
    }
  }
  $("#part-search").onclick = () => api.openDialog("parts")
  $("#select-all").onclick = () => api.selectAll()
  clear.onclick = () => api.selectNone()
  frame.onclick = () => api.frameSelection()
  $("#design-board-size").onclick = () => api.openDialog("board")
  $("#design-reset").onclick = () => api.reset()
  grid.onclick = () => api.toggleGrid()
  const pivotSetting = $('[data-tool-setting="pivot"]')
  pivotSetting.onclick = () => api.togglePivot()
  installMenus(root, signal)
  const angleEntry = mountAngleEntry(root, api)
  renderIcons(root)
  function refresh(state: DesignState) {
    for (const button of tools) {
      const value = String(button.dataset.mode === state.mode)
      if (button.getAttribute("aria-pressed") !== value)
        button.setAttribute("aria-pressed", value)
    }
    const hasSelection = Boolean(state.selected?.length)
    clear.disabled = !hasSelection
    frame.disabled = !hasSelection
    selectionRule.hidden = !hasSelection
    handleSettingsMenu.hidden = state.mode === "outline"
    grid.setAttribute("aria-pressed", String(Boolean(state.grid)))
    grid.title = state.grid ? "Hide grid" : "Show grid"
    const usePivot = state.pivot === "pivot"
    const label = usePivot ? "Pivot" : "Center"
    const value = requireElement(pivotSetting, ".setting-value")
    if (value.textContent !== label) value.textContent = label
    pivotSetting.setAttribute("aria-pressed", String(usePivot))
    pivotSetting.setAttribute("aria-label", "Handle position, " + label)
    pivotSetting.title = usePivot
      ? "Pivot uses the last-selected component’s origin. Switch to Center."
      : "Center uses the selection center. Switch to the last-selected component’s pivot."
  }
  return {
    refresh,
    ...angleEntry,
    get rotationOpen() {
      return !$("#rotation-entry").hidden
    },
  }
}

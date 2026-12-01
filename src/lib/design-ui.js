import { renderIcons } from "./icons.js"
import { viewerSelector } from "./viewer-markup.js"

function mountAngleEntry(root, api) {
  const panel = root.querySelector(viewerSelector("#rotation-entry")),
    input = panel.querySelector(viewerSelector("#rotation-angle"))
  const by = panel.querySelector(viewerSelector("#rotation-by")),
    to = panel.querySelector(viewerSelector("#rotation-to"))
  const reference = panel.querySelector(viewerSelector("#rotation-reference"))
  const triggers = [
    ...root.querySelectorAll('[aria-controls="' + panel.id + '"]'),
  ]
  let target = null,
    anchor = null,
    kind = "by"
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
      const tools = anchor.closest(".design-toolset")?.getBoundingClientRect()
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
  function setKind(next) {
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
  panel.querySelector(viewerSelector("#rotation-close")).onclick = () =>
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
  function showRotation(options) {
    target = options
    anchor =
      options.anchor?.getClientRects().length &&
      !options.anchor.closest(".menu-popup")
        ? options.anchor
        : root.querySelector(viewerSelector("#design-mode-rotate"))
    panel.hidden = false
    for (const button of triggers) button.setAttribute("aria-expanded", "true")
    setKind("by")
    window.addEventListener("resize", position)
    window.visualViewport?.addEventListener("resize", position)
    window.visualViewport?.addEventListener("scroll", position)
  }
  function hideRotation() {
    if (!target) return
    target = anchor = null
    panel.hidden = true
    for (const button of triggers) button.setAttribute("aria-expanded", "false")
    window.removeEventListener("resize", position)
    window.visualViewport?.removeEventListener("resize", position)
    window.visualViewport?.removeEventListener("scroll", position)
  }
  return { showRotation, hideRotation }
}

function installMenus(root, signal) {
  const entries = [...root.querySelectorAll(".viewport-menu")].map((group) => ({
    group,
    trigger: group.querySelector(".menu-trigger"),
    popup: group.querySelector(".menu-popup"),
  }))
  let active = null
  function close() {
    if (!active) return
    active.popup.hidden = true
    active.trigger.setAttribute("aria-expanded", "false")
    active = null
  }
  function open(entry) {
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
        ...popup.querySelectorAll("button:not([hidden]):not(:disabled)"),
      ].filter((button) => button.getClientRects().length)
      const index = items.indexOf(document.activeElement)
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
      if (event.target.closest("button")) close()
    })
    group.addEventListener("focusout", (event) => {
      if (
        active === entry &&
        event.relatedTarget &&
        !group.contains(event.relatedTarget)
      )
        close()
    })
  }
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (active && !active.group.contains(event.target)) close()
    },
    { capture: true, signal },
  )
  window.addEventListener("resize", close, { signal })
}

export function installDesignUI(root, api, signal) {
  const $ = (selector) => root.querySelector(viewerSelector(selector))
  const tools = [...root.querySelectorAll(".design-toolset [data-mode]")]
  const grid = $("#viewport-grid")
  const clear = $("#select-none")
  const frame = $("#frame-selection")
  const selectionRule = $(".selection-rule")
  const handleSettingsMenu = $(".menu-tool-settings")
  for (const button of tools) {
    button.onclick = () =>
      button.dataset.mode === "outline"
        ? api.toggleOutline()
        : api.setMode(button.dataset.mode)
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
  function refresh(state) {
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
    const value = pivotSetting.querySelector(".setting-value")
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

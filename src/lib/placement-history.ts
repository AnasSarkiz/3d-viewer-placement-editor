import type { PlacementHistoryLayout } from "../types"
import {
  describeStep,
  faceLabel,
  fieldValue,
  historyFields,
  type HistoryStep,
} from "./history-description"
import { drawHistoryPlan } from "./history-plan"
import { renderIcons } from "./icons"
import { reviseHistoryPlacement } from "./placement-history-state"
import type {
  PlacementChangeReason,
  PlacementModel,
  PlacementSnapshot,
} from "./placement-model"
import { escapeHtml, requireElement, viewerMarkup } from "./viewer-markup"

type SnapshotLayout = Exclude<PlacementHistoryLayout, "shapr3d">
const historyLayouts: Record<SnapshotLayout, string> = {
  sidebar: "History sidebar",
  timeline: "History timeline",
  log: "History log",
  compare: "Before and after",
}

const sameHistory = (
  a: readonly PlacementSnapshot[],
  b: readonly PlacementSnapshot[],
) => a.length === b.length && a.every((state, index) => state === b[index])
const glyph = (name: string) => `<i data-icon="${name}"></i>`

interface HistoryOptions {
  identifier: string
  prepareChange: () => void
  afterChange: () => void
}

export function mountPlacementHistory(
  root: HTMLElement,
  model: PlacementModel,
  layout: SnapshotLayout,
  { identifier, prepareChange, afterChange }: HistoryOptions,
) {
  const dock = requireElement(root, ".history-workspace")
  const toggle = requireElement<HTMLButtonElement>(
    root,
    "#show-placement-history",
  )
  const modal = layout === "log"
  const timeline = layout === "timeline"
  const compare = layout === "compare"
  const dialog = modal ? document.createElement("dialog") : null
  const host = dialog ?? document.createElement("aside")
  host.id = identifier + "-placement-history"
  host.className = "placement-history"
  host.setAttribute("aria-labelledby", identifier + "-history-title")
  host.setAttribute("data-during-move", "")
  host.setAttribute("data-history-ui", "")
  if (!modal) host.hidden = true

  const browser = timeline
    ? `<div class="history-ruler"><label for="history-scrubber">Board at step</label><output for="history-scrubber" id="history-position"></output></div>
      <input id="history-scrubber" type="range" min="0" step="1"><ol class="history-steps" aria-label="History timeline"></ol>`
    : modal
      ? `<label class="history-search"><span>Search edits</span><input type="search" placeholder="Step, action, or component"></label>
      <div class="history-table-wrap"><table class="history-table"><thead><tr><th scope="col">Step</th><th scope="col">Action</th><th scope="col">Change</th><th scope="col">State</th></tr></thead><tbody></tbody></table><p class="history-no-results" hidden>No matching edits</p></div>`
      : compare
        ? `<label class="history-step-picker"><span>Edit to compare</span><select id="history-step-picker"></select><i data-icon="chevron-down"></i></label>
      <div class="history-plans"><figure><canvas id="history-before-plan" role="img"></canvas><figcaption id="history-before-caption">Before</figcaption></figure>
      <figure><canvas id="history-after-plan" role="img"></canvas><figcaption id="history-after-caption">After</figcaption></figure></div>`
        : '<ol class="history-steps" aria-label="Placement steps"></ol>'

  viewerMarkup(
    host,
    `
    <header class="history-head">
      <div><h2 id="history-title">${historyLayouts[layout]}</h2><p class="history-count"></p></div>
      <div class="history-head-actions">
        <button type="button" class="history-close" aria-label="Close history" data-history-action="close"><i data-icon="x"></i></button>
      </div>
    </header>
    <div class="history-content">
      <div class="history-browser">${browser}</div>
      <section class="history-detail" aria-labelledby="history-detail-title">
        <div class="history-detail-heading"><div><h3 id="history-detail-title"></h3><p class="history-step-state"></p></div>
          <label class="history-ref-picker" hidden><span class="history-sr-only">Component in this step</span><select id="history-ref-picker"></select><i data-icon="chevron-down"></i></label>
        </div>
        <div class="history-values"></div>
        <form class="history-form" hidden>
          <div class="history-edit-fields">
            <label>X (mm)<input type="number" name="x" required step="any"></label>
            <label>Y (mm)<input type="number" name="y" required step="any"></label>
            <label>Rotation (°)<input type="number" name="rot" required step="any"></label>
            <label>Board side<select name="side"><option value="top">Top</option><option value="bottom">Bottom</option></select><i data-icon="chevron-down"></i></label>
          </div>
          <p class="history-edit-note">Later steps keep the values they set.</p>
          <div class="history-detail-actions"><button type="button" class="history-secondary" data-history-action="cancel">Cancel</button><button type="submit" class="primary">Apply edit</button></div>
        </form>
        <div class="history-detail-actions history-inspect-actions">
          <button type="button" class="history-secondary" data-history-action="jump">Jump to step</button>
          <button type="button" class="primary" data-history-action="edit">Edit step</button>
        </div>
        <button type="button" class="history-undo-rewrite" data-history-action="revert" hidden><i data-icon="undo-2"></i>Undo history edit</button>
        <p class="history-message" role="status"></p>
      </section>
    </div>`,
    identifier,
  )
  dock.append(host)
  renderIcons(host)
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    requireElement<T>(host, selector)
  const action = (name: string) =>
    $<HTMLButtonElement>(`[data-history-action="${name}"]`)
  const list = compare
    ? null
    : $(modal ? ".history-table tbody" : ".history-steps")
  const form = $<HTMLFormElement>(".history-form")
  const editor = {
    x: requireElement<HTMLInputElement>(form, '[name="x"]'),
    y: requireElement<HTMLInputElement>(form, '[name="y"]'),
    rot: requireElement<HTMLInputElement>(form, '[name="rot"]'),
    side: requireElement<HTMLSelectElement>(form, '[name="side"]'),
  }
  const values = $(".history-values")
  const refPick = $<HTMLSelectElement>("#history-ref-picker")
  const scrubber = timeline ? $<HTMLInputElement>("#history-scrubber") : null
  const picker = compare ? $<HTMLSelectElement>("#history-step-picker") : null
  const search = modal ? $<HTMLInputElement>(".history-search input") : null
  const beforeCanvas = compare
    ? $<HTMLCanvasElement>("#history-before-plan")
    : null
  const afterCanvas = compare
    ? $<HTMLCanvasElement>("#history-after-plan")
    : null
  const message = $(".history-message")

  let states: PlacementSnapshot[] = []
  let steps: HistoryStep[] = []
  let cursor = -1
  let selected = 0
  let editing = false
  let ref: string | null = null
  let query = ""
  let lastRevision: {
    before: PlacementSnapshot[]
    after: PlacementSnapshot[]
  } | null = null
  let planFrame = 0

  function updatePlans() {
    planFrame = 0
    if (!beforeCanvas || !afterCanvas || host.hidden) return
    const before = states[Math.max(0, selected - 1)],
      after = states[selected]
    const base = model.boardEdits.original,
      left = before.board ?? base,
      right = after.board ?? base
    const minX = Math.min(
      left.center.x - left.width / 2,
      right.center.x - right.width / 2,
    )
    const maxX = Math.max(
      left.center.x + left.width / 2,
      right.center.x + right.width / 2,
    )
    const minY = Math.min(
      left.center.y - left.height / 2,
      right.center.y - right.height / 2,
    )
    const maxY = Math.max(
      left.center.y + left.height / 2,
      right.center.y + right.height / 2,
    )
    const frame = {
      width: maxX - minX,
      height: maxY - minY,
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    }
    const leftSide = ref ? before.poses[ref].side : "top"
    const rightSide = ref ? after.poses[ref].side : "top"
    for (const [canvas, caption, state, side, color] of [
      [beforeCanvas, "Before", before, leftSide, "#f2c782"],
      [afterCanvas, "After", after, rightSide, "#8fd3f6"],
    ] as const) {
      const label = caption + " · " + faceLabel(side)
      canvas.setAttribute(
        "aria-label",
        label + (ref ? ", " + model.label(ref) : ""),
      )
      $("#history-" + caption.toLowerCase() + "-caption").textContent = label
      drawHistoryPlan(
        canvas,
        model,
        state,
        side,
        frame,
        new Set(steps[selected].refs),
        color,
      )
    }
  }
  function invalidatePlans() {
    if (compare && !planFrame) planFrame = requestAnimationFrame(updatePlans)
  }
  const resize = compare ? new ResizeObserver(invalidatePlans) : null
  if (beforeCanvas) resize?.observe(beforeCanvas)

  function renderSteps() {
    if (picker) {
      picker.innerHTML = steps
        .slice()
        .reverse()
        .map(
          (step) =>
            '<option value="' +
            step.index +
            '">' +
            (step.index ? step.index + " · " : "") +
            escapeHtml(step.title) +
            "</option>",
        )
        .join("")
      return
    }
    const available = timeline ? steps : steps.slice().reverse()
    const visible = available.filter((step) =>
      [step.index, step.kind, step.title, step.summary, ...step.refs]
        .join(" ")
        .toLowerCase()
        .includes(query),
    )
    if (!list) return
    list.innerHTML = visible
      .map((step) => {
        const title = escapeHtml(step.title),
          summary = escapeHtml(step.summary),
          icon = glyph(step.icon)
        const item =
          'data-history-step="' + step.index + '" aria-pressed="false"'
        if (modal)
          return `<tr><td>${step.index || "–"}</td><td><button type="button" ${item}>${icon}<span>${title}</span></button></td>
        <td>${summary}</td><td class="history-marker"></td></tr>`
        return `<li><button type="button" class="history-step" ${item}>${icon}
        <span class="history-step-label"><strong>${title}</strong><small>${summary}</small></span><span class="history-marker"></span></button></li>`
      })
      .join("")
    if (modal) $(".history-no-results").hidden = Boolean(visible.length)
    renderIcons(list)
  }

  function markSteps() {
    if (picker) picker.value = String(selected)
    if (scrubber) {
      scrubber.max = String(steps.length - 1)
      scrubber.value = String(cursor)
      scrubber.disabled = steps.length < 2
      scrubber.setAttribute(
        "aria-valuetext",
        cursor + " of " + (steps.length - 1) + " · " + steps[cursor].title,
      )
      $<HTMLOutputElement>("#history-position").value =
        cursor + " of " + (steps.length - 1)
    }
    for (const button of host.querySelectorAll<HTMLButtonElement>(
      "[data-history-step]",
    )) {
      const index = Number(button.dataset.historyStep)
      const row = button.closest<HTMLElement>("tr,li")
      if (!row) continue
      button.setAttribute("aria-pressed", String(index === selected))
      row.dataset.stepStatus =
        index === cursor ? "current" : index > cursor ? "redo" : "past"
      requireElement(row, ".history-marker").textContent =
        index === cursor ? "Current" : index > cursor ? "Redo" : ""
    }
    if (timeline && list) {
      const selectedButton = list.querySelector('[aria-pressed="true"]')
      const rail = list.getBoundingClientRect(),
        item = selectedButton?.getBoundingClientRect()
      if (item && rail.width) {
        if (item.right > rail.right) list.scrollLeft += item.right - rail.right
        else if (item.left < rail.left) list.scrollLeft += item.left - rail.left
      }
    }
  }

  function renderDetail() {
    const step = steps[selected]
    const after = states[selected],
      before = states[Math.max(0, selected - 1)]
    if (!ref || !step.refs.includes(ref)) ref = step.refs[0] ?? null
    $("#history-detail-title").textContent = step.title
    $(".history-step-state").textContent =
      selected === cursor
        ? "Current state"
        : selected > cursor
          ? "Redo state"
          : "Earlier state"
    $(".history-step-state").hidden = timeline
    $(".history-ref-picker").hidden = step.refs.length < 2
    refPick.innerHTML = step.refs
      .map(
        (id) =>
          '<option value="' +
          escapeHtml(id) +
          '">' +
          escapeHtml(model.label(id)) +
          "</option>",
      )
      .join("")
    if (ref) refPick.value = ref
    refPick.disabled = editing
    if (ref) {
      const oldPose = before.poses[ref]
      const newPose = after.poses[ref]
      const visibleFields = timeline
        ? historyFields.filter(({ key }) => oldPose[key] !== newPose[key])
        : historyFields
      values.innerHTML =
        '<table class="history-difference"><thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>' +
        visibleFields
          .map(
            (field) =>
              '<tr><th scope="row">' +
              field.label +
              "</th><td>" +
              fieldValue(field, oldPose) +
              "</td><td" +
              (oldPose[field.key] !== newPose[field.key]
                ? ' class="history-changed"'
                : "") +
              ">" +
              fieldValue(field, newPose) +
              "</td></tr>",
          )
          .join("") +
        "</tbody></table>"
    } else {
      const hint =
        steps.length === 1
          ? "Move, rotate, or flip a component to record a step."
          : step.summary
      values.innerHTML = '<p class="history-empty">' + escapeHtml(hint) + "</p>"
    }
    values.hidden = editing
    form.hidden = !editing
    $(".history-inspect-actions").hidden = editing
    action("jump").hidden = timeline
    action("jump").disabled = selected === cursor
    action("edit").hidden = !ref
    action("revert").hidden = editing || !lastRevision
    invalidatePlans()
  }

  function sync(reason: PlacementChangeReason) {
    const next = model.historyStates(),
      index = model.historyCursor
    const changed = !sameHistory(states, next)
    if (!changed && cursor === index) return
    if (lastRevision && !sameHistory(next, lastRevision.after))
      lastRevision = null
    states = next
    cursor = index
    editing = false
    if (reason !== "history-edit") selected = cursor
    if (changed) {
      steps = states.map((state, i) =>
        describeStep(model, states[i - 1], state, i),
      )
      renderSteps()
    }
    const count = steps.length - 1
    $(".history-count").textContent = count + (count === 1 ? " step" : " steps")
    message.textContent = ""
    markSteps()
    renderDetail()
  }

  function inspect(index: number) {
    if (!steps[index]) return
    if (timeline && index !== cursor) {
      jump(index)
      return
    }
    selected = index
    editing = false
    ref = null
    message.textContent = ""
    markSteps()
    renderDetail()
  }
  function jump(index: number) {
    prepareChange()
    if (index === cursor || !model.replaceHistory(model.historyStates(), index))
      return
    afterChange()
    if (modal) close()
  }
  function edit() {
    if (!ref) return
    const pose = states[selected].poses[ref]
    for (const { key } of historyFields) editor[key].value = String(pose[key])
    editing = true
    message.textContent = ""
    renderDetail()
    editor.x.focus()
  }
  function cancelEdit() {
    editing = false
    message.textContent = ""
    renderDetail()
    action("edit").focus()
  }
  function open() {
    if (dialog) {
      if (!dialog.open) {
        dialog.showModal()
        search?.focus({ preventScroll: true })
      }
    } else host.hidden = false
    toggle.setAttribute("aria-expanded", "true")
    markSteps()
    invalidatePlans()
  }
  function close() {
    if (dialog) dialog.close()
    else host.hidden = true
    toggle.setAttribute("aria-expanded", "false")
    toggle.focus({ preventScroll: true })
  }
  function revertRevision() {
    const saved = lastRevision
    prepareChange()
    if (!saved || !sameHistory(model.historyStates(), saved.after)) return
    lastRevision = null
    model.replaceHistory(saved.before, cursor, "history-edit")
    afterChange()
    message.textContent = "History edit undone."
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault()
    const { x, y, rot, side } = editor
    if (!ref || (side.value !== "top" && side.value !== "bottom")) return
    const previous = states
    const rewritten = reviseHistoryPlacement(previous, selected, ref, {
      x: x.valueAsNumber,
      y: y.valueAsNumber,
      rot: rot.valueAsNumber,
      side: side.value,
    })
    if (!rewritten) {
      message.textContent = "Enter a different valid position, angle, or side."
      return
    }
    prepareChange()
    if (!sameHistory(model.historyStates(), previous)) return
    lastRevision = { before: previous, after: rewritten }
    model.replaceHistory(rewritten, cursor, "history-edit")
    afterChange()
    action(ref ? "edit" : "revert").focus({ preventScroll: true })
    message.textContent = "Step updated."
  })
  toggle.onclick = () =>
    (dialog ? dialog.open : !host.hidden) ? close() : open()
  dialog?.addEventListener("close", () =>
    toggle.setAttribute("aria-expanded", "false"),
  )
  host.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !editing) return
    event.preventDefault()
    cancelEdit()
  })
  host.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return
    const step = event.target.closest<HTMLElement>("[data-history-step]")
    if (step) {
      inspect(Number(step.dataset.historyStep))
      return
    }
    const target = event.target.closest<HTMLElement>("[data-history-action]")
    if (!target) return
    switch (target.dataset.historyAction) {
      case "close":
        close()
        break
      case "jump":
        jump(selected)
        break
      case "edit":
        edit()
        break
      case "cancel":
        cancelEdit()
        break
      case "revert":
        revertRevision()
        break
    }
  })
  refPick.onchange = () => {
    ref = refPick.value
    renderDetail()
  }
  if (picker) picker.onchange = () => inspect(Number(picker.value))
  if (scrubber) scrubber.oninput = () => inspect(Number(scrubber.value))
  if (search)
    search.oninput = () => {
      query = search.value.trim().toLowerCase()
      renderSteps()
      markSteps()
    }

  sync("load")
  return {
    sync,
    dispose() {
      resize?.disconnect()
      if (planFrame) cancelAnimationFrame(planFrame)
      if (dialog?.open) dialog.close()
      host.remove()
    },
  }
}

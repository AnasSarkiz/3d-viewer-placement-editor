import {
  angleDelta,
  footprintCorners,
  reviseHistoryPlacement,
} from "./placement-model.js"
import { renderIcons } from "./icons.js"
import { viewerMarkup, viewerSelector } from "./viewer-markup.js"

export const historyLayouts = {
  sidebar: "History sidebar",
  timeline: "History timeline",
  log: "History log",
  compare: "Before and after",
}

const fields = [
  { key: "x", label: "X position", unit: "mm" },
  { key: "y", label: "Y position", unit: "mm" },
  { key: "rot", label: "Rotation", unit: "°" },
  { key: "side", label: "Board side" },
]
const format = (n) => String(Number(n.toFixed(4))).replace("-", "−")
const signed = (n) => (n > 0 ? "+" : "") + format(n)
const face = (side) => (side === "top" ? "Top" : "Bottom")
const escapeHTML = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  )
const sameHistory = (a, b) =>
  a.length === b.length && a.every((state, index) => state === b[index])
const glyph = (name) => '<i data-icon="' + name + '"></i>'

function describeStep(model, before, after, index) {
  if (!before) {
    const authored =
      !after.$board &&
      !after.$groups?.length &&
      !after.$locked &&
      !after.$lastMovedGroup?.length &&
      model.parts.every(({ id }) =>
        fields.every(({ key }) => after[id][key] === model.original[id][key]),
      )
    return {
      index,
      title: authored ? "Original placement" : "Starting state",
      kind: "Start",
      icon: "circuit-board",
      summary: authored ? "Published PCB layout" : "First available state",
      refs: [],
    }
  }
  const refs = model.parts
    .filter(({ id }) =>
      fields.some(({ key }) => before[id][key] !== after[id][key]),
    )
    .map(({ id }) => id)
  if (!refs.length) {
    const previousBoard = before.$board ?? model.boardEdits.original,
      board = after.$board ?? model.boardEdits.original
    if (board !== previousBoard) {
      return {
        index,
        title: "Edit board geometry",
        kind: "Board",
        icon: "board-size",
        refs,
        summary: format(board.width) + " × " + format(board.height) + " mm",
      }
    }
    if (
      before.$locked !== after.$locked ||
      before.$groups !== after.$groups ||
      before.$lastMovedGroup !== after.$lastMovedGroup
    ) {
      const locking = before.$locked !== after.$locked
      return {
        index,
        title: locking ? "Change placement locks" : "Change component grouping",
        kind: locking ? "Lock" : "Group",
        icon: "component",
        summary: locking ? "Placement lock settings" : "Component membership",
        refs,
      }
    }
    return {
      index,
      title: "No placement change",
      kind: "Placement",
      icon: "component",
      summary: "Saved positions match the previous step",
      refs,
    }
  }

  const [id] = refs,
    old = before[id],
    next = after[id]
  const moves = refs.some(
    (ref) => before[ref].x !== after[ref].x || before[ref].y !== after[ref].y,
  )
  const rotates = refs.some((ref) => before[ref].rot !== after[ref].rot)
  const flips = refs.some((ref) => before[ref].side !== after[ref].side)
  const kinds = Number(moves) + Number(rotates) + Number(flips)
  const kind =
    kinds > 1 ? "Transform" : moves ? "Move" : rotates ? "Rotate" : "Flip"
  const icon = {
    Move: "move",
    Rotate: "rotate-cw",
    Flip: "flip-vertical-2",
    Transform: "component",
  }[kind]
  const target =
    refs.length === 1 ? model.label(id) : refs.length + " components"
  const changes = []
  if (old.x !== next.x) changes.push("X " + signed(next.x - old.x) + " mm")
  if (old.y !== next.y) changes.push("Y " + signed(next.y - old.y) + " mm")
  if (old.rot !== next.rot)
    changes.push(signed(angleDelta(old.rot, next.rot)) + "°")
  if (old.side !== next.side)
    changes.push(face(old.side) + " to " + face(next.side))
  return {
    index,
    title: kind + " " + target,
    kind,
    icon,
    summary:
      refs.length === 1
        ? changes.join(" · ")
        : refs
            .slice(0, 2)
            .map((id) => model.label(id))
            .join(", ") + (refs.length > 2 ? " +" + (refs.length - 2) : ""),
    refs,
  }
}

function fieldValue(field, pose) {
  if (field.key === "side") return face(pose.side)
  return format(pose[field.key]) + (field.unit === "°" ? "°" : " " + field.unit)
}

function drawPlan(canvas, model, snapshot, view, boardFrame, active, accent) {
  const { width, height } = canvas.getBoundingClientRect()
  if (!width || !height) return
  const density = Math.min(devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * density)
  canvas.height = Math.round(height * density)
  const ctx = canvas.getContext("2d")
  ctx.setTransform(density, 0, 0, density, 0, 0)
  const board = snapshot.$board ?? model.boardEdits.original
  const { center } = boardFrame
  const scale = Math.max(
    0.01,
    Math.min(
      (width - 28) / boardFrame.width,
      (height - 28) / boardFrame.height,
    ),
  )
  const xy = ({ x, y }) => [
    width / 2 + (x - center.x) * scale * (view === "bottom" ? -1 : 1),
    height / 2 - (y - center.y) * scale,
  ]
  function polygon(points, fill, stroke) {
    if (!points.length) return
    ctx.beginPath()
    ctx.moveTo(...xy(points[0]))
    for (const point of points.slice(1)) ctx.lineTo(...xy(point))
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
  polygon(board.outline, "#185448", "#123f36")
  for (const part of model.parts) {
    const pose = snapshot[part.id]
    if (pose.side !== view || active.has(part.id)) continue
    polygon(footprintCorners(part, pose), "#719285", "#416d60")
  }
  for (const hole of Object.values(board.holes)) {
    ctx.beginPath()
    ctx.arc(
      ...xy(hole),
      Math.max(0.5, (hole.outer * scale) / 2),
      0,
      2 * Math.PI,
    )
    ctx.fillStyle = "#b3a16b"
    ctx.fill()
    ctx.beginPath()
    ctx.arc(
      ...xy(hole),
      Math.max(0.5, (hole.drill * scale) / 2),
      0,
      2 * Math.PI,
    )
    ctx.fillStyle = "#eef2f5"
    ctx.fill()
  }
  for (const part of model.parts) {
    const pose = snapshot[part.id]
    if (pose.side !== view || !active.has(part.id)) continue
    polygon(footprintCorners(part, pose), accent, "#f8fcfc")
    ctx.beginPath()
    ctx.arc(...xy(pose), 2, 0, 2 * Math.PI)
    ctx.fillStyle = "#163238"
    ctx.fill()
  }
}

export function mountPlacementHistory(
  root,
  model,
  layout,
  { identifier, prepareChange, afterChange },
) {
  const dock = root.querySelector(".history-workspace")
  const toggle = root.querySelector(viewerSelector("#show-placement-history"))
  const modal = layout === "log"
  const timeline = layout === "timeline"
  const compare = layout === "compare"
  const host = document.createElement(modal ? "dialog" : "aside")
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
  const $ = (selector) => host.querySelector(viewerSelector(selector))
  const action = (name) => $('[data-history-action="' + name + '"]')
  const list = $(modal ? ".history-table tbody" : ".history-steps")
  const form = $(".history-form"),
    values = $(".history-values"),
    refPick = $("#history-ref-picker")
  const scrubber = $("#history-scrubber"),
    picker = $("#history-step-picker"),
    search = $(".history-search input")
  const beforeCanvas = $("#history-before-plan"),
    afterCanvas = $("#history-after-plan")
  const message = $(".history-message")

  let states = [],
    steps = [],
    cursor = -1,
    selected = 0
  let editing = false,
    ref = null,
    query = "",
    lastRevision = null
  let planFrame = 0

  function updatePlans() {
    planFrame = 0
    if (!compare || host.hidden) return
    const before = states[Math.max(0, selected - 1)],
      after = states[selected]
    const base = model.boardEdits.original,
      left = before.$board ?? base,
      right = after.$board ?? base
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
    const leftSide = before[ref]?.side ?? "top",
      rightSide = after[ref]?.side ?? "top"
    for (const [canvas, caption, state, side, color] of [
      [beforeCanvas, "Before", before, leftSide, "#f2c782"],
      [afterCanvas, "After", after, rightSide, "#8fd3f6"],
    ]) {
      const label = caption + " · " + face(side)
      canvas.setAttribute(
        "aria-label",
        label + (ref ? ", " + model.label(ref) : ""),
      )
      $("#history-" + caption.toLowerCase() + "-caption").textContent = label
      drawPlan(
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
  resize?.observe(beforeCanvas)

  function renderSteps() {
    if (compare) {
      picker.innerHTML = steps
        .slice()
        .reverse()
        .map(
          (step) =>
            '<option value="' +
            step.index +
            '">' +
            (step.index ? step.index + " · " : "") +
            escapeHTML(step.title) +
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
    list.innerHTML = visible
      .map((step) => {
        const title = escapeHTML(step.title),
          summary = escapeHTML(step.summary),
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
      $("#history-position").value = cursor + " of " + (steps.length - 1)
    }
    for (const button of host.querySelectorAll("[data-history-step]")) {
      const index = Number(button.dataset.historyStep)
      const row = button.closest("tr,li")
      button.setAttribute("aria-pressed", String(index === selected))
      row.dataset.stepStatus =
        index === cursor ? "current" : index > cursor ? "redo" : "past"
      row.querySelector(".history-marker").textContent =
        index === cursor ? "Current" : index > cursor ? "Redo" : ""
    }
    if (timeline) {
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
    if (!step.refs.includes(ref)) ref = step.refs[0] ?? null
    $("#history-detail-title").textContent = step.title
    $(".history-step-state").textContent =
      selected === cursor
        ? "Current state"
        : selected > cursor
          ? "Redo state"
          : "Earlier state"
    $(".history-step-state").hidden = timeline
    refPick.parentElement.hidden = step.refs.length < 2
    refPick.innerHTML = step.refs
      .map(
        (id) =>
          '<option value="' +
          escapeHTML(id) +
          '">' +
          escapeHTML(model.label(id)) +
          "</option>",
      )
      .join("")
    if (ref) refPick.value = ref
    refPick.disabled = editing
    if (ref) {
      const visibleFields = timeline
        ? fields.filter(({ key }) => before[ref][key] !== after[ref][key])
        : fields
      values.innerHTML =
        '<table class="history-difference"><thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>' +
        visibleFields
          .map(
            (field) =>
              '<tr><th scope="row">' +
              field.label +
              "</th><td>" +
              fieldValue(field, before[ref]) +
              "</td><td" +
              (before[ref][field.key] !== after[ref][field.key]
                ? ' class="history-changed"'
                : "") +
              ">" +
              fieldValue(field, after[ref]) +
              "</td></tr>",
          )
          .join("") +
        "</tbody></table>"
    } else {
      const hint =
        steps.length === 1
          ? "Move, rotate, or flip a component to record a step."
          : step.summary
      values.innerHTML = '<p class="history-empty">' + escapeHTML(hint) + "</p>"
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

  function sync(reason) {
    const next = model.historyStates(),
      index = model.past.length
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

  function inspect(index) {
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
  function jump(index) {
    prepareChange()
    if (index === cursor || !model.replaceHistory(model.historyStates(), index))
      return
    afterChange()
    if (modal) close()
  }
  function edit() {
    if (!ref) return
    const pose = states[selected][ref]
    for (const { key } of fields)
      form.elements.namedItem(key).value = String(pose[key])
    editing = true
    message.textContent = ""
    renderDetail()
    form.elements.namedItem("x").focus()
  }
  function cancelEdit() {
    editing = false
    message.textContent = ""
    renderDetail()
    action("edit").focus()
  }
  function open() {
    if (modal) {
      if (!host.open) {
        host.showModal()
        search.focus({ preventScroll: true })
      }
    } else host.hidden = false
    toggle.setAttribute("aria-expanded", "true")
    markSteps()
    invalidatePlans()
  }
  function close() {
    if (modal) host.close()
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
    const { x, y, rot, side } = form.elements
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
  toggle.onclick = () => ((modal ? host.open : !host.hidden) ? close() : open())
  host.addEventListener("close", () =>
    toggle.setAttribute("aria-expanded", "false"),
  )
  host.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !editing) return
    event.preventDefault()
    cancelEdit()
  })
  host.addEventListener("click", (event) => {
    const step = event.target.closest("[data-history-step]")
    if (step) {
      inspect(Number(step.dataset.historyStep))
      return
    }
    const target = event.target.closest("[data-history-action]")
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
      if (modal && host.open) host.close()
      host.remove()
    },
  }
}

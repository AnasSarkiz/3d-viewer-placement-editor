import { footprintCorners } from "./placement-model.js"

const radians = Math.PI / 180
const actions = [
  ["absolute", "Absolute position", 1],
  ["offset", "Move exactly", 1],
  ["relative", "Position relative to…", 1],
  ["align", "Align footprints", 2],
  ["distribute", "Distribute footprints", 3],
  ["swap", "Swap placements", 2],
  ["pack", "Pack footprints", 2],
]

function number(value, label) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(Math.round(value * 1e6))
  ) {
    throw new Error("Enter a valid " + label + ".")
  }
  return value
}

function boardPoint(model, reference) {
  if (reference === "origin") return { x: 0, y: 0 }
  if (typeof reference === "string" && Object.hasOwn(model.poses, reference))
    return model.poses[reference]
  if (!reference || typeof reference !== "object")
    throw new Error("Choose a reference point.")
  return {
    x: number(reference.x, "reference X"),
    y: number(reference.y, "reference Y"),
  }
}

function footprintBounds(part, pose) {
  const corners = footprintCorners(part, pose)
  const xs = corners.map((p) => p.x),
    ys = corners.map((p) => p.y)
  const left = Math.min(...xs),
    right = Math.max(...xs),
    bottom = Math.min(...ys),
    top = Math.max(...ys)
  return {
    id: part.id,
    left,
    right,
    top,
    bottom,
    centerX: (left + right) / 2,
    centerY: (bottom + top) / 2,
    w: right - left,
    h: top - bottom,
  }
}

// Plan every target before touching history so invalid geometry cannot leave a partial edit.
export function planPlacementTool(model, action, options = {}) {
  const ids = model.selected
  const command = actions.find(([key]) => key === action)
  if (!command || action === "absolute")
    throw new Error("Choose a placement operation.")
  if (ids.length < command[2])
    throw new Error("Select at least " + command[2] + " component(s).")
  if (model.hasLockedSelection)
    throw new Error("Unlock the selected components before moving them.")
  if (model.gesture) throw new Error("Finish the current move first.")
  const center = model.center(),
    targets = new Map()
  const offset = (id, dx, dy) => {
    const p = model.poses[id]
    targets.set(id, { ...p, x: p.x + dx, y: p.y + dy })
  }
  if (action === "offset" || action === "relative") {
    let dx, dy
    if (
      options.coordinates &&
      !["cartesian", "polar"].includes(options.coordinates)
    )
      throw new Error("Choose Cartesian or polar coordinates.")
    if (options.coordinates === "polar") {
      const d = number(options.distance, "distance"),
        a = number(options.bearing, "bearing") * radians
      if (d < 0) throw new Error("Distance must be zero or greater.")
      dx = d * Math.cos(a)
      dy = d * Math.sin(a)
    } else {
      dx = number(options.x ?? 0, "X offset")
      dy = number(options.y ?? 0, "Y offset")
    }
    const angle = number(options.degrees ?? 0, "angle")
    let pivot =
      options.pivot == null || options.pivot === "center"
        ? center
        : boardPoint(model, options.pivot)
    if (action === "relative") {
      if (ids.includes(options.reference))
        throw new Error("Choose a reference outside the moving selection.")
      const reference = boardPoint(model, options.reference)
      pivot =
        !options.movingPoint || options.movingPoint === "center"
          ? center
          : boardPoint(model, options.movingPoint)
      dx += reference.x - pivot.x
      dy += reference.y - pivot.y
    }
    for (const id of ids)
      targets.set(id, model.rigidMove(model.poses[id], pivot, dx, dy, angle))
  } else if (action === "swap") {
    ids.forEach((id, index) =>
      targets.set(id, model.poses[ids[(index + 1) % ids.length]]),
    )
  } else {
    const byId = new Map(model.parts.map((p) => [p.id, p]))
    const boxes = ids.map((id) =>
      footprintBounds(byId.get(id), model.poses[id]),
    )
    if (action === "align") {
      const edge = options.edge
      if (
        !["left", "centerX", "right", "top", "centerY", "bottom"].includes(edge)
      )
        throw new Error("Choose an alignment.")
      const horizontal = ["left", "centerX", "right"].includes(edge)
      let reference
      if (options.anchor && options.anchor !== "outer") {
        reference = boxes.find((b) => b.id === options.anchor)
        if (!reference) throw new Error("Choose an anchor in the selection.")
      } else {
        const key =
          edge === "centerX" ? "left" : edge === "centerY" ? "top" : edge
        const direction = key === "right" || key === "top" ? 1 : -1
        reference = boxes.reduce((a, b) =>
          direction * b[key] > direction * a[key] ? b : a,
        )
      }
      for (const box of boxes) {
        const d = reference[edge] - box[edge]
        offset(box.id, horizontal ? d : 0, horizontal ? 0 : d)
      }
    } else if (action === "distribute") {
      if (
        !["x", "y"].includes(options.axis) ||
        !["centers", "gaps"].includes(options.spacing)
      )
        throw new Error("Choose a distribution axis and spacing.")
      const horizontal = options.axis === "x"
      const [mid, low, high, size] = horizontal
        ? ["centerX", "left", "right", "w"]
        : ["centerY", "bottom", "top", "h"]
      boxes.sort((a, b) => a[mid] - b[mid])
      const first = boxes[0],
        last = boxes.at(-1),
        interior = boxes.slice(1, -1)
      const step = (last[mid] - first[mid]) / (boxes.length - 1)
      const gap =
        (last[low] -
          first[high] -
          interior.reduce((sum, b) => sum + b[size], 0)) /
        (boxes.length - 1)
      let cursor = first[high] + gap
      interior.forEach((box, i) => {
        const d =
          options.spacing === "gaps"
            ? cursor - box[low]
            : first[mid] + (i + 1) * step - box[mid]
        offset(box.id, horizontal ? d : 0, horizontal ? 0 : d)
        cursor += box[size] + gap
      })
    } else {
      const gap = number(options.gap ?? 0.5, "packing clearance")
      if (gap < 0) throw new Error("Clearance must be zero or greater.")
      boxes.sort((a, b) => b.h - a.h || b.w - a.w)
      const rowWidth = Math.max(
        ...boxes.map((b) => b.w),
        Math.sqrt(boxes.reduce((s, b) => s + (b.w + gap) * (b.h + gap), 0)),
      )
      let x = 0,
        y = 0,
        rowHeight = 0
      for (const box of boxes) {
        if (x > 0 && x + box.w > rowWidth) {
          x = 0
          y += rowHeight + gap
          rowHeight = 0
        }
        offset(box.id, x - box.left, y - box.bottom)
        x += box.w + gap
        rowHeight = Math.max(rowHeight, box.h)
      }
      const packed = model.center(Object.fromEntries(targets), ids)
      for (const p of targets.values()) {
        p.x += center.x - packed.x
        p.y += center.y - packed.y
      }
    }
  }
  for (const p of targets.values()) {
    number(p.x, "target X")
    number(p.y, "target Y")
    number(p.rot, "target angle")
  }
  return targets
}

export function applyPlacementTool(model, action, options = {}) {
  const targets = planPlacementTool(model, action, options)
  model.transform((p, _, id) => targets.get(id) ?? p)
}

export function mountPlacementTools(
  body,
  model,
  { initial = "absolute", onApply, pickPoint, onCommand } = {},
) {
  const absolute = body.querySelector("#transform-form")
  const form = document.createElement("form")
  const picker = document.createElement("label")
  picker.className = "key-row snap-setting"
  picker.style.cssText = "margin:0 0 12px;padding:0;border:0"
  picker.append("Operation")
  const command = document.createElement("select")
  command.id = "placement-action"
  const interactiveCommands = [
    ["reference", "Move with reference", 1],
    ["individual", "Move individually", 2],
    ["packMove", "Pack and move", 2],
  ]
  for (const [value, caption, count] of onCommand
    ? [...actions, ...interactiveCommands]
    : actions) {
    const option = new Option(caption, value)
    option.disabled = model.selected.length < count
    command.add(option)
  }
  picker.append(command)
  absolute.before(picker)
  absolute.after(form)
  const node = (tag, parent, text, className) => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (text != null) el.textContent = text
    parent.append(el)
    return el
  }
  const select = (label, id, choices) => {
    const row = node("label", form, label, "key-row snap-setting")
    const el = node("select", row)
    el.id = id
    for (const [key, title] of choices) el.add(new Option(title, key))
    return el
  }
  const input = (parent, caption, id, value) => {
    const label = node("label", parent)
    const name = node("span", label, caption)
    const field = node("input", label, null, "number-field")
    Object.assign(field, {
      id,
      type: "number",
      step: "any",
      required: true,
      value,
    })
    return { field, name }
  }
  function referenceControl(caption, prefix, choices, initialPoint) {
    const ref = select(caption, "layout-" + prefix, choices)
    const row = node("div", form, null, "fields")
    const x = input(row, "Point X (mm)", prefix + "-x", initialPoint.x).field
    const y = input(row, "Point Y (mm)", prefix + "-y", initialPoint.y).field
    if (pickPoint) {
      const button = node("button", row, "Pick on board", "quiet")
      button.type = "button"
      button.onclick = () =>
        pickPoint((point) => {
          x.value = point.x
          y.value = point.y
        })
    }
    const update = () => {
      row.hidden = ref.value !== "point"
      x.disabled = y.disabled = row.hidden
    }
    ref.onchange = update
    update()
    return () =>
      ref.value === "point"
        ? { x: x.valueAsNumber, y: y.valueAsNumber }
        : ref.value
  }
  function render() {
    const action = command.value
    absolute.hidden = action !== "absolute"
    form.hidden = !absolute.hidden
    if (form.hidden) return
    form.replaceChildren()
    let read
    if (action === "offset" || action === "relative") {
      let fixedReference, movingReference
      if (action === "relative") {
        const others = model.parts.filter((p) => !model.selected.includes(p.id))
        movingReference = referenceControl(
          "Point on selection",
          "moving-point",
          [
            ["center", "Selection center"],
            ["point", "Board point"],
            ...model.selected.map((id) => [id, id]),
          ],
          model.center(),
        )
        fixedReference = referenceControl(
          "Fixed reference",
          "reference",
          [
            ["origin", "Board origin"],
            ["point", "Board point"],
            ...others.map((p) => [p.id, p.id]),
          ],
          { x: 0, y: 0 },
        )
      }
      const coordinates = select("Offset coordinates", "offset-coordinates", [
        ["cartesian", "Cartesian"],
        ["polar", "Polar"],
      ])
      const row = node("div", form, null, "fields")
      const a = input(row, "ΔX (mm)", "offset-x", 0),
        b = input(row, "ΔY (mm)", "offset-y", 0)
      const degrees = input(row, "Δ rotation (°)", "offset-rotation", 0).field
      const pivot =
        action === "offset"
          ? referenceControl(
              "Rotate around",
              "pivot",
              [
                ["center", "Selection center"],
                ["origin", "Board origin"],
                ["point", "Board point"],
                ...model.selected.map((id) => [id, id]),
              ],
              model.center(),
            )
          : null
      coordinates.onchange = () => {
        const polar = coordinates.value === "polar",
          x = a.field.valueAsNumber,
          y = b.field.valueAsNumber
        a.name.textContent = polar ? "Distance (mm)" : "ΔX (mm)"
        b.name.textContent = polar ? "Bearing (°)" : "ΔY (mm)"
        if (polar) a.field.min = "0"
        else a.field.removeAttribute("min")
        if (Number.isFinite(x) && Number.isFinite(y)) {
          a.field.value = Number(
            (polar ? Math.hypot(x, y) : x * Math.cos(y * radians)).toFixed(6),
          )
          b.field.value = Number(
            (polar
              ? Math.atan2(y, x) / radians
              : x * Math.sin(y * radians)
            ).toFixed(6),
          )
        }
      }
      read = () => ({
        coordinates: coordinates.value,
        x: a.field.valueAsNumber,
        y: b.field.valueAsNumber,
        distance: a.field.valueAsNumber,
        bearing: b.field.valueAsNumber,
        degrees: degrees.valueAsNumber,
        reference: fixedReference?.(),
        movingPoint: movingReference?.(),
        pivot: pivot?.(),
      })
    } else if (action === "align") {
      const edge = select("Align by", "layout-edge", [
        ["left", "Left edge"],
        ["centerX", "Horizontal center"],
        ["right", "Right edge"],
        ["top", "Top edge"],
        ["centerY", "Vertical center"],
        ["bottom", "Bottom edge"],
      ])
      const anchor = select("Align to", "layout-anchor", [
        ["outer", "Outermost component"],
        ...model.selected.map((id) => [id, id]),
      ])
      read = () => ({ edge: edge.value, anchor: anchor.value })
    } else if (action === "distribute") {
      const axis = select("Direction", "layout-axis", [
        ["x", "Horizontal"],
        ["y", "Vertical"],
      ])
      const spacing = select("Spacing", "layout-spacing", [
        ["centers", "Equal center spacing"],
        ["gaps", "Equal gaps"],
      ])
      read = () => ({ axis: axis.value, spacing: spacing.value })
    } else if (action === "pack" || action === "packMove") {
      const row = node("div", form, null, "fields"),
        gap = input(row, "Footprint gap (mm)", "pack-gap", 0.5).field
      gap.min = "0"
      read = () => ({ gap: gap.valueAsNumber })
    } else if (action === "swap") {
      node(
        "p",
        form,
        "Cycle positions, angles and board sides in selection order.",
        "muted",
      )
      read = () => ({})
    } else {
      read = () => ({})
    }
    const error = node("p", form, null, "muted")
    error.hidden = true
    error.setAttribute("role", "alert")
    const footer = node("div", form, null, "dialog-footer")
    footer.style.justifyContent = "flex-end"
    const interactive = interactiveCommands.some(([key]) => action === key)
    node(
      "button",
      footer,
      interactive ? "Start placement" : "Apply to preview",
      "primary",
    ).type = "submit"
    form.onsubmit = (e) => {
      e.preventDefault()
      try {
        const options = read()
        if (interactive) {
          onCommand(action, options)
          return
        }
        applyPlacementTool(model, action, options)
      } catch (exception) {
        error.hidden = false
        error.textContent = exception.message
        return
      }
      onApply?.(action)
    }
  }
  const selected = [...command.options].find(
    (o) => o.value === initial && !o.disabled,
  )
  command.value = selected?.value ?? "absolute"
  command.onchange = render
  render()
}

// Stage mechanical proposals over the existing native mesh. The same absolute
// board-space snapshot feeds the overlay, edge checks, history and AI prompt.
import { footprintCrossesEdge } from "./board-boundary.js"
import {
  bounds,
  controlOutline,
  dragBounds,
  moveWaypoint,
  sameOutline,
  transformOutline,
} from "./board-outline.js"
import { OutlineOverlay } from "./outline-overlay.js"
import { createBoardSurface } from "./board-surface.js"

const rounded = (n) => Math.round(n * 1e6) / 1e6 || 0
const equals = (a, b) => Math.abs(a - b) < 1e-6
const polar = Array.from({ length: 48 }, (_, i) => [
  Math.cos((i * Math.PI) / 24),
  Math.sin((i * Math.PI) / 24),
])
const sameHole = (a, b) =>
  ["x", "y", "drill", "outer"].every((k) => equals(a[k], b[k]))
function circle(hole, diameter = hole.outer) {
  return polar.map(([x, y]) => ({
    x: hole.x + (x * diameter) / 2,
    y: hole.y + (y * diameter) / 2,
  }))
}
function numeric(value, label, positive = false) {
  if (
    !Number.isFinite(value) ||
    !Number.isSafeInteger(Math.round(value * 1e6)) ||
    (positive && rounded(value) <= 0)
  )
    throw Error(
      label +
        " must be a " +
        (positive ? "positive " : "") +
        "finite number in mm.",
    )
  return rounded(value)
}
const numberText = (n) => String(rounded(n))
const pointText = (p) => "(" + numberText(p.x) + ", " + numberText(p.y) + ")"

export class BoardEdits {
  constructor(circuit, board = circuit.find((e) => e.type === "pcb_board")) {
    this.board = board
    if (!this.board) throw Error("A PCB board is required.")
    const parts = new Map(
      circuit
        .filter((e) => e.type === "pcb_component")
        .map((p) => [p.pcb_component_id, p]),
    )
    const source = new Map(
      circuit
        .filter((e) => e.type === "source_component")
        .map((p) => [p.source_component_id, p]),
    )
    this.mounts = new Map()
    const holes = {}
    for (const el of circuit) {
      if (
        el.type !== "pcb_plated_hole" ||
        !el.hole_diameter ||
        !el.outer_diameter
      )
        continue
      const part = parts.get(el.pcb_component_id),
        component = source.get(part?.source_component_id)
      // Connector shell tabs and locating pins move with their connector.
      if (!/^MH\d+$/i.test(component?.name ?? "") || !part.do_not_place)
        continue
      const ref = component.name
      holes[ref] = Object.freeze({
        x: el.x,
        y: el.y,
        drill: el.hole_diameter,
        outer: el.outer_diameter,
      })
      this.mounts.set(ref, {
        id: el.pcb_plated_hole_id,
        component: part.pcb_component_id,
        source: component.source_component_id,
      })
    }
    const { points, groups } = controlOutline(this.board)
    this.perimeter = points
    this.waypoints = groups
    this.original = Object.freeze({
      ...bounds(points),
      outline: points,
      holes: Object.freeze(holes),
    })
    this.known = new WeakSet([this.original])
    this.editing = false
    this.target = null
    this.drag = null
    this.hot = null
    this.frame = 0
    this.sync(this.original)
  }
  normalize(raw) {
    if (raw == null) return this.original
    if (this.known.has(raw)) return raw
    if (typeof raw !== "object" || Array.isArray(raw))
      throw Error("Invalid board geometry.")
    const original = this.original
    const originalOrValue = (n, old, label, positive = false) => {
      const v = numeric(n, label, positive)
      return equals(v, old) ? old : v
    }
    const width = originalOrValue(
      raw.width,
      original.width,
      "Board width",
      true,
    )
    const height = originalOrValue(
      raw.height,
      original.height,
      "Board height",
      true,
    )
    const points = raw.outline ?? this.perimeter
    if (
      !Array.isArray(points) ||
      points.length !== this.perimeter.length ||
      !points.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
    )
      throw Error("Invalid board outline points.")
    const current = bounds(points),
      center = raw.center ?? current.center
    if (
      !current.width ||
      !current.height ||
      !Number.isFinite(center.x) ||
      !Number.isFinite(center.y)
    )
      throw Error("Invalid board outline bounds.")
    const nextPoints = transformOutline(points, current, {
      width,
      height,
      center,
    })
    const outline = sameOutline(nextPoints, this.perimeter)
      ? this.perimeter
      : nextPoints
    const holes = {}
    if (!raw.holes || typeof raw.holes !== "object")
      throw Error("Mounting-hole positions are missing.")
    for (const ref of this.mounts.keys()) {
      const old = original.holes[ref],
        h = raw.holes[ref]
      if (!h) throw Error("Missing mounting hole " + ref + ".")
      const next = {
        x: originalOrValue(h.x, old.x, ref + " X"),
        y: originalOrValue(h.y, old.y, ref + " Y"),
        drill: originalOrValue(
          h.drill ?? old.drill,
          old.drill,
          ref + " drill",
          true,
        ),
        outer: originalOrValue(
          h.outer ?? old.outer,
          old.outer,
          ref + " pad",
          true,
        ),
      }
      if (next.outer < next.drill)
        throw Error(ref + " pad diameter must be at least its drill diameter.")
      holes[ref] = sameHole(old, next) ? old : next
    }
    if (
      outline === this.perimeter &&
      [...this.mounts.keys()].every((ref) => holes[ref] === original.holes[ref])
    )
      return original
    const state = { ...bounds(outline), outline, holes }
    this.known.add(state)
    return state
  }
  sync(snapshot) {
    if (this.state === snapshot) return
    this.state = snapshot ?? this.original
    const { width, height, center, outline } = this.state
    this.resized = outline !== this.perimeter
    if (!this.boundary || this.boundary.outline !== outline)
      this.boundary = this.resized
        ? { ...this.board, width, height, center, outline }
        : this.board
    this.surface?.update(this.resized ? outline : null)
    this.changedHoles = [...this.mounts.keys()].filter(
      (ref) => !sameHole(this.state.holes[ref], this.original.holes[ref]),
    )
    this.outside = new Set(
      [...this.mounts.keys()].filter((ref) =>
        footprintCrossesEdge(circle(this.state.holes[ref]), this.boundary),
      ),
    )
    this.changedCount = this.changedHoles.length + Number(this.resized)
    this.invalidate()
  }
  prompt() {
    if (!this.changedCount) return ""
    const lines = [
      "Stage the following mechanical changes on " +
        (this.board.pcb_board_id ?? "the PCB") +
        " in board-space millimetres.",
    ]
    if (this.resized) {
      const from = this.original,
        to = this.state
      lines.push(
        "Set the board outline to " +
          numberText(to.width) +
          " × " +
          numberText(to.height) +
          " mm, with bounding-box center " +
          pointText(to.center) +
          " mm.",
      )
      if (sameOutline(to.outline, transformOutline(from.outline, from, to))) {
        lines.push(
          "For each original outline vertex, subtract the original center " +
            pointText(from.center) +
            ", scale X by " +
            numberText(to.width / from.width) +
            " and Y by " +
            numberText(to.height / from.height) +
            ", then add " +
            pointText(to.center) +
            " mm. Preserve the authored chamfers and fillets.",
        )
      } else {
        lines.push(
          "Use this closed perimeter in board-space XY, in order (mm): " +
            to.outline.map(pointText).join(", ") +
            ".",
        )
      }
      lines.push(
        "Keep footprints, mounting-hole centers and diameters at their authored values unless separately specified.",
      )
    }
    for (const ref of this.changedHoles) {
      const old = this.original.holes[ref],
        h = this.state.holes[ref],
        ids = this.mounts.get(ref)
      lines.push(
        ref +
          " (" +
          ids.id +
          ", " +
          ids.component +
          ", " +
          ids.source +
          "): set the plated mounting hole center from " +
          pointText(old) +
          " to " +
          pointText(h) +
          " mm, finished drill diameter " +
          numberText(h.drill) +
          " mm, outer pad diameter " +
          numberText(h.outer) +
          " mm. Apply the center to the owning mechanical footprint so the pad and drill move together on all layers.",
      )
    }
    return lines.join("\n")
  }
  attach(native, gestures, callbacks = {}) {
    this.native = native
    this.gestures = gestures
    this.cb = callbacks
    const overlay = (this.overlay = document.createElement("canvas")),
      host = native.canvas.parentElement
    overlay.setAttribute("aria-hidden", "true")
    overlay.dataset.boardProposals = ""
    overlay.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3"
    host.append(overlay)
    this.ctx = overlay.getContext("2d")
    this.controls = new OutlineOverlay(host, this.waypoints)
    this.surface = createBoardSurface(
      native,
      this.original,
      this.perimeter,
      this.board.thickness || 1.6,
    )
    this.surface.update(this.resized ? this.state.outline : null)
    const events = new AbortController()
    this.events = events
    const opts = { capture: true, passive: false, signal: events.signal }
    host.addEventListener("pointerdown", (e) => this.down(e), opts)
    window.addEventListener("pointermove", (e) => this.move(e), opts)
    window.addEventListener("pointerup", (e) => this.up(e), opts)
    window.addEventListener(
      "mouseup",
      (e) => {
        if (this.drag && !this.drag.touch && e.button === 0) this.up(e)
      },
      opts,
    )
    window.addEventListener(
      "pointercancel",
      (e) => {
        if (this.drag?.pointer === e.pointerId) this.cancelDrag()
      },
      opts,
    )
    native.canvas.addEventListener(
      "lostpointercapture",
      (e) => {
        if (this.drag?.pointer === e.pointerId) this.cancelDrag()
      },
      opts,
    )
    native.canvas.addEventListener(
      "pointerleave",
      () => {
        if (!this.drag) this.setHot(null)
      },
      { signal: events.signal },
    )
    window.addEventListener("blur", () => this.cancelDrag(), {
      signal: events.signal,
    })
    this.cameraChange = () => this.invalidate()
    native.controls.addEventListener("change", this.cameraChange)
    this.resize = new ResizeObserver(() => {
      this.checkHandleVisibility = this.editing && this.target === "board"
      this.invalidate()
    })
    this.resize.observe(native.canvas)
    this.invalidate()
    return this
  }
  dispose() {
    this.cancelDrag()
    this.events?.abort()
    this.resize?.disconnect()
    this.native?.controls.removeEventListener("change", this.cameraChange)
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.overlay?.remove()
    this.overlay = null
    this.controls?.svg.remove()
    this.surface?.dispose()
  }
  emit(snapshot) {
    const state = this.normalize(snapshot)
    if (this.cb?.onPreview) this.cb.onPreview(state)
    else this.sync(state)
  }
  enter(target = "board") {
    const changed = !this.editing || target !== this.target
    this.editing = true
    this.target = target
    if (changed) this.cb?.onModeChange?.(true)
    this.invalidate()
    if (changed && target === "board") this.checkHandleVisibility = true
    if (changed && this.gestures && !this.canEditInView()) {
      this.native.setProjection("orthographic")
      this.gestures.setView(
        this.gestures.visibleSide() === "top" ? "Top" : "Bottom",
      )
    }
    this.native?.canvas.focus({ preventScroll: true })
  }
  exit() {
    if (this.drag) {
      this.cancelDrag()
      return true
    }
    if (!this.editing) return false
    this.editing = false
    this.target = null
    this.setHot(null)
    this.controls?.show(false)
    this.cb?.onModeChange?.(false)
    this.invalidate()
    return true
  }
  cancelDrag() {
    if (!this.drag) return
    const { before, pointer, moved } = this.drag
    this.drag = null
    this.release(pointer)
    if (moved) {
      if (this.cb?.onCancel) this.cb.onCancel()
      else this.sync(before)
    }
    this.invalidate()
  }
  release(id) {
    const c = this.native.canvas
    if (c.hasPointerCapture(id)) c.releasePointerCapture(id)
  }
  z() {
    return (
      (this.gestures.visibleSide() === "top" ? 1 : -1) *
      ((this.board.thickness || 1.6) / 2 + 0.06)
    )
  }
  world(e, z = this.z()) {
    return this.gestures.plane(this.gestures.point(e), z)
  }
  setHot(item) {
    if (this.hot === item) return
    this.hot = item
    const canvas = this.native.canvas
    canvas.toggleAttribute("data-outline-cursor", Boolean(item))
    if (item) canvas.style.setProperty("--outline-cursor", item.cursor)
    this.invalidate()
  }
  holeAt(world) {
    for (const state of [this.state, this.original]) {
      for (const [ref, h] of Object.entries(state.holes)) {
        if (Math.hypot(world.x - h.x, world.y - h.y) <= h.outer / 2) return ref
      }
    }
    return null
  }
  down(e) {
    if (e.target !== this.native.canvas) return
    if (this.drag) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    if (e.button !== 0) {
      this.setHot(null)
      return
    }
    const mode = this.gestures.state.mode
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      mode === "pan" ||
      this.gestures.boxArmed ||
      this.gestures.gesture ||
      this.cb?.busy?.()
    )
      return
    if (!this.editing && (e.shiftKey || mode !== "move")) return
    const z = this.z(),
      start = this.world(e, z)
    if (!start) return
    const p = this.gestures.point(e)
    const item =
      this.editing && this.target === "board" ? this.controls.hit(p) : null
    const hole = item ? null : this.holeAt(start)
    const nearEdge =
      !item &&
      !hole &&
      this.controls.onEdge(
        p,
        this.state.outline.map((v) => this.gestures.xy(v.x, v.y, z)),
      )
    if (!item && !hole && !nearEdge) {
      if (this.editing) this.exit()
      return
    }
    if (!this.editing && this.gestures.pick(p)?.id) return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.enter(hole || "board")
    this.native.stopCameraMotion?.()
    this.setHot(item)
    this.drag = {
      pointer: e.pointerId,
      touch: p.touch,
      z,
      start,
      screen: p,
      before: this.state,
      item,
      hole,
      moved: false,
      pending: null,
    }
    this.native.canvas.setPointerCapture(e.pointerId)
  }
  move(e) {
    const d = this.drag
    if (!d) {
      if (
        this.editing &&
        this.target === "board" &&
        e.target === this.native.canvas
      )
        this.setHot(
          e.buttons ? null : this.controls.hit(this.gestures.point(e)),
        )
      return
    }
    if (d.pointer !== e.pointerId) return
    e.preventDefault()
    e.stopImmediatePropagation()
    d.pending = {
      screen: this.gestures.point(e),
      world: this.world(e, d.z),
      shift: e.shiftKey,
    }
    this.invalidate()
  }
  updateDrag(to) {
    const d = this.drag
    if (!d || !to.world || (!d.item && !d.hole)) return
    if (
      !d.moved &&
      Math.hypot(to.screen.x - d.screen.x, to.screen.y - d.screen.y) < 3
    )
      return
    if (!d.moved) {
      d.moved = true
      this.cb?.onBegin?.()
    }
    const step = to.screen.increment ? 0 : this.cb?.getSnap?.() || 0
    const snap = (x) => (step > 0 ? Math.round(x / step) * step : x)
    const dx = snap(to.world.x - d.start.x),
      dy = snap(to.world.y - d.start.y)
    if (d.dx === dx && d.dy === dy && d.shift === to.shift) return
    d.dx = dx
    d.dy = dy
    d.shift = to.shift
    const from = d.before
    if (d.hole) {
      const h = from.holes[d.hole]
      this.emit({
        ...from,
        holes: { ...from.holes, [d.hole]: { ...h, x: h.x + dx, y: h.y + dy } },
      })
    } else if (d.item.kind === "scale") {
      this.emit({
        ...from,
        ...dragBounds(from, d.item.handle, dx, dy, to.shift),
      })
    } else {
      const outline = moveWaypoint(from.outline, d.item.group, dx, dy)
      if (outline) this.emit({ ...from, ...bounds(outline), outline })
    }
  }
  up(e) {
    const d = this.drag
    if (
      !d ||
      (e.pointerId != null && e.pointerId !== d.pointer) ||
      e.button !== 0
    )
      return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.updateDrag({
      screen: this.gestures.point(e),
      world: this.world(e, d.z),
      shift: e.shiftKey,
    })
    this.drag = null
    this.release(d.pointer)
    if (d.moved) this.cb?.onCommit?.()
    this.invalidate()
  }
  invalidate() {
    if (this.frame || !this.overlay) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      const d = this.drag
      if (d?.pending) {
        const to = d.pending
        d.pending = null
        this.updateDrag(to)
      }
      this.draw()
    })
  }
  draw() {
    const rect = this.native.canvas.getBoundingClientRect(),
      dpr = Math.min(window.devicePixelRatio || 1, 2),
      ctx = this.ctx
    const w = Math.round(rect.width * dpr),
      h = Math.round(rect.height * dpr)
    if (this.overlay.width !== w || this.overlay.height !== h) {
      this.overlay.width = w
      this.overlay.height = h
    }
    if (!w || !h) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, rect.width, rect.height)
    const z = this.z(),
      project = (p) => this.gestures.xy(p.x, p.y, z)
    if (this.editing && this.target === "board" && this.canEditInView()) {
      this.controls.draw(
        this.state.outline,
        this.state,
        project,
        this.drag?.item ?? this.hot,
      )
      if (this.checkHandleVisibility && !this.drag) {
        this.checkHandleVisibility = false
        // Leave room for the grips when the viewer shares a narrow pane
        // with overlaid controls. Only check on entry or a viewport resize.
        const blocked = this.controls.handles.some(({ x, y }) =>
          document
            .elementFromPoint(rect.left + x, rect.top + y)
            ?.closest(".scene-overlays,.unity-scene-gizmo"),
        )
        if (blocked) {
          this.native.zoomBy(0.75)
          this.invalidate()
        }
      }
    } else {
      this.controls.show(false)
      this.setHot(null)
    }
    if (!this.changedCount && !this.editing) return
    const ring = (points, color, dash = [], fill = null, thickness = 2) => {
      const list = points.map(project)
      ctx.beginPath()
      ctx.moveTo(list[0].x, list[0].y)
      for (const p of list.slice(1)) ctx.lineTo(p.x, p.y)
      ctx.closePath()
      ctx.strokeStyle = color
      ctx.lineWidth = thickness
      ctx.setLineDash(dash)
      if (fill) {
        ctx.fillStyle = fill
        ctx.fill()
      }
      ctx.stroke()
      ctx.setLineDash([])
    }
    const cyan = "#0b8794",
      green = "#166247",
      amber = "#d39624",
      red = "#d6334d"
    for (const [ref, hole] of Object.entries(this.state.holes)) {
      const old = this.original.holes[ref],
        changed = !sameHole(hole, old),
        selected = this.editing && this.target === ref
      if (!changed && !selected) continue
      const color = this.outside.has(ref) ? red : selected ? green : cyan
      if (changed) {
        ring(circle(old), amber, [4, 3], null, 1.4)
        const a = project(old),
          b = project(hole)
        if (Math.hypot(b.x - a.x, b.y - a.y) > 4) {
          const len = Math.hypot(b.x - a.x, b.y - a.y),
            ux = (b.x - a.x) / len,
            uy = (b.y - a.y) / len,
            size = Math.min(8, len * 0.4)
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.moveTo(
            b.x - size * (ux + 0.45 * uy),
            b.y - size * (uy - 0.45 * ux),
          )
          ctx.lineTo(b.x, b.y)
          ctx.lineTo(
            b.x - size * (ux - 0.45 * uy),
            b.y - size * (uy + 0.45 * ux),
          )
          ctx.strokeStyle = "#684c1b"
          ctx.lineWidth = 3.6
          ctx.stroke()
          ctx.strokeStyle = "#ffc869"
          ctx.lineWidth = 2
          ctx.stroke()
        }
      }
      ring(
        circle(hole),
        color,
        [],
        this.outside.has(ref) ? "rgba(226,55,76,.15)" : "rgba(24,150,160,.12)",
      )
      ring(circle(hole, hole.drill), color, [3, 2], null, 1.25)
      if (selected || changed) {
        const p = project(hole),
          x = p.x + 8,
          y = p.y + 7
        ctx.font = "600 11px system-ui, sans-serif"
        ctx.textBaseline = "middle"
        ctx.fillStyle = color
        ctx.fillRect(x, y, ctx.measureText(ref).width + 10, 17)
        ctx.fillStyle = "#fff"
        ctx.fillText(ref, x + 5, y + 8.5)
      }
    }
  }
  canEditInView() {
    const g = this.gestures
    return Boolean(g.plane({ x: g.width / 2, y: g.height / 2 }, this.z()))
  }
  renderDialog(body, close) {
    const form = document.createElement("form")
    form.id = "board-edit-form"
    body.replaceChildren(form)
    const choice = document.createElement("label")
    choice.className = "key-row"
    choice.textContent = "Edit"
    const target = document.createElement("select")
    target.id = "board-edit-target"
    choice.append(target)
    form.append(choice)
    target.add(new Option("Board outline", "board"))
    for (const ref of this.mounts.keys())
      target.add(new Option(ref + " mounting hole", ref))
    target.value =
      this.target && this.mounts.has(this.target) ? this.target : "board"
    const fields = document.createElement("div")
    fields.className = "fields"
    form.append(fields)
    const aspect = document.createElement("label")
    aspect.className = "flip-field"
    const ratio = document.createElement("input")
    ratio.type = "checkbox"
    aspect.append(ratio, " Preserve aspect ratio")
    form.append(aspect)
    const note = document.createElement("p")
    note.className = "muted"
    form.append(note)
    const error = document.createElement("p")
    error.setAttribute("role", "alert")
    error.hidden = true
    form.append(error)
    const footer = document.createElement("div")
    footer.className = "dialog-footer"
    form.append(footer)
    const edit = document.createElement("button")
    edit.type = "button"
    edit.id = "board-edit-drag"
    edit.className = "quiet"
    edit.textContent = "Edit on board"
    const apply = document.createElement("button")
    apply.type = "submit"
    apply.className = "primary"
    apply.textContent = "Apply to preview"
    footer.append(edit, apply)
    edit.onclick = () => {
      close()
      this.enter(target.value)
    }
    const inputs = {}
    const field = (key, label, value) => {
      const row = document.createElement("label")
      row.textContent = label + " (mm)"
      const input = document.createElement("input")
      input.id = "board-" + key
      input.className = "number-field"
      input.type = "number"
      input.step = "any"
      input.required = true
      input.value = numberText(value)
      if (["width", "height", "drill", "outer"].includes(key))
        input.min = "0.000001"
      row.append(input)
      fields.append(row)
      inputs[key] = input
      return input
    }
    const render = () => {
      fields.replaceChildren()
      error.hidden = true
      const t = target.value
      aspect.hidden = t !== "board"
      if (t === "board") {
        const w = this.state.width,
          h = this.state.height
        field("width", "Width", w)
        field("height", "Height", h)
        inputs.width.oninput = () => {
          if (ratio.checked && Number.isFinite(inputs.width.valueAsNumber))
            inputs.height.value = numberText(
              (h * inputs.width.valueAsNumber) / w,
            )
        }
        inputs.height.oninput = () => {
          if (ratio.checked && Number.isFinite(inputs.height.valueAsNumber))
            inputs.width.value = numberText(
              (w * inputs.height.valueAsNumber) / h,
            )
        }
        note.textContent =
          "These dimensions resize about the center. Choose Edit on board to drag an edge, corner or outline point."
      } else {
        const h = this.state.holes[t]
        field("x", "X", h.x)
        field("y", "Y", h.y)
        field("drill", "Drill diameter", h.drill)
        field("outer", "Pad diameter", h.outer)
        note.textContent =
          "Drag the mounting hole on either face to move its plated pad and drill together."
      }
    }
    target.onchange = render
    render()
    form.onsubmit = (e) => {
      e.preventDefault()
      const t = target.value,
        state = this.state
      try {
        const update =
          t === "board"
            ? {
                ...state,
                width: inputs.width.valueAsNumber,
                height: inputs.height.valueAsNumber,
              }
            : {
                ...state,
                holes: {
                  ...state.holes,
                  [t]: {
                    x: inputs.x.valueAsNumber,
                    y: inputs.y.valueAsNumber,
                    drill: inputs.drill.valueAsNumber,
                    outer: inputs.outer.valueAsNumber,
                  },
                },
              }
        const validated = this.normalize(update)
        this.cb?.onBegin?.()
        this.emit(validated)
        this.cb?.onCommit?.()
        this.target = t
        close()
      } catch (e) {
        error.hidden = false
        error.textContent = e.message
      }
    }
  }
}

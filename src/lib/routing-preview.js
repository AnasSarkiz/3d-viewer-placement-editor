import { footprintFrame } from "./placement-geometry.js"

export function createRoutePreview(circuit, parts) {
  const byPcb = new Map(parts.map((p) => [p.pcbComponentId, p]))
  const ports = new Map(
    circuit.filter((p) => p.type === "pcb_port").map((p) => [p.pcb_port_id, p]),
  )
  const ends = []
  for (const trace of circuit.filter((t) => t.type === "pcb_trace")) {
    const points = (trace.route ?? []).filter(
      (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
    )
    if (points.length < 2) continue
    for (const [i, j, key] of [
      [0, 1, "start_pcb_port_id"],
      [points.length - 1, points.length - 2, "end_pcb_port_id"],
    ]) {
      const end = points[i],
        next = points[j],
        port = ports.get(end[key]),
        part = byPcb.get(port?.pcb_component_id)
      if (part)
        ends.push({
          trace: trace.pcb_trace_id,
          part,
          end,
          next,
          other: byPcb.get(
            ports.get(next.start_pcb_port_id ?? next.end_pcb_port_id)
              ?.pcb_component_id,
          ),
        })
    }
  }
  function describe(ids) {
    const changed = new Set(ids),
      refs = [
        ...new Set(
          ends.filter((e) => changed.has(e.part.id)).map((e) => e.trace),
        ),
      ]
    return refs.length
      ? "Review the " +
          refs.length +
          " existing PCB traces connected to these footprints. Reconnect moved pads on their target layers, preserve the original nets, and verify clearances before applying the layout."
      : ""
  }
  function attach(native, gestures, model) {
    const canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d")
    canvas.setAttribute("aria-hidden", "true")
    canvas.dataset.connectionGuides = ""
    canvas.hidden = true
    canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2"
    native.canvas.parentElement.append(canvas)
    let active = false,
      frame = 0
    function draw() {
      frame = 0
      const rect = native.canvas.getBoundingClientRect(),
        dpr = Math.min(devicePixelRatio || 1, 2)
      if (!rect.width || !rect.height) return
      const w = Math.round(rect.width * dpr),
        h = Math.round(rect.height * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, rect.width, rect.height)
      if (!active || !model.gesture) return
      const plate = model.board.thickness / 2 || 0.8,
        ids = new Set(model.gesture.ids)
      ctx.strokeStyle = "#3270ac"
      ctx.lineWidth = 1.2
      ctx.setLineDash([3, 3])
      for (const { part, end, next, other } of ends) {
        if (!ids.has(part.id)) continue
        const pose = model.poses[part.id],
          source = footprintFrame(part, pose).apply(end)
        const dest = other
          ? footprintFrame(other, model.poses[other.id]).apply(next)
          : next
        const side = pose.side === "top" ? 1 : -1,
          nextSide = other
            ? model.poses[other.id].side === "top"
              ? 1
              : -1
            : next.layer === "bottom"
              ? -1
              : 1
        const a = gestures.xy(source.x, source.y, side * plate),
          b = gestures.xy(dest.x, dest.y, nextSide * plate)
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
    function invalidate() {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const onCameraChange = () => {
      if (active) invalidate()
    }
    native.controls.addEventListener("change", onCameraChange)
    return {
      start() {
        active = true
        canvas.hidden = false
        invalidate()
      },
      sync() {
        if (!active) return
        if (!gestures.isMoving) {
          active = false
          canvas.hidden = true
        } else invalidate()
      },
      dispose() {
        native.controls.removeEventListener("change", onCameraChange)
        if (frame) cancelAnimationFrame(frame)
        canvas.remove()
      },
    }
  }
  return { describe, attach }
}

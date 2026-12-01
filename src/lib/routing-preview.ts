import type { AnyCircuitElement, PcbTrace } from "circuit-json"
import type { NativePlacementInteractions } from "./interactions"
import type { NativeViewer } from "./native-viewer"
import type { PlacementModel } from "./placement-model"
import type { Point } from "./placement-types"
import type { PlacementPart } from "./read-placement-board"
import { footprintFrame } from "./placement-geometry"

type TraceRoutePoint = PcbTrace["route"][number]
type TracePoint = Extract<TraceRoutePoint, Point>
interface TraceEndpoint {
  trace: string
  part: PlacementPart
  end: TracePoint
  next: TracePoint
  other?: PlacementPart
}

export function createRoutePreview(
  circuit: readonly AnyCircuitElement[],
  parts: readonly PlacementPart[],
) {
  const byPcb = new Map(parts.map((p) => [p.pcbComponentId, p]))
  const ports = new Map(
    circuit.filter((p) => p.type === "pcb_port").map((p) => [p.pcb_port_id, p]),
  )
  const findPartAtPort = (id: string | undefined) => {
    const componentId = id ? ports.get(id)?.pcb_component_id : undefined
    return componentId ? byPcb.get(componentId) : undefined
  }
  const ends: TraceEndpoint[] = []
  for (const trace of circuit.filter((t) => t.type === "pcb_trace")) {
    const points = (trace.route ?? []).filter(
      (p): p is TracePoint =>
        "x" in p && "y" in p && Number.isFinite(p.x) && Number.isFinite(p.y),
    )
    if (points.length < 2) continue
    for (const [i, j, key] of [
      [0, 1, "start_pcb_port_id"],
      [points.length - 1, points.length - 2, "end_pcb_port_id"],
    ] as const) {
      const end = points[i]
      const next = points[j]
      const part =
        end.route_type === "wire" ? findPartAtPort(end[key]) : undefined
      if (part)
        ends.push({
          trace: trace.pcb_trace_id,
          part,
          end,
          next,
          other:
            next.route_type === "wire"
              ? findPartAtPort(next.start_pcb_port_id ?? next.end_pcb_port_id)
              : undefined,
        })
    }
  }
  function describe(ids: readonly string[]) {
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
  function attach(
    native: NativeViewer,
    gestures: NativePlacementInteractions,
    model: PlacementModel,
  ) {
    const canvas = document.createElement("canvas")
    const context = canvas.getContext("2d")
    const host = native.canvas.parentElement
    if (!context || !host)
      throw new Error("Could not create connection guides.")
    const ctx = context
    canvas.setAttribute("aria-hidden", "true")
    canvas.dataset.connectionGuides = ""
    canvas.hidden = true
    canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2"
    host.append(canvas)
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
      const plate = (model.board.thickness || 1.6) / 2,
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
            : "layer" in next && next.layer === "bottom"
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

export type RouteGuides = ReturnType<
  ReturnType<typeof createRoutePreview>["attach"]
>

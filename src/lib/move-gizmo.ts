import type { Point, Point3 } from "./placement-types"

export type BoardAxis = "X" | "Y"
export const BOARD_AXES: Readonly<Record<BoardAxis, Point>> = {
  X: { x: 1, y: 0 },
  Y: { x: 0, y: 1 },
}
export type MoveHandle = BoardAxis | "center"

interface GizmoAxis {
  axis: BoardAxis
  ux: number
  uy: number
  length: number
  tip: Point
  label: Point
}

interface MoveGizmo {
  origin: Point3
  axes: GizmoAxis[]
}

const colors = {
  X: { shaft: "#e74841", text: "#aa2824" },
  Y: { shaft: "#25ad64", text: "#08743c" },
}
const activeColor = "#ffd34c"

// Both arrows share a viewport scale to preserve foreshortening while orbiting.
export function makeMoveGizmo(
  origin: Point3,
  xUnit: Point,
  yUnit: Point,
  size: number,
): MoveGizmo | null {
  const vectors = [xUnit, yUnit].map((p) => ({
    x: p.x - origin.x,
    y: p.y - origin.y,
  }))
  const pxPerUnit = Math.max(...vectors.map((v) => Math.hypot(v.x, v.y)))
  if (!Number.isFinite(pxPerUnit) || pxPerUnit < 1e-6 || Math.abs(origin.z) > 1)
    return null
  const scale = size / pxPerUnit
  const [x, y] = vectors.map((v) => ({ x: v.x * scale, y: v.y * scale }))
  const axes: GizmoAxis[] = []
  for (const [axis, vector] of [
    ["X", x],
    ["Y", y],
  ] as const) {
    const length = Math.hypot(vector.x, vector.y)
    if (length < 15) continue
    const ux = vector.x / length,
      uy = vector.y / length
    const tip = { x: origin.x + vector.x, y: origin.y + vector.y }
    axes.push({
      axis,
      ux,
      uy,
      length,
      tip,
      label: { x: tip.x + ux * 11, y: tip.y + uy * 11 },
    })
  }
  return { origin, axes }
}

export function pickMoveHandle(
  gizmo: MoveGizmo | null,
  point: Point & { touch: boolean },
): MoveHandle | null {
  if (!gizmo) return null
  const { origin, axes } = gizmo
  const dx = point.x - origin.x,
    dy = point.y - origin.y
  if (Math.hypot(dx, dy) <= (point.touch ? 9 : 6)) return "center"
  let nearest: BoardAxis | null = null,
    best = Infinity
  for (const h of axes) {
    const along = dx * h.ux + dy * h.uy
    const t = Math.max(8, Math.min(h.length, along))
    const shaftDistance = Math.hypot(dx - t * h.ux, dy - t * h.uy)
    const labelDistance = Math.hypot(point.x - h.label.x, point.y - h.label.y)
    const tolerance = (point.touch ? 12 : 6.5) + (t > h.length - 15 ? 2 : 0)
    const distance = Math.min(
      shaftDistance / tolerance,
      labelDistance / (point.touch ? 15 : 10),
    )
    if (distance <= 1 && distance < best) {
      nearest = h.axis
      best = distance
    }
  }
  return nearest
}

export function drawMoveGizmo(
  ctx: CanvasRenderingContext2D,
  gizmo: MoveGizmo | null,
  active: MoveHandle | null,
) {
  if (!gizmo) return
  const { origin, axes } = gizmo
  ctx.save()
  ctx.lineJoin = "round"
  ctx.lineCap = "round"
  for (const h of axes) {
    const { axis, ux, uy, tip, label } = h
    const color = active === axis ? activeColor : colors[axis].shaft
    ctx.beginPath()
    ctx.moveTo(origin.x, origin.y)
    ctx.lineTo(tip.x, tip.y)
    ctx.strokeStyle = "rgba(255,255,255,.94)"
    ctx.lineWidth = 6
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = 3.5
    ctx.stroke()
    const head = Math.min(15, h.length * 0.43),
      width = head * 0.43
    ctx.beginPath()
    ctx.moveTo(tip.x, tip.y)
    ctx.lineTo(tip.x - head * ux - uy * width, tip.y - head * uy + ux * width)
    ctx.lineTo(tip.x - head * ux + uy * width, tip.y - head * uy - ux * width)
    ctx.closePath()
    ctx.strokeStyle = "rgba(255,255,255,.94)"
    ctx.lineWidth = 2.4
    ctx.stroke()
    ctx.fillStyle = color
    ctx.fill()
    ctx.font = "bold 13px system-ui, sans-serif"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.strokeStyle = "rgba(255,255,255,.95)"
    ctx.lineWidth = 3.5
    ctx.strokeText(axis, label.x, label.y)
    ctx.fillStyle = active === axis ? "#8c6003" : colors[axis].text
    ctx.fillText(axis, label.x, label.y)
  }
  ctx.fillStyle = active === "center" ? activeColor : "#f5f8fb"
  ctx.strokeStyle = "#414d5a"
  ctx.lineWidth = 1.5
  ctx.fillRect(origin.x - 3.5, origin.y - 3.5, 7, 7)
  ctx.strokeRect(origin.x - 3.5, origin.y - 3.5, 7, 7)
  ctx.restore()
}

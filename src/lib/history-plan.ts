import type { BoardSide } from "../types"
import type { PlacementModel, PlacementSnapshot } from "./placement-model"
import { footprintCorners } from "./placement-transform"
import type { BoardBounds, Point } from "./placement-types"

export function drawHistoryPlan(
  canvas: HTMLCanvasElement,
  model: PlacementModel,
  snapshot: PlacementSnapshot,
  view: BoardSide,
  boardFrame: BoardBounds,
  active: ReadonlySet<string>,
  accent: string,
) {
  const { width, height } = canvas.getBoundingClientRect()
  if (!width || !height) return
  const density = Math.min(devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * density)
  canvas.height = Math.round(height * density)
  const context = canvas.getContext("2d")
  if (!context) return
  const ctx = context
  ctx.setTransform(density, 0, 0, density, 0, 0)
  const board = snapshot.board ?? model.boardEdits.original
  const { center } = boardFrame
  const scale = Math.max(
    0.01,
    Math.min(
      (width - 28) / boardFrame.width,
      (height - 28) / boardFrame.height,
    ),
  )
  const xy = ({ x, y }: Point): [number, number] => [
    width / 2 + (x - center.x) * scale * (view === "bottom" ? -1 : 1),
    height / 2 - (y - center.y) * scale,
  ]
  function polygon(points: Point[], fill: string, stroke: string) {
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
    const pose = snapshot.poses[part.id]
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
    const pose = snapshot.poses[part.id]
    if (pose.side !== view || !active.has(part.id)) continue
    polygon(footprintCorners(part, pose), accent, "#f8fcfc")
    ctx.beginPath()
    ctx.arc(...xy(pose), 2, 0, 2 * Math.PI)
    ctx.fillStyle = "#163238"
    ctx.fill()
  }
}

import type { BoardSide } from "../types"
import type { Point, Pose } from "./placement-types"
import type { PlacementPart } from "./read-placement-board"

const placementScale = 1_000_000

export function roundPlacement(value: number) {
  return Math.round(value * placementScale) / placementScale || 0
}

export function isPlacementNumber(value: number) {
  return Number.isSafeInteger(Math.round(value * placementScale))
}

export function normalizeAngle(degrees: number) {
  return roundPlacement(((degrees % 360) + 360) % 360) % 360
}

export function angleDelta(from: number, to: number) {
  const delta = normalizeAngle(to - from)
  return delta > 180 ? roundPlacement(delta - 360) : delta
}

export function samePose(a: Pose, b: Pose) {
  return a.x === b.x && a.y === b.y && a.rot === b.rot && a.side === b.side
}

export function normalizePose(pose: Pose): Pose {
  return {
    x: roundPlacement(pose.x),
    y: roundPlacement(pose.y),
    rot: normalizeAngle(pose.rot),
    side: pose.side,
  }
}

export function rigidMove(
  pose: Pose,
  pivot: Point,
  dx: number,
  dy: number,
  degrees: number,
): Pose {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const x = pose.x - pivot.x
  const y = pose.y - pivot.y
  return {
    ...pose,
    x: pivot.x + cos * x - sin * y + dx,
    y: pivot.y + sin * x + cos * y + dy,
    rot: pose.rot + degrees,
  }
}

// PCB footprints can have a placement origin outside their bounding-box center.
export function footprintCorners(part: PlacementPart, pose: Pose): Point[] {
  const center = part.nativePcb.center
  const source = (-part.rot * Math.PI) / 180
  const target = (pose.rot * Math.PI) / 180
  const sourceX = center.x - part.x
  const sourceY = center.y - part.y
  const localX = Math.cos(source) * sourceX - Math.sin(source) * sourceY
  const localY = Math.sin(source) * sourceX + Math.cos(source) * sourceY
  const mirror = pose.side === part.side ? 1 : -1
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]
  return corners.map(([sx, sy]) => {
    const x = localX + (sx * part.w) / 2
    const y = (localY + (sy * part.h) / 2) * mirror
    return {
      x: pose.x + Math.cos(target) * x - Math.sin(target) * y,
      y: pose.y + Math.sin(target) * x + Math.cos(target) * y,
    }
  })
}

export function oppositeSide(side: BoardSide): BoardSide {
  return side === "top" ? "bottom" : "top"
}

import type { RotateDrag } from "./viewport-gesture"

type Guide = { start: number; end: number; active: boolean }
export type RotationGuide = Guide &
  ({ free: true } | { free: false; target: number; offset: number })

// Include 0° at the seam even when the step does not divide a full turn.
export function snapBoardAngle(rotation: number, step: number, direction = 0) {
  const turn = Math.floor(rotation / 360) * 360
  const angle = rotation - turn
  const lower = Math.floor(angle / step) * step
  const upper = Math.min(360, lower + step)
  const midpoint = (lower + upper) / 2
  const useLower =
    Math.abs(angle - midpoint) < 1e-9 ? direction < 0 : angle < midpoint
  return turn + (useLower ? lower : upper)
}

export function rotationTarget(
  degrees: number,
  startRotation: number,
  free: boolean,
  step: number,
) {
  if (Math.abs(degrees) < 1e-6) return 0
  return free
    ? degrees
    : snapBoardAngle(startRotation + degrees, step, degrees) - startRotation
}

export function rotationGuide(drag: RotateDrag, step: number): RotationGuide {
  const { degrees, pivot, last } = drag
  const active = drag.started && Math.abs(degrees) >= 1e-6
  const start = 90 // PCB +Y, the top tick in plan view.
  if (last.freeRotation)
    return { start, end: start + degrees, free: true, active }

  // The sweep starts at the top tick. The label is the absolute board angle.
  const base = snapBoardAngle(pivot.rot, step)
  const target = active
    ? snapBoardAngle(pivot.rot + degrees, step, degrees)
    : base
  const offset = start - base
  return { start, end: target + offset, target, offset, free: false, active }
}

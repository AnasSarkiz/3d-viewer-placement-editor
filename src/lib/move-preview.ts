import { BOARD_AXES } from "./move-gizmo"
import type { PlacementGeometry } from "./placement-geometry"
import type { PlacementModel } from "./placement-model"
import { oppositeSide } from "./placement-transform"
import type {
  MoveDrag,
  PointerLocation,
  ViewportSettings,
} from "./viewport-gesture"
import type { ViewportProjection } from "./viewport-projection"

const DEG = Math.PI / 180

interface MovePreviewContext {
  model: PlacementModel
  projection: ViewportProjection
  geometry: PlacementGeometry
  settings: ViewportSettings
  half: number
  perspective: boolean
}

// Resolve pointer travel in the board plane before previewing absolute poses.
export function previewMove(
  drag: MoveDrag,
  pointer: PointerLocation,
  context: MovePreviewContext,
) {
  const { model, projection, geometry, settings, half, perspective } = context
  const edit = model.gesture
  if (!edit) return
  const dx = pointer.x - drag.start.x
  const dy = pointer.y - drag.start.y
  const pos = projection.plane(pointer, drag.pivot.z)
  const origin = projection.project(drag.pivot.x, drag.pivot.y, drag.pivot.z)
  const projectTravel = (x: number, y: number) => {
    const q = projection.project(
      drag.pivot.x + x,
      drag.pivot.y + y,
      drag.pivot.z,
    )
    const vx = q.x - origin.x,
      vy = q.y - origin.y,
      len = vx * vx + vy * vy
    if (len <= 0.001) return 0
    const scale = (dx * vx + dy * vy) / len
    if (perspective) {
      // Under perspective the number of pixels per millimetre changes
      // along the arrow. Unproject the pointer's travel on its screen line.
      const hit = projection.plane(
        { x: origin.x + scale * vx, y: origin.y + scale * vy },
        drag.pivot.z,
      )
      if (hit) return (hit.x - drag.pivot.x) * x + (hit.y - drag.pivot.y) * y
    }
    return scale
  }
  let mx = 0,
    my = 0
  const direction = drag.axis ? BOARD_AXES[drag.axis] : undefined
  if (!direction && pos && drag.point) {
    mx = pos.x - drag.point.x
    my = pos.y - drag.point.y
  } else if (!direction) {
    // Edge-on views project one board axis almost to a point.
    const x = projection.project(drag.pivot.x + 1, drag.pivot.y, drag.pivot.z),
      y = projection.project(drag.pivot.x, drag.pivot.y + 1, drag.pivot.z)
    if (
      Math.hypot(x.x - origin.x, x.y - origin.y) >=
      Math.hypot(y.x - origin.x, y.y - origin.y)
    )
      mx = projectTravel(1, 0)
    else my = projectTravel(0, 1)
  }
  const snap = pointer.increment ? settings.snap : 0
  const base = drag.id ? edit.base[drag.id] : undefined
  const side = base && (drag.flipped ? oppositeSide(base.side) : base.side)
  const z = side === "bottom" ? -half : half
  drag.anchorMatch = null
  if (
    settings.anchorSnap &&
    !pointer.increment &&
    base &&
    !drag.axis &&
    !drag.nudgeX &&
    !drag.nudgeY
  ) {
    const screen = projection.project(
      drag.pivot.x + mx + (drag.baseDx ?? 0),
      drag.pivot.y + my + (drag.baseDy ?? 0),
      z,
    )
    drag.anchorMatch = geometry.nearestAnchor(model.poses, screen, {
      side,
      exclude: edit.ids,
      maxDistance: pointer.touch ? 10 : 7,
      project: (a) => projection.project(a.x, a.y, z),
    })
  }
  if (snap > 0) {
    mx = Math.round(mx / snap) * snap
    my = Math.round(my / snap) * snap
  }
  drag.dragX = drag.anchorMatch
    ? drag.anchorMatch.x - drag.pivot.x
    : mx + (drag.baseDx ?? 0)
  drag.dragY = drag.anchorMatch
    ? drag.anchorMatch.y - drag.pivot.y
    : my + (drag.baseDy ?? 0)
  let placementX = drag.dragX + (drag.nudgeX ?? 0),
    placementY = drag.dragY + (drag.nudgeY ?? 0)
  if (base && drag.pivot.kind === "pad" && drag.flipped) {
    // A side flip mirrors the pad about the footprint's local X axis.
    // Translate the footprint back so this particular pad stays on the anchor.
    const a = base.rot * DEG,
      b = a + (drag.degrees ?? 0) * DEG
    const localY =
      -Math.sin(a) * (drag.pivot.x - base.x) +
      Math.cos(a) * (drag.pivot.y - base.y)
    placementX -= 2 * localY * Math.sin(b)
    placementY += 2 * localY * Math.cos(b)
  }
  if (direction) {
    let distance = projectTravel(direction.x, direction.y)
    if (snap > 0) distance = Math.round(distance / snap) * snap
    const anchorX = drag.axisOrigin?.x ?? 0,
      anchorY = drag.axisOrigin?.y ?? 0
    distance +=
      (placementX - anchorX) * direction.x +
      (placementY - anchorY) * direction.y
    if (drag.exactDistance != null && Number.isFinite(drag.exactDistance))
      distance = drag.exactDistance
    placementX = anchorX + distance * direction.x
    placementY = anchorY + distance * direction.y
    drag.dragX = placementX - (drag.nudgeX ?? 0)
    drag.dragY = placementY - (drag.nudgeY ?? 0)
  }
  drag.placementX = placementX
  drag.placementY = placementY
  model.applyPlacement({
    dx: placementX,
    dy: placementY,
    degrees: drag.degrees,
    absoluteFields: drag.absoluteRotation ? ["rot"] : [],
    flipSide: drag.flipped,
    pivot: drag.pivot,
  })
}

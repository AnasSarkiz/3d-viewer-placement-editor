import type { PlacementModel } from "./placement-model"
import {
  footprintCorners,
  isPlacementNumber,
  rigidMove,
} from "./placement-transform"
import type { Point, Pose } from "./placement-types"
import type { PlacementPart } from "./read-placement-board"

export type PlacementReference = Point | string

export interface LayoutOptions {
  coordinates?: string
  x?: number
  y?: number
  distance?: number
  bearing?: number
  degrees?: number
  reference?: PlacementReference
  movingPoint?: PlacementReference
  pivot?: PlacementReference
  edge?: string
  anchor?: string
  axis?: string
  spacing?: string
  gap?: number
}

const alignmentEdges = [
  "left",
  "centerX",
  "right",
  "top",
  "centerY",
  "bottom",
] as const
function isAlignmentEdge(
  edge: string | undefined,
): edge is (typeof alignmentEdges)[number] {
  return alignmentEdges.some((candidate) => candidate === edge)
}

const radians = Math.PI / 180
export const placementActions = [
  ["absolute", "Absolute position", 1],
  ["offset", "Move exactly", 1],
  ["relative", "Position relative to…", 1],
  ["align", "Align footprints", 2],
  ["distribute", "Distribute footprints", 3],
  ["swap", "Swap placements", 2],
  ["pack", "Pack footprints", 2],
] as const

function readNumber(value: number | undefined, label: string) {
  if (typeof value !== "number" || !isPlacementNumber(value)) {
    throw new Error("Enter a valid " + label + ".")
  }
  return value
}

function boardPoint(
  model: PlacementModel,
  reference?: PlacementReference,
): Point {
  if (reference === "origin") return { x: 0, y: 0 }
  if (typeof reference === "string" && Object.hasOwn(model.poses, reference))
    return model.poses[reference]
  if (!reference || typeof reference !== "object")
    throw new Error("Choose a reference point.")
  return {
    x: readNumber(reference.x, "reference X"),
    y: readNumber(reference.y, "reference Y"),
  }
}

function footprintBounds(part: PlacementPart, pose: Pose) {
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
export function planPlacementTool(
  model: PlacementModel,
  action: string,
  options: LayoutOptions = {},
) {
  const ids = model.selected
  const command = placementActions.find(([key]) => key === action)
  if (!command || action === "absolute")
    throw new Error("Choose a placement operation.")
  if (ids.length < command[2])
    throw new Error("Select at least " + command[2] + " component(s).")
  if (model.hasLockedSelection)
    throw new Error("Unlock the selected components before moving them.")
  if (model.gesture) throw new Error("Finish the current move first.")
  const center = model.center(),
    targets = new Map<string, Pose>()
  const offset = (id: string, dx: number, dy: number) => {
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
      const d = readNumber(options.distance, "distance"),
        a = readNumber(options.bearing, "bearing") * radians
      if (d < 0) throw new Error("Distance must be zero or greater.")
      dx = d * Math.cos(a)
      dy = d * Math.sin(a)
    } else {
      dx = readNumber(options.x ?? 0, "X offset")
      dy = readNumber(options.y ?? 0, "Y offset")
    }
    const angle = readNumber(options.degrees ?? 0, "angle")
    let pivot =
      options.pivot == null || options.pivot === "center"
        ? center
        : boardPoint(model, options.pivot)
    if (action === "relative") {
      if (
        typeof options.reference === "string" &&
        ids.includes(options.reference)
      )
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
      targets.set(id, rigidMove(model.poses[id], pivot, dx, dy, angle))
  } else if (action === "swap") {
    ids.forEach((id, index) =>
      targets.set(id, model.poses[ids[(index + 1) % ids.length]]),
    )
  } else {
    const boxes = ids.flatMap((id) => {
      const part = model.partById.get(id)
      return part ? [footprintBounds(part, model.poses[id])] : []
    })
    if (action === "align") {
      const edge = options.edge
      if (!isAlignmentEdge(edge)) throw new Error("Choose an alignment.")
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
        (options.axis !== "x" && options.axis !== "y") ||
        (options.spacing !== "centers" && options.spacing !== "gaps")
      )
        throw new Error("Choose a distribution axis and spacing.")
      const horizontal = options.axis === "x"
      const [mid, low, high, size] = horizontal
        ? (["centerX", "left", "right", "w"] as const)
        : (["centerY", "bottom", "top", "h"] as const)
      boxes.sort((a, b) => a[mid] - b[mid])
      const first = boxes[0],
        last = boxes[boxes.length - 1],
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
      const gap = readNumber(options.gap ?? 0.5, "packing clearance")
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
    readNumber(p.x, "target X")
    readNumber(p.y, "target Y")
    readNumber(p.rot, "target angle")
  }
  return targets
}

export function applyPlacementTool(
  model: PlacementModel,
  action: string,
  options: LayoutOptions = {},
) {
  const targets = planPlacementTool(model, action, options)
  model.transform((p, _, id) => targets.get(id) ?? p)
}

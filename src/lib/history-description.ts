import type { BoardSide } from "../types"
import type { PlacementModel, PlacementSnapshot } from "./placement-model"
import { angleDelta } from "./placement-transform"
import type { Pose } from "./placement-types"

export interface HistoryStep {
  index: number
  title: string
  kind: string
  icon: string
  summary: string
  refs: string[]
}

export const historyFields = [
  { key: "x", label: "X position", unit: "mm" },
  { key: "y", label: "Y position", unit: "mm" },
  { key: "rot", label: "Rotation", unit: "°" },
  { key: "side", label: "Board side" },
] as const
const format = (n: number) => String(Number(n.toFixed(4))).replace("-", "−")
const signed = (n: number) => (n > 0 ? "+" : "") + format(n)
export const faceLabel = (side: BoardSide) =>
  side === "top" ? "Top" : "Bottom"
export function describeStep(
  model: PlacementModel,
  before: PlacementSnapshot | undefined,
  after: PlacementSnapshot,
  index: number,
): HistoryStep {
  if (!before) {
    const authored =
      !after.board &&
      !after.groups?.length &&
      !after.locks &&
      !after.lastMovedGroup?.length &&
      model.parts.every(({ id }) =>
        historyFields.every(
          ({ key }) => after.poses[id][key] === model.original[id][key],
        ),
      )
    return {
      index,
      title: authored ? "Original placement" : "Starting state",
      kind: "Start",
      icon: "circuit-board",
      summary: authored ? "Published PCB layout" : "First available state",
      refs: [],
    }
  }
  const refs = model.parts
    .filter(({ id }) =>
      historyFields.some(
        ({ key }) => before.poses[id][key] !== after.poses[id][key],
      ),
    )
    .map(({ id }) => id)
  if (!refs.length) {
    const previousBoard = before.board ?? model.boardEdits.original,
      board = after.board ?? model.boardEdits.original
    if (board !== previousBoard) {
      return {
        index,
        title: "Edit board geometry",
        kind: "Board",
        icon: "board-size",
        refs,
        summary: format(board.width) + " × " + format(board.height) + " mm",
      }
    }
    if (
      before.locks !== after.locks ||
      before.groups !== after.groups ||
      before.lastMovedGroup !== after.lastMovedGroup
    ) {
      const locking = before.locks !== after.locks
      return {
        index,
        title: locking ? "Change placement locks" : "Change component grouping",
        kind: locking ? "Lock" : "Group",
        icon: "component",
        summary: locking ? "Placement lock settings" : "Component membership",
        refs,
      }
    }
    return {
      index,
      title: "No placement change",
      kind: "Placement",
      icon: "component",
      summary: "Saved positions match the previous step",
      refs,
    }
  }

  const [id] = refs,
    old = before.poses[id],
    next = after.poses[id]
  const moves = refs.some(
    (ref) =>
      before.poses[ref].x !== after.poses[ref].x ||
      before.poses[ref].y !== after.poses[ref].y,
  )
  const rotates = refs.some(
    (ref) => before.poses[ref].rot !== after.poses[ref].rot,
  )
  const flips = refs.some(
    (ref) => before.poses[ref].side !== after.poses[ref].side,
  )
  const kinds = Number(moves) + Number(rotates) + Number(flips)
  const kind =
    kinds > 1 ? "Transform" : moves ? "Move" : rotates ? "Rotate" : "Flip"
  const icon = {
    Move: "move",
    Rotate: "rotate-cw",
    Flip: "flip-vertical-2",
    Transform: "component",
  }[kind]
  const target =
    refs.length === 1 ? model.label(id) : refs.length + " components"
  const changes = []
  if (old.x !== next.x) changes.push("X " + signed(next.x - old.x) + " mm")
  if (old.y !== next.y) changes.push("Y " + signed(next.y - old.y) + " mm")
  if (old.rot !== next.rot)
    changes.push(signed(angleDelta(old.rot, next.rot)) + "°")
  if (old.side !== next.side)
    changes.push(faceLabel(old.side) + " to " + faceLabel(next.side))
  return {
    index,
    title: kind + " " + target,
    kind,
    icon,
    summary:
      refs.length === 1
        ? changes.join(" · ")
        : refs
            .slice(0, 2)
            .map((id) => model.label(id))
            .join(", ") + (refs.length > 2 ? " +" + (refs.length - 2) : ""),
    refs,
  }
}

export function fieldValue(field: (typeof historyFields)[number], pose: Pose) {
  if (field.key === "side") return faceLabel(pose.side)
  return format(pose[field.key]) + (field.unit === "°" ? "°" : " " + field.unit)
}

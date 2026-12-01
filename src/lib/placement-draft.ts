import type {
  BoardGeometry,
  PlacementChange,
  PlacementDraft,
  PlacementPose,
} from "../types"
import type { PlacementModel } from "./placement-model"
import { angleDelta, roundPlacement } from "./placement-transform"
import type { BoardSnapshot, Pose } from "./placement-types"

function toPublicPose({ x, y, rot, side }: Pose): PlacementPose {
  return { x, y, rotation: rot, side }
}

function boardGeometry({
  width,
  height,
  center,
  outline,
  holes,
}: BoardSnapshot): BoardGeometry {
  return { width, height, center, outline, mountingHoles: { ...holes } }
}

const describePose = ({ x, y, rotation, side }: PlacementPose) =>
  `(x ${x} mm, y ${y} mm), ${rotation}°, ${side} side`

function signed(value: number) {
  const rounded = roundPlacement(value)
  return rounded > 0 ? `+${rounded}` : String(rounded)
}

function placementPrompt(model: PlacementModel, changes: PlacementChange[]) {
  const { boardTitle, sourcePath } = model.board
  const entry = sourcePath ? ` in ${sourcePath}` : ""
  const lines = [
    `Update the staged PCB placements for ${boardTitle}${entry}.`,
    "",
    "Use board X/Y in millimetres for both sides. Positions are footprint origins. Angles are counterclockwise as viewed from above. Apply the absolute targets below.",
    "",
  ]
  for (const change of changes) {
    const {
      before,
      after,
      reference,
      pcbComponentId,
      sourceComponentId,
      cadComponentIds,
    } = change
    const part = model.partById.get(pcbComponentId)
    const delta = [
      `Δx ${signed(after.x - before.x)} mm`,
      `Δy ${signed(after.y - before.y)} mm`,
      `Δrotation ${signed(angleDelta(before.rotation, after.rotation))}°`,
    ]
    if (before.side !== after.side)
      delta.push(`flip ${before.side} → ${after.side}`)
    lines.push(part?.part ? `${reference} (${part.part})` : reference)
    const identifiers = [
      sourceComponentId,
      pcbComponentId,
      ...cadComponentIds,
    ].filter(Boolean)
    lines.push(`  Circuit JSON IDs ${identifiers.join(", ")}`)
    if (part?.group) lines.push(`  Source group ${part.group}`)
    lines.push(
      `  From ${describePose(before)}`,
      `  To ${describePose(after)}`,
      `  ${delta.join(", ")}`,
      "",
    )
  }
  lines.push(
    "Update the placement props or owning layout groups. Convert the absolute targets into each parent group’s coordinates and rotation before setting pcbX, pcbY, pcbRotation and layer. Preserve reference designators, footprints, pin assignments, nets and the placement of other components.",
  )
  return lines.join("\n")
}

export function makePlacementDraft(
  model: PlacementModel,
  routingNote = "",
): PlacementDraft {
  const { boardEdits, original, poses } = model
  const changes = model.parts
    .filter(({ id }) => model.placementChanged(id))
    .map(
      (part): PlacementChange => ({
        reference: part.reference,
        pcbComponentId: part.pcbComponentId,
        sourceComponentId: part.sourceComponentId,
        cadComponentIds: [...part.cadComponentIds],
        before: toPublicPose(original[part.id]),
        after: toPublicPose(poses[part.id]),
      }),
    )
  const board = boardEdits.changedCount
    ? {
        pcbBoardId: boardEdits.board.pcb_board_id,
        before: boardGeometry(boardEdits.original),
        after: boardGeometry(boardEdits.state),
      }
    : undefined
  if (!changes.length && !board) return { changes, prompt: "" }

  const { boardTitle, sourcePath } = model.board
  const heading = changes.length
    ? placementPrompt(model, changes)
    : `Update the PCB geometry for ${boardTitle}${sourcePath ? ` in ${sourcePath}` : ""}.`
  const prompt = [heading, boardEdits.prompt(), routingNote]
    .filter(Boolean)
    .join("\n\n")
  return { changes, ...(board && { board }), prompt }
}

import type {
  AnyCircuitElement,
  CadComponent,
  PcbComponent,
} from "circuit-json"
import type { BoardSide } from "../types"
import { bounds } from "./board-outline"
import type { PlacementBoardDefinition } from "./placement-types"

export interface PlacementPart {
  id: string
  reference: string
  part?: string
  group?: string
  x: number
  y: number
  rot: number
  side: BoardSide
  w: number
  h: number
  pcbComponentId: string
  sourceComponentId: string
  cadComponentIds: string[]
  nativePcb: PcbComponent
}

export interface PlacementBoard {
  board: PlacementBoardDefinition
  parts: PlacementPart[]
  cadByPart: Map<string, CadComponent[]>
}

export function readPlacementBoard(
  circuit: readonly AnyCircuitElement[],
): PlacementBoard {
  const boards = circuit.filter((element) => element.type === "pcb_board")
  if (boards.length !== 1) {
    throw new Error("Choose Circuit JSON containing one PCB board.")
  }
  const [rawBoard] = boards
  const { width, height } = rawBoard
  let board: PlacementBoardDefinition
  if (
    width &&
    height &&
    width > 0 &&
    height > 0 &&
    Number.isFinite(width) &&
    Number.isFinite(height)
  ) {
    board = {
      ...rawBoard,
      width,
      height,
      center: rawBoard.center ?? { x: 0, y: 0 },
    }
  } else {
    const outline = rawBoard.outline
    if (
      !outline ||
      outline.length < 3 ||
      !outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
    ) {
      throw new Error(
        "The PCB board needs a valid outline or positive dimensions.",
      )
    }
    const dimensions = bounds(outline)
    if (dimensions.width <= 0 || dimensions.height <= 0) {
      throw new Error("The PCB outline needs a positive width and height.")
    }
    board = { ...rawBoard, ...dimensions }
  }

  const sources = new Map(
    circuit
      .filter((element) => element.type === "source_component")
      .map((source) => [source.source_component_id, source]),
  )
  const groups = new Map(
    circuit
      .filter((element) => element.type === "source_group")
      .map((group) => [group.source_group_id, group]),
  )
  const cadByPart = new Map<string, CadComponent[]>()
  for (const element of circuit) {
    if (element.type !== "cad_component" || !element.pcb_component_id) continue
    const id = element.pcb_component_id
    const parts = cadByPart.get(id)
    if (parts) parts.push(element)
    else cadByPart.set(id, [element])
  }

  const parts: PlacementPart[] = []
  for (const pcb of circuit) {
    if (pcb.type !== "pcb_component" || pcb.do_not_place) continue
    const cad = cadByPart.get(pcb.pcb_component_id) ?? []
    const source = sources.get(pcb.source_component_id)
    const origin = pcb.footprint_origin ?? pcb.center
    if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
      continue
    }
    // Via records can carry an unattached PCB component as a footprint proxy.
    // A real pad-only part has a source component even without a CAD record.
    if (!cad.length && (!source || !(pcb.width > 0 && pcb.height > 0))) continue

    const rot = Number.isFinite(pcb.rotation) ? pcb.rotation : 0
    // PCB bounds are board-aligned. Swap their axes at odd quarter turns
    // to estimate local bounds for footprints without a CAD size or courtyard.
    const quarterTurns = Math.round(rot / 90)
    const swap =
      Math.abs(rot - quarterTurns * 90) < 1e-6 && quarterTurns % 2 !== 0
    const groupId =
      source && "source_group_id" in source ? source.source_group_id : undefined
    const reference = source?.name || pcb.pcb_component_id
    parts.push({
      id: pcb.pcb_component_id,
      reference,
      part:
        source && "manufacturer_part_number" in source
          ? source.manufacturer_part_number
          : undefined,
      group: groupId ? groups.get(groupId)?.name : undefined,
      ...origin,
      rot,
      side: pcb.layer === "bottom" ? "bottom" : "top",
      w: Math.max(
        0.15,
        cad[0]?.size?.x || (swap ? pcb.height : pcb.width) || 0,
      ),
      h: Math.max(
        0.15,
        cad[0]?.size?.y || (swap ? pcb.width : pcb.height) || 0,
      ),
      pcbComponentId: pcb.pcb_component_id,
      sourceComponentId: pcb.source_component_id,
      cadComponentIds: cad.map((component) => component.cad_component_id),
      nativePcb: pcb,
    })
  }
  return { board, parts, cadByPart }
}

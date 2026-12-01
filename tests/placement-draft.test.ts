import { expect, test } from "bun:test"
import { placementBoard } from "../src/example-data/placement-board"
import { BoardEdits } from "../src/lib/board-edits.js"
import { makePlacementDraft } from "../src/lib/placement-draft.js"
import {
  PlacementModel,
  reviseHistoryPlacement,
} from "../src/lib/placement-model.js"
import { readPlacementBoard } from "../src/lib/read-placement-board"

function session() {
  const circuit = structuredClone(placementBoard)
  const { parts, board } = readPlacementBoard(circuit)
  const boardEdits = new BoardEdits(circuit)
  const model = new PlacementModel(
    parts,
    { ...board, boardTitle: "Sensor hub" },
    boardEdits,
  )
  return { circuit, model, boardEdits }
}

test("commits an absolute group transform and keeps Circuit JSON unchanged", () => {
  const { circuit, model, boardEdits } = session()
  model.select(["pcb_U1", "pcb_C1"])
  expect(model.begin()).toBe(true)
  model.applyPlacement({ dx: 1, dy: 2, degrees: 90, flipSide: true })
  expect(model.commit()).toBe(true)

  const draft = makePlacementDraft(model, boardEdits, model.prompt())
  expect(draft.changes).toHaveLength(2)
  expect(draft.changes[0]).toEqual({
    reference: "U1",
    pcbComponentId: "pcb_U1",
    sourceComponentId: "source_U1",
    cadComponentIds: ["cad_U1"],
    before: { x: -9, y: -3, rotation: 0, side: "top" },
    after: { x: -0.5, y: -0.5, rotation: 90, side: "bottom" },
  })
  expect(draft.prompt).toContain("To (x -0.5 mm, y -0.5 mm), 90°, bottom side")
  expect(draft.prompt).toContain("source_U1, pcb_U1, cad_U1")

  model.undo()
  expect(model.changedIds).toEqual([])
  model.redo()
  expect(model.poses.pcb_U1.side).toBe("bottom")
  expect(circuit).toEqual(placementBoard)
})

test("keeps repeated reference designators addressable by PCB ID", () => {
  const { circuit } = session()
  const source = circuit.find(
    (element) =>
      element.type === "source_component" &&
      element.source_component_id === "source_U2",
  )
  if (source?.type !== "source_component")
    throw new Error("Fixture is missing U2.")
  source.name = "U1"
  const { parts } = readPlacementBoard(circuit)
  expect(
    parts.filter((part) => part.reference === "U1").map((part) => part.id),
  ).toEqual(["pcb_U1", "pcb_U2"])
})

test("revises only fields that later steps did not explicitly set", () => {
  const { model } = session()
  const id = "pcb_U1"
  model.select([id])
  model.translate(1, 0)
  model.rotate(90)
  model.translate(2, 0)

  const states = model.historyStates()
  const edited = reviseHistoryPlacement(states, 1, id, {
    x: 5,
    y: 3,
    rot: 0,
    side: "bottom",
  })
  expect(edited?.[2][id]).toEqual({ x: 5, y: 3, rot: 90, side: "bottom" })
  expect(edited?.[3][id]).toEqual({ x: -6, y: 3, rot: 90, side: "bottom" })
  expect(states[3][id]).toEqual({ x: -6, y: -3, rot: 90, side: "top" })
})

test("reports PCB geometry edits as separate before and after snapshots", () => {
  const { model, boardEdits } = session()
  model.begin([])
  model.previewBoard({ ...boardEdits.original, width: 44 })
  model.commit()
  boardEdits.sync(model.boardProposal)

  const { changes, board } = makePlacementDraft(
    model,
    boardEdits,
    boardEdits.prompt(),
  )
  expect(changes).toHaveLength(0)
  expect(board?.before.width).toBe(42)
  expect(board?.after.width).toBe(44)
  expect(board?.pcbBoardId).toBe("pcb_board_0")
})

test("includes pad-only parts and skips a via footprint proxy", () => {
  const { circuit } = session()
  const index = circuit.findIndex(
    (element) =>
      element.type === "cad_component" && element.cad_component_id === "cad_C1",
  )
  circuit.splice(index, 1)
  const pcb = circuit.find(
    (element) =>
      element.type === "pcb_component" && element.pcb_component_id === "pcb_C1",
  )
  if (pcb?.type !== "pcb_component") throw new Error("Fixture is missing C1.")
  circuit.push({
    ...pcb,
    pcb_component_id: "via_proxy",
    source_component_id: "source_manually_placed_via_0",
  })
  const { parts } = readPlacementBoard(circuit)
  expect(parts.find((part) => part.id === "pcb_C1")?.cadComponentIds).toEqual(
    [],
  )
  expect(parts.some((part) => part.id === "via_proxy")).toBe(false)
})

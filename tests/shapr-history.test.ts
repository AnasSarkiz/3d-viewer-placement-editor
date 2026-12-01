import { expect, test } from "bun:test"
import type { AnyCircuitElement } from "circuit-json"
import { placementBoard } from "../src/example-data/placement-board"
import { BoardEdits } from "../src/lib/board-edits"
import { makePlacementDraft } from "../src/lib/placement-draft"
import { PlacementModel } from "../src/lib/placement-model"
import { readPlacementBoard } from "../src/lib/read-placement-board"
import { ShaprHistory } from "../src/lib/shapr-history/model"

const chip = "pcb_U1",
  cap = "pcb_C1",
  jack = "pcb_J1"
function session(circuit: readonly AnyCircuitElement[] = placementBoard) {
  const { parts, board } = readPlacementBoard(circuit)
  const boardEdits = new BoardEdits(circuit, board)
  const model = new PlacementModel(
    parts,
    { ...board, boardTitle: "PCB" },
    boardEdits,
  )
  model.onChange = () => boardEdits.sync(model.boardProposal)
  const history = new ShaprHistory(model)
  const ids = () => history.document.steps.map((step) => step.id)
  function move(id: string, dx: number, dy = 0) {
    model.select([id])
    model.translate(dx, dy)
    return ids().at(-1)!
  }
  return { model, history, ids, move }
}

test("deleting nonadjacent features updates the draft and Undo restores its exact PCB IDs and prompt", () => {
  const { model, history, move, ids } = session()
  const first = move(chip, 2),
    second = move(cap, 3)
  model.rotate(90)
  const rotation = ids().at(-1)!
  const fourth = move(jack, 0, 5)
  const draft = makePlacementDraft(model)
  history.remove([first, rotation])
  expect(ids()).toEqual([second, fourth])
  expect(
    makePlacementDraft(model)
      .changes.map((change) => change.pcbComponentId)
      .sort(),
  ).toEqual([cap, jack].sort())
  expect(model.poses[cap].rot).toBe(0)
  model.undo()
  expect(makePlacementDraft(model)).toEqual(draft)
  model.redo()
  history.remove([second, fourth])
  expect(makePlacementDraft(model).prompt).toBe("")
})

test("relative moves replay from the revised pose while edited parameters and explicit targets stay absolute", () => {
  const { model, history, move } = session()
  const first = move(chip, 2),
    second = move(chip, 3)
  model.rotate(30)
  model.flip()
  history.suppress([first], true)
  expect(model.poses[chip]).toEqual({
    ...model.original[chip],
    x: -6,
    rot: 30,
    side: "bottom",
  })
  history.suppress([first], false)
  history.editPose(second, chip, {
    ...history.evaluate().rows[1].output.poses[chip],
    x: 14,
  })
  history.remove([first])
  expect(model.poses[chip].x).toBe(14)
  model.setAxes({ y: 12 })
  const explicit = history.document.steps.at(-1)!
  const extra = move(chip, 0, 1)
  history.move([extra], explicit.id)
  expect(model.poses[chip].y).toBe(12)
  expect(history.document.steps[0].title).toContain("U1")
})

test("an exact coordinate or rotation still holds after an earlier step is removed", () => {
  const { model, history, move, ids } = session()
  const first = move(chip, 2)
  const x = model.poses[chip].x
  model.setAxes({ x, y: 4 })
  model.rotate(90)
  const quarterTurn = ids().at(-1)!
  model.applyPlacement({ degrees: 60, absoluteFields: ["rot"] })
  history.remove([first, quarterTurn])
  expect(model.poses[chip]).toEqual({ x, y: 4, rot: 150, side: "top" })
})

test("replaying a group rotation rebuilds its pivot and a group parameter edit preserves later moves", () => {
  const { model, history, move } = session()
  const offset = move(chip, 2)
  model.select([chip, cap])
  model.rotate(90)
  history.remove([offset])
  const baseline = session()
  baseline.model.select([chip, cap])
  baseline.model.rotate(90)
  expect(model.poses).toEqual(baseline.model.poses)
  const turn = history.evaluate().rows[0],
    group = history.groupPose(turn)
  move(cap, 0, 2)
  history.editPose(turn.id, "", { ...group, x: group.x + 3, rot: 180 })
  baseline.model.translate(3, 0)
  baseline.model.rotate(90)
  baseline.move(cap, 0, 2)
  expect(model.poses).toEqual(baseline.model.poses)
  expect(history.groupPose(history.evaluate().rows[0]).rot).toBe(180)
})

test("new placements insert at a breakpoint and merging keeps only the displayed placement", () => {
  const { model, history, move, ids } = session()
  const first = move(chip, 1),
    second = move(cap, 3)
  history.breakpoint(first)
  expect(history.evaluate().rows[1].pending).toBe(true)
  move(jack, 0, 4)
  const added = ids()[1]
  expect(ids()).toEqual([first, added, second])
  expect(history.document.breakpoint).toBe(added)
  const draft = makePlacementDraft(model)
  history.merge()
  expect(ids()).toEqual([])
  expect(makePlacementDraft(model)).toEqual(draft)
  model.undo()
  history.remove([first, added])
  expect(history.document.breakpoint).toBe(0)
  expect(makePlacementDraft(model).prompt).toBe("")
  history.breakpoint(null)
  expect(model.changedIds).toEqual([cap])
})

test("nested feature groups move together and their metadata can be undone", () => {
  const { model, history, move, ids } = session()
  const first = move(chip, 1),
    second = move(cap, 2),
    third = move(jack, 3)
  history.rename(first, "Fine adjustment")
  history.duplicate([first])
  const copy = ids()[1]
  expect(model.poses[chip].x - model.original[chip].x).toBe(2)
  history.group([first, copy], "Fine adjustments")
  const inner = history.document.steps[0].path[0]
  history.group([first, copy, second], "Assembly")
  const outer = history.document.steps[0].path[0]
  history.renameGroup(inner, "Offsets")
  history.move([first, copy, second], null, [], outer)
  expect(ids()).toEqual([third, first, copy, second])
  expect(history.document.steps[1].path).toEqual([outer, inner])
  history.ungroup(inner)
  expect(history.document.steps[1].path).toEqual([outer])
  model.undo()
  expect(history.document.groups[inner]).toBe("Offsets")
  expect(history.document.steps[1].title).toBe("Fine adjustment")
})

test("a reordered lock blocks its dependent feature until the lock is moved or suppressed", () => {
  const { model, history, move, ids } = session()
  const movement = move(chip, 2)
  model.setLocked([chip], true)
  const lock = ids().at(-1)!
  history.move([lock], movement)
  expect(history.evaluate().rows[1].error).toContain("U1 is locked")
  expect(model.changedIds).toEqual([])
  history.suppress([lock], true)
  expect(history.evaluate().rows[1].error).toBe("")
  expect(model.poses[chip].x - model.original[chip].x).toBe(2)
  history.suppress([lock], false)
  history.move([lock], null)
  expect(model.locked.has(chip)).toBe(true)
  expect(model.changedIds).toEqual([chip])
})

test("board edits use the mechanical prompt and can be suppressed independently of a footprint", () => {
  const { model, history, move, ids } = session()
  const base = model.boardEdits.original
  model.begin([])
  model.previewBoard({ ...base, width: base.width + 3 })
  model.commit()
  const boardStep = ids()[0]
  move(chip, 2)
  const draft = makePlacementDraft(model)
  expect(draft.board?.after.width).toBe(base.width + 3)
  history.suppress([boardStep], true)
  expect(makePlacementDraft(model).board).toBeUndefined()
  expect(model.changedIds).toEqual([chip])
  model.undo()
  expect(makePlacementDraft(model)).toEqual(draft)
})

test("a cancelled or zero-distance gesture has no history entry, and starting fresh clears Undo and the draft", () => {
  const { model, history, move, ids } = session()
  move(chip, 1)
  model.begin([chip])
  model.translate(2, 0)
  model.translate(0, 0)
  expect(model.commit()).toBe(false)
  model.begin([chip])
  model.translate(6, 0)
  model.cancel()
  expect(ids()).toHaveLength(1)
  move(cap, 2)
  model.undo()
  history.rename(ids()[0], "Shift")
  expect(model.canRedo).toBe(false)
  history.clear()
  expect(ids()).toEqual([])
  expect(makePlacementDraft(model).prompt).toBe("")
  expect(model.canUndo).toBe(false)
  expect(session().ids()).toEqual([])
})

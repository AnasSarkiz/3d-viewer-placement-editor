import { expect, test } from "bun:test"
import { BoxGeometry, Mesh, MeshStandardMaterial } from "three"
import { createComponentBody } from "../src/lib/component-body"
import { PartHighlights } from "../src/lib/placement-feedback"
import type { Pose } from "../src/lib/placement-types"

test("checks the edge from the displayed pose when a model finishes loading after a move", () => {
  const board = { width: 20, height: 16 }
  const captured: Pose = { x: 8, y: 1, rot: 90, side: "bottom" }
  const mesh = new Mesh(new BoxGeometry(4, 2, 1))
  mesh.position.set(captured.x, captured.y, -1)
  mesh.rotation.z = Math.PI / 2
  const body = createComponentBody([mesh], captured)!

  expect(body.outsideOutline(captured, board)).toBeNull()
  expect(body.outsideOutline({ ...captured, x: 9 }, board)).toBeNull()
  expect(body.outsideOutline({ ...captured, x: 9.01 }, board)).toBeTruthy()
  expect(
    body.outsideOutline({ ...captured, x: 8.5, rot: 0 }, board),
  ).toBeTruthy()
  expect(
    body.outsideOutline({ ...captured, x: 0, side: "top" }, board),
  ).toBeNull()
})

test("an off-board rotation keeps the red tint and restores shared materials independently", () => {
  const original = new MeshStandardMaterial({ color: "white" })
  const part = new Mesh(new BoxGeometry(), original)
  const neighbor = part.clone()
  const highlights = new PartHighlights(
    new Map([
      ["part", [part]],
      ["neighbor", [neighbor]],
    ]),
  )

  highlights.update(new Map([["part", "obstruction"]]))
  const red = part.material
  expect(red.color.r).toBeGreaterThan(red.color.g)
  expect(neighbor.material).toBe(original)

  highlights.update(
    new Map([
      ["part", "off-board-rotation"],
      ["neighbor", "obstruction"],
    ]),
    0.5,
  )
  expect(part.material.color.equals(red.color)).toBe(true)
  expect(part.material.opacity).toBe(0.5)
  expect(neighbor.material.opacity).toBe(1)

  highlights.update(new Map([["neighbor", "obstruction"]]))
  expect(part.material).toBe(original)
  expect(neighbor.material).toBe(red)
  highlights.dispose()
  expect(neighbor.material).toBe(original)
})

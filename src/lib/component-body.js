import { Vector3 } from "three"
import { footprintCrossesEdge, onBoard } from "./board-boundary.js"
import { footprintFrame } from "./placement-geometry.js"

export function convexHull(points) {
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  const sorted = points.filter(
    (p, i) => !i || p.x !== points[i - 1].x || p.y !== points[i - 1].y,
  )
  if (sorted.length <= 2) return sorted
  function chain(ordered) {
    const result = []
    for (const p of ordered) {
      while (result.length >= 2) {
        const a = result.at(-2),
          b = result.at(-1)
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break
        result.pop()
      }
      result.push(p)
    }
    result.pop()
    return result
  }
  return chain(sorted).concat(chain(sorted.reverse()))
}

// Capture the authored mesh matrices before a saved placement is applied. Mesh
// positions already include supplier offsets and the native viewer's alignment.
export function createComponentBody(roots) {
  const pieces = []
  for (const root of roots) {
    root.updateWorldMatrix(true, true)
    root.traverseVisible((mesh) => {
      if (!mesh.isMesh || mesh.userData.placementLoading) return
      const geometry = mesh.geometry,
        positions = geometry?.getAttribute("position")
      if (!positions) return
      const index = geometry.getIndex(),
        count = index?.count ?? positions.count
      const { start, count: limit } = geometry.drawRange
      const ranges = Array.isArray(mesh.material)
        ? geometry.groups.filter((g) => mesh.material[g.materialIndex]?.visible)
        : mesh.material?.visible
          ? [{ start: 0, count }]
          : []
      for (const group of ranges) {
        const first = Math.max(start, group.start),
          last = Math.min(count, start + limit, group.start + group.count)
        if (last - first >= 3)
          pieces.push({
            positions,
            index,
            first,
            last,
            matrix: mesh.matrixWorld.clone(),
          })
      }
    })
  }
  if (!pieces.length) return null
  const v = new Vector3()
  function vertex(piece, i) {
    v.fromBufferAttribute(
      piece.positions,
      piece.index ? piece.index.getX(i) : i,
    ).applyMatrix4(piece.matrix)
    return { x: v.x, y: v.y }
  }
  let hull
  return {
    outsideOutline(part, pose, board, box) {
      // Most parts stay far from the perimeter. Their broad-phase XY box can
      // prove containment even though it cannot prove an overhang.
      if (box && !box.isEmpty()) {
        const { min, max } = box
        const corners = [
          { x: min.x, y: min.y },
          { x: max.x, y: min.y },
          { x: max.x, y: max.y },
          { x: min.x, y: max.y },
        ]
        if (!footprintCrossesEdge(corners, board)) return null
      }
      if (!hull) {
        const points = []
        for (const piece of pieces)
          for (let i = piece.first; i < piece.last; i++)
            points.push(vertex(piece, i))
        hull = convexHull(points)
      }
      const transform = footprintFrame(part, pose).apply,
        outline = hull.map(transform)
      if (!footprintCrossesEdge(outline, board)) return null
      if (outline.some((p) => !onBoard(p, board))) return outline
      // A concave board can have a notch in the empty gap between pins.
      // Only the actual projected triangles can resolve this case.
      for (const piece of pieces) {
        for (let i = piece.first; i + 2 < piece.last; i += 3) {
          const face = [i, i + 1, i + 2].map((j) => transform(vertex(piece, j)))
          if (footprintCrossesEdge(face, board)) return outline
        }
      }
      return null
    },
  }
}

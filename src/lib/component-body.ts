import {
  Mesh,
  Vector3,
  type Box3,
  type BufferAttribute,
  type InterleavedBufferAttribute,
  type Matrix4,
  type Object3D,
} from "three"
import {
  isFootprintOffBoard,
  onBoard,
  type BoardBoundary,
} from "./board-boundary"
import { footprintFrame } from "./placement-geometry"
import type { Point, Pose } from "./placement-types"

interface MeshPiece {
  positions: BufferAttribute | InterleavedBufferAttribute
  index: BufferAttribute | null
  first: number
  last: number
  matrix: Matrix4
}

export function convexHull<T extends Point>(points: T[]) {
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  const sorted = points.filter(
    (p, i) => !i || p.x !== points[i - 1].x || p.y !== points[i - 1].y,
  )
  if (sorted.length <= 2) return sorted
  function chain(ordered: T[]) {
    const result: T[] = []
    for (const p of ordered) {
      while (result.length >= 2) {
        const a = result[result.length - 2],
          b = result[result.length - 1]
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

// A supplier model can finish loading after the component has already moved.
// Its world-space vertices and the placement they were captured at must agree.
export function createComponentBody(
  roots: readonly Object3D[],
  capturedAt: Pose,
) {
  const pieces: MeshPiece[] = []
  for (const root of roots) {
    root.updateWorldMatrix(true, true)
    root.traverseVisible((mesh) => {
      if (!(mesh instanceof Mesh) || mesh.userData.placementLoading) return
      const geometry: import("three").BufferGeometry = mesh.geometry,
        positions = geometry?.getAttribute("position")
      if (!positions) return
      const index = geometry.getIndex(),
        count = index?.count ?? positions.count
      const { start, count: limit } = geometry.drawRange
      const ranges = Array.isArray(mesh.material)
        ? geometry.groups.filter(
            (g) => mesh.material[g.materialIndex ?? 0]?.visible,
          )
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
  function vertex(piece: MeshPiece, i: number) {
    v.fromBufferAttribute(
      piece.positions,
      piece.index ? piece.index.getX(i) : i,
    ).applyMatrix4(piece.matrix)
    return { x: v.x, y: v.y }
  }
  const sample = vertex(pieces[0], pieces[0].first)
  let hull: Point[] | undefined
  return {
    isOffBoard(pose: Pose, board: BoardBoundary, box?: Box3) {
      const transform = footprintFrame(capturedAt, pose).apply
      if (onBoard(transform(sample), board)) return false
      // A disjoint bounding box rules out contact with every mesh in the part.
      if (box && !box.isEmpty()) {
        const { min, max } = box
        const corners = [
          { x: min.x, y: min.y },
          { x: max.x, y: min.y },
          { x: max.x, y: max.y },
          { x: min.x, y: max.y },
        ]
        if (isFootprintOffBoard(corners, board)) return true
      }
      if (!hull) {
        const points = []
        for (const piece of pieces)
          for (let i = piece.first; i < piece.last; i++)
            points.push(vertex(piece, i))
        hull = convexHull(points)
      }
      const outline = hull.map(transform)
      if (outline.some((p) => onBoard(p, board))) return false
      if (isFootprintOffBoard(outline, board)) return true
      // The perimeter can pass between pins or through a gap in the housing.
      // Check the actual faces when only the convex hull appears to overlap.
      for (const piece of pieces) {
        for (let i = piece.first; i + 2 < piece.last; i += 3) {
          const face = [i, i + 1, i + 2].map((j) => transform(vertex(piece, j)))
          if (!isFootprintOffBoard(face, board)) return false
        }
      }
      return true
    },
  }
}

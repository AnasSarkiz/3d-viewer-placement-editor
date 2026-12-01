import type { Box3, Intersection, Object3D, Ray, Vector3 } from "three"
import type { BoardSide } from "../types"
import { onBoard } from "./board-boundary"
import { convexHull } from "./component-body"
import type { NativeViewer } from "./native-viewer"
import type { PlacementModel } from "./placement-model"
import { footprintCorners } from "./placement-transform"
import type { Point, Pose } from "./placement-types"
import type { PlacementPart } from "./read-placement-board"
import type { PointerLocation } from "./viewport-gesture"
import type { ViewportProjection } from "./viewport-projection"

const DEG = Math.PI / 180
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export interface HitFace {
  outline: Point[]
  left: number
  right: number
  top: number
  bottom: number
}

export interface PlacementFaces {
  selectedFaces: ReadonlyMap<string, HitFace>
  originalFaces: ReadonlyMap<string, HitFace & { z: number }>
}

export interface PickedPart {
  id: string
  z: number
  mesh?: boolean
  original?: boolean
}

export function partExtentZ(box: Box3 | undefined, pose: Pose, half: number) {
  const side = pose.side === "top" ? 1 : -1
  if (!box || box.isEmpty()) return side * (half + 0.15)
  return side > 0
    ? Math.max(half, box.max.z) + 0.07
    : Math.min(-half, box.min.z) - 0.07
}
export function polygonIntersectsMarquee(
  corners: readonly Point[],
  rect: Point & { halfWidth: number; halfHeight: number },
) {
  // A convex projection and a rectangle intersect when their projections
  // overlap on the rectangle axes and on all polygon edge normals.
  function overlapsOnAxis(nx: number, ny: number) {
    const radius =
      Math.abs(nx) * rect.halfWidth + Math.abs(ny) * rect.halfHeight
    const tolerance = Math.hypot(nx, ny) * 1e-7
    const projections = corners.map(
      (p) => (p.x - rect.x) * nx + (p.y - rect.y) * ny,
    )
    return (
      Math.min(...projections) <= radius + tolerance &&
      Math.max(...projections) >= -radius - tolerance
    )
  }
  if (!overlapsOnAxis(1, 0) || !overlapsOnAxis(0, 1)) return false
  return corners.every((corner, i) => {
    const next = corners[(i + 1) % corners.length]
    return overlapsOnAxis(next.y - corner.y, corner.x - next.x)
  })
}

export class ViewportPicking {
  private readonly partByCadId: Map<string, string>

  constructor(
    private readonly native: NativeViewer,
    private readonly model: PlacementModel,
    private readonly boxes: ReadonlyMap<string, Box3>,
    private readonly projection: ViewportProjection,
    private readonly faces: PlacementFaces,
    private readonly half: number,
  ) {
    this.partByCadId = new Map(
      model.parts.flatMap((part) =>
        part.cadComponentIds.map((id) => [id, part.id]),
      ),
    )
  }

  pick(p: PointerLocation): PickedPart | null {
    const ray = this.projection.ray(p),
      side = this.projection.visibleSide(),
      sign = side === "top" ? 1 : -1
    const roots: Object3D[] = []
    for (const [id, box] of this.boxes) {
      if (
        !this.model.isVisible(id) ||
        this.model.poses[id].side !== side ||
        box.isEmpty() ||
        !ray.intersectsBox(box)
      )
        continue
      roots.push(...(this.native.roots.get(id) ?? []))
    }
    if (roots.length) {
      let pick = this.firstVisibleMesh(
        this.projection.raycaster.intersectObjects(roots, true),
        side,
      )
      // A mesh point between the camera and the board face cannot be occluded
      // by the PCB. Through-hole geometry deeper than the face needs the full
      // board/hole intersection to distinguish a real opening from solid FR4.
      if (
        pick &&
        (sign * pick.z < this.half || sign * ray.origin.z < this.half)
      ) {
        pick = this.firstVisibleMesh(
          this.projection.raycaster.intersectObjects(
            [...this.native.getBoardObjects(), ...roots],
            true,
          ),
          side,
        )
      }
      if (pick) return pick
    }
    const id = this.nearestFootprint(p, ray, side)
    if (id) return { id, z: sign * this.half }
    return this.originalAt(p)
  }
  private firstVisibleMesh(
    hits: Intersection[],
    side: BoardSide,
  ): PickedPart | null {
    for (const hit of hits) {
      if (!(hit.object instanceof this.native.THREE.Mesh)) continue
      let ref: string | undefined,
        board = false,
        visible = true
      for (let node: Object3D | null = hit.object; node; node = node.parent) {
        if (!node.visible) {
          visible = false
          break
        }
        ref ??=
          node.userData.placementPartId ??
          this.partByCadId.get(node.userData.cad_component_id)
        if (node.userData.pcb_board_id || node.name === "board-geom")
          board = true
      }
      if (!visible) continue
      if (
        ref &&
        this.model.isVisible(ref) &&
        this.model.poses[ref].side === side
      )
        return { id: ref, z: hit.point.z, mesh: true }
      if (board) break
    }
    return null
  }
  private nearestFootprint(p: PointerLocation, ray: Ray, side: BoardSide) {
    // The footprint includes the solder lands. A narrow halo in CSS pixels
    // keeps tiny SMDs reachable at any zoom or device pixel ratio.
    if (Math.abs(ray.direction.z) < 0.035) return null
    const z = side === "top" ? this.half : -this.half
    const t = (z - ray.origin.z) / ray.direction.z
    if (t <= 0) return null
    const { camera, THREE } = this.native,
      rect = this.native.canvas.getBoundingClientRect()
    const point = new THREE.Vector3(),
      plane = ray.at(t, new THREE.Vector3())
    const unitsPerPixel =
      camera instanceof THREE.PerspectiveCamera
        ? (2 * t * Math.tan((camera.fov * DEG) / 2)) / rect.height
        : (camera.top - camera.bottom) / (camera.zoom * rect.height)
    const slop = p.touch ? 7 : 4
    const worldSlop = (slop * unitsPerPixel) / Math.abs(ray.direction.z)
    let best: string | null = null,
      lowest = Infinity,
      nearestCenter = Infinity
    for (const part of this.model.parts) {
      const pose = this.model.poses[part.id]
      if (!this.model.isVisible(part.id) || pose.side !== side) continue
      const sourceCenter = part.nativePcb?.center ?? part
      const radius =
        Math.hypot(part.w, part.h) / 2 +
        Math.hypot(sourceCenter.x - part.x, sourceCenter.y - part.y) +
        worldSlop
      if (
        Math.abs(pose.x - plane.x) > radius ||
        Math.abs(pose.y - plane.y) > radius
      )
        continue
      const corners = footprintCorners(part, pose).map((c) => {
        point.set(c.x, c.y, z).project(camera)
        return {
          x: ((1 + point.x) * rect.width) / 2,
          y: ((1 - point.y) * rect.height) / 2,
        }
      })
      let edge = 0
      if (!onBoard(p, { outline: corners })) {
        if (Math.max(part.w, part.h) > 4.5) continue
        edge = Infinity
        for (let i = 0; i < 4; i++) {
          const a = corners[i],
            b = corners[(i + 1) % 4],
            dx = b.x - a.x,
            dy = b.y - a.y
          const u = clamp(
            ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
            0,
            1,
          )
          edge = Math.min(
            edge,
            Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy),
          )
        }
        if (edge > slop) continue
      }
      const cx = corners.reduce((sum, q) => sum + q.x, 0) / 4,
        cy = corners.reduce((sum, q) => sum + q.y, 0) / 4
      const centerDistance = Math.hypot(p.x - cx, p.y - cy)
      if (
        edge < lowest ||
        (Math.abs(edge - lowest) < 0.01 && centerDistance < nearestCenter)
      ) {
        best = part.id
        lowest = edge
        nearestCenter = centerDistance
      }
    }
    return best
  }
  highlightedAt(p: Point) {
    for (const [id, face] of this.faces.selectedFaces) {
      if (
        p.x < face.left ||
        p.x > face.right ||
        p.y < face.top ||
        p.y > face.bottom
      )
        continue
      if (onBoard(p, face) && this.model.selected.includes(id)) return id
    }
    return null
  }
  private originalAt(p: Point): PickedPart | null {
    for (const [id, face] of this.faces.originalFaces) {
      if (!this.model.isVisible(id)) continue
      if (
        p.x >= face.left &&
        p.x <= face.right &&
        p.y >= face.top &&
        p.y <= face.bottom &&
        onBoard(p, face)
      )
        return { id, z: face.z, original: true }
    }
    return null
  }
  marqueeOutline(part: PlacementPart, side: BoardSide) {
    const pose = this.model.poses[part.id],
      sign = side === "top" ? 1 : -1
    const points: Point[] = [],
      v = new this.native.THREE.Vector3()
    for (const root of this.native.roots.get(part.id) ?? [])
      root.traverseVisible((mesh) => {
        if (
          !(mesh instanceof this.native.THREE.Mesh) ||
          mesh.userData.placementLoading ||
          !mesh.geometry
        )
          return
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
        const bounds = mesh.geometry.boundingBox
        if (!bounds || bounds.isEmpty()) return
        // Project the mesh boxes from their actual orientations. A tall USB
        // shell includes both its lid and its front face in an oblique view.
        // Ignore meshes wholly behind the PCB, e.g. pins on the reverse face.
        const vertices: Vector3[] = []
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) {
              vertices.push(
                v.set(x, y, z).applyMatrix4(mesh.matrixWorld).clone(),
              )
            }
        if (vertices.every((p) => sign * p.z < this.half - 0.02)) return
        for (const p of vertices)
          points.push(
            this.projection.project(
              p.x,
              p.y,
              sign * Math.max(this.half, sign * p.z),
            ),
          )
      })
    const outline = convexHull(points)
    return outline.length >= 3
      ? outline
      : footprintCorners(part, pose).map((point) =>
          this.projection.project(
            point.x,
            point.y,
            partExtentZ(this.boxes.get(part.id), pose, this.half),
          ),
        )
  }
}

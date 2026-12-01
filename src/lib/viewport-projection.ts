import type { BoardSide } from "../types"
import type { NativeViewer } from "./native-viewer"
import type { Point, Point3 } from "./placement-types"
import type { PointerLocation, PointerPosition } from "./viewport-gesture"

export class ViewportProjection {
  width = 1
  height = 1
  readonly raycaster: InstanceType<NativeViewer["THREE"]["Raycaster"]>

  constructor(private readonly native: NativeViewer) {
    this.raycaster = new native.THREE.Raycaster()
  }

  updateSize() {
    const rect = this.native.canvas.getBoundingClientRect()
    this.width = rect.width
    this.height = rect.height
  }

  point(event: PointerPosition, fallbackPointer: number): PointerLocation {
    const rect = this.native.canvas.getBoundingClientRect()
    return {
      x: (event.clientX ?? rect.left) - rect.left,
      y: (event.clientY ?? rect.top) - rect.top,
      shift: Boolean(event.shiftKey),
      add: Boolean(event.shiftKey || event.ctrlKey || event.metaKey),
      increment: Boolean(event.ctrlKey || event.metaKey),
      freeRotation: Boolean(event.altKey),
      id: event.pointerId ?? fallbackPointer,
      touch: event.pointerType === "touch",
      buttons: event.buttons ?? 0,
    }
  }

  visibleSide(): BoardSide {
    const { camera, controls, THREE } = this.native
    const planeZ =
      camera instanceof THREE.PerspectiveCamera ? 0 : controls.target.z
    return camera.position.z >= planeZ ? "top" : "bottom"
  }

  project(x: number, y: number, z: number): Point3 {
    const { THREE, camera } = this.native
    const point = new THREE.Vector3(x, y, z).project(camera)
    return {
      x: ((point.x + 1) * this.width) / 2,
      y: ((1 - point.y) * this.height) / 2,
      z: point.z,
    }
  }

  ray(point: Point) {
    const { THREE, camera } = this.native
    camera.updateMatrixWorld()
    const rect = this.native.canvas.getBoundingClientRect()
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        (2 * point.x) / rect.width - 1,
        1 - (2 * point.y) / rect.height,
      ),
      camera,
    )
    return this.raycaster.ray
  }

  plane(point: Point, z: number): Point | null {
    const ray = this.ray(point)
    if (Math.abs(ray.direction.z) < 0.035) return null
    const distance = (z - ray.origin.z) / ray.direction.z
    return {
      x: ray.origin.x + distance * ray.direction.x,
      y: ray.origin.y + distance * ray.direction.y,
    }
  }
}

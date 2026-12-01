import type { CadViewport } from "@tscircuit/3d-viewer"
import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import type { PlacementBoard } from "./read-placement-board"

export type ViewName =
  | "Perspective"
  | "Isometric"
  | "Custom"
  | "Top"
  | "Bottom"
  | "Underside"
  | "Front"
  | "Back"
  | "Right"
  | "Left"
export type Projection = "orthographic" | "perspective"
type Camera = THREE.PerspectiveCamera | THREE.OrthographicCamera

export interface PlacementCameraOptions {
  onProjectionChange?: (projection: Projection) => void
  onZoomChange?: (percent: number) => void
  onViewChange?: (view: ViewName) => void
}

function placementCamera(camera: THREE.Camera): Camera {
  if (
    camera instanceof THREE.PerspectiveCamera ||
    camera instanceof THREE.OrthographicCamera
  )
    return camera
  throw new Error("The CAD viewport provided an unsupported camera.")
}

function projectionOf(camera: Camera): Projection {
  return camera instanceof THREE.PerspectiveCamera
    ? "perspective"
    : "orthographic"
}

export function createPlacementCamera(
  viewport: CadViewport,
  board: PlacementBoard["board"],
  callbacks: PlacementCameraOptions,
) {
  const { canvas, requestRender } = viewport
  let camera = placementCamera(viewport.camera)
  const controls = new OrbitControls(camera, canvas)
  controls.enabled = false
  controls.enableDamping = true
  controls.dampingFactor = 0.14
  const boardCenter = new THREE.Vector3(
    board.center?.x ?? 0,
    board.center?.y ?? 0,
    0,
  )
  const spans = { x: board.width, y: board.height }
  const boardUp = new THREE.Vector3(0, 0, 1)
  const iso = new THREE.Vector3(0.24, -0.54, 1).normalize()
  const directions: Record<string, THREE.Vector3> = {
    Perspective: iso,
    Isometric: iso,
    Top: new THREE.Vector3(0, -0.0001, 1).normalize(),
    Bottom: new THREE.Vector3(0, -0.0001, -1).normalize(),
    Underside: new THREE.Vector3(0.24, -0.54, -1).normalize(),
    Right: new THREE.Vector3(1, 0, 0),
    Left: new THREE.Vector3(-1, 0, 0),
    Front: new THREE.Vector3(0, -1, 0),
    Back: new THREE.Vector3(0, 1, 0),
  }
  let view: ViewName = "Top",
    zoom = 1,
    nominalDistance = 1,
    animation = 0,
    suppressChanges = false,
    destroyed = false
  const direction = () =>
    camera.position.clone().sub(controls.target).normalize()
  const framedSize = new THREE.Vector3(spans.x, spans.y, 7)
  const fieldOfView = 36
  const tangent = Math.tan(THREE.MathUtils.degToRad(fieldOfView / 2))
  const distanceFor = (dir: THREE.Vector3, cameraUp = camera.up) => {
    const aspect =
      Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight)
    const right = cameraUp.clone().cross(dir)
    if (right.lengthSq() < 1e-12) right.set(1, 0, 0)
    else right.normalize()
    const up = dir.clone().cross(right).normalize()
    let required = 1
    for (const x of [-framedSize.x / 2, framedSize.x / 2])
      for (const y of [-framedSize.y / 2, framedSize.y / 2])
        for (const z of [-framedSize.z / 2, framedSize.z / 2]) {
          const p = new THREE.Vector3(x, y, z),
            depth = p.dot(dir)
          required = Math.max(
            required,
            depth + Math.abs(p.dot(right)) / (tangent * aspect * 0.89),
            depth + Math.abs(p.dot(up)) / (tangent * 0.88),
          )
        }
    return required
  }
  const place = (dir: THREE.Vector3, center: THREE.Vector3, level: number) => {
    suppressChanges = true
    nominalDistance = distanceFor(dir)
    controls.target.copy(center)
    if (camera instanceof THREE.OrthographicCamera) {
      const equivalentHeight = 2 * nominalDistance * tangent
      camera.zoom = ((camera.top - camera.bottom) / equivalentHeight) * level
      camera.position.copy(center).addScaledVector(dir, 85)
    } else
      camera.position.copy(center).addScaledVector(dir, nominalDistance / level)
    camera.updateProjectionMatrix()
    camera.lookAt(center)
    controls.update()
    camera.updateMatrixWorld()
    suppressChanges = false
  }
  if (camera instanceof THREE.PerspectiveCamera) camera.fov = fieldOfView
  camera.up.copy(boardUp)
  place(directions.Top, boardCenter, 1)
  let directionTarget: THREE.Vector3 | null = null
  const stopTween = () => {
    if (animation) {
      cancelAnimationFrame(animation)
      animation = 0
    }
    directionTarget = null
  }
  function setView(name: ViewName) {
    const to = directions[name]
    if (!to) return
    stopTween()
    directionTarget = to
    view = name
    callbacks.onViewChange?.(name)
    const target = controls.target.clone(),
      t0 = performance.now()
    const distance = camera.position.distanceTo(target)
    const startHeight =
      camera instanceof THREE.OrthographicCamera
        ? (camera.top - camera.bottom) / (2 * camera.zoom)
        : distance * tangent
    const framedDistance = distanceFor(to, boardUp)
    const targetHeight = (framedDistance * tangent) / zoom
    const from = camera.quaternion.clone()
    const toOrientation = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(to, new THREE.Vector3(), boardUp),
    )
    const orientation = new THREE.Quaternion(),
      offset = new THREE.Vector3()
    const advance = (t: number) => {
      const u = Math.min(1, Math.max(0, (t - t0) / 225)),
        ease = u * u * (3 - 2 * u)
      orientation.copy(from).slerp(toOrientation, ease)
      suppressChanges = true
      const halfHeight = THREE.MathUtils.lerp(startHeight, targetHeight, ease)
      if (camera instanceof THREE.OrthographicCamera) {
        camera.zoom = (camera.top - camera.bottom) / (2 * halfHeight)
        camera.updateProjectionMatrix()
      }
      camera.position
        .copy(target)
        .addScaledVector(
          offset.set(0, 0, 1).applyQuaternion(orientation),
          camera instanceof THREE.OrthographicCamera
            ? distance
            : halfHeight / tangent,
        )
      camera.up.set(0, 1, 0).applyQuaternion(orientation)
      controls.update()
      camera.updateMatrixWorld()
      requestRender()
      suppressChanges = false
      if (u < 1) animation = requestAnimationFrame(advance)
      else {
        animation = 0
        directionTarget = null
        nominalDistance = framedDistance
        previousDir.copy(direction())
      }
    }
    animation = requestAnimationFrame(advance)
  }
  let requestedProjection = projectionOf(camera)
  const getProjection = () => requestedProjection
  function setProjection(mode: Projection) {
    if (mode === requestedProjection) return
    stopCameraMotion()
    requestedProjection = mode
    viewport.setProjection(mode)
  }
  const toggleProjection = () =>
    setProjection(
      requestedProjection === "perspective" ? "orthographic" : "perspective",
    )

  function zoomBy(factor: number) {
    const next = THREE.MathUtils.clamp(zoom * factor, 0.13, 16),
      ratio = next / zoom
    suppressChanges = true
    if (camera instanceof THREE.OrthographicCamera) camera.zoom *= ratio
    else
      camera.position
        .sub(controls.target)
        .divideScalar(ratio)
        .add(controls.target)
    camera.updateProjectionMatrix()
    controls.update()
    camera.updateMatrixWorld()
    zoom = next
    suppressChanges = false
    callbacks.onZoomChange?.(Math.round(zoom * 100))
  }
  function fit(bounds?: THREE.Box3) {
    const to = directionTarget?.clone() ?? direction()
    if (directionTarget) camera.up.copy(boardUp)
    stopTween()
    const center = bounds?.getCenter(new THREE.Vector3()) ?? boardCenter
    if (bounds) bounds.getSize(framedSize)
    else framedSize.set(spans.x, spans.y, 7)
    zoom = 1
    place(to, center, zoom)
    callbacks.onZoomChange?.(100)
  }
  let previousDir = direction()
  const startNavigation = () => {
    if (animation) {
      stopTween()
      view = "Custom"
      callbacks.onViewChange?.(view)
    }
    previousDir.copy(direction())
  }
  function stopCameraMotion() {
    startNavigation()
    if (!controls.enableDamping) return
    // Flush the native controller's remaining inertia, then put the camera
    // back at the precise pose where the user grabbed the scene.
    const position = camera.position.clone(),
      target = controls.target.clone()
    suppressChanges = true
    try {
      controls.enableDamping = false
      controls.update()
      camera.position.copy(position)
      controls.target.copy(target)
      controls.update()
      camera.updateMatrixWorld()
    } finally {
      controls.enableDamping = true
      suppressChanges = false
    }
  }
  const changeNavigation = () => {
    if (suppressChanges || animation || destroyed) return
    const d = direction(),
      dist = camera.position.distanceTo(controls.target)
    if (previousDir.distanceToSquared(d) > 1e-8 && view !== "Custom") {
      view = "Custom"
      callbacks.onViewChange?.(view)
    }
    previousDir.copy(d)
    const level =
      camera instanceof THREE.OrthographicCamera
        ? (camera.zoom * (2 * nominalDistance * tangent)) /
          (camera.top - camera.bottom)
        : THREE.MathUtils.clamp(nominalDistance / Math.max(1, dist), 0.1, 20)
    if (Math.round(level * 100) !== Math.round(zoom * 100)) {
      zoom = level
      callbacks.onZoomChange?.(Math.round(zoom * 100))
    }
  }
  controls.addEventListener("start", startNavigation)
  controls.addEventListener("change", changeNavigation)
  controls.addEventListener("change", requestRender)

  const lastSize = new THREE.Vector2(canvas.clientWidth, canvas.clientHeight)
  const stopObserving = viewport.subscribeFrame(() => {
    const next = placementCamera(viewport.camera)
    if (next !== camera) {
      const dir = direction()
      const distance = camera.position.distanceTo(controls.target)
      const halfHeight =
        camera instanceof THREE.OrthographicCamera
          ? (camera.top - camera.bottom) / (2 * camera.zoom)
          : distance * tangent
      suppressChanges = true
      camera = next
      controls.object = next
      if (next instanceof THREE.OrthographicCamera) {
        next.zoom =
          (next.top - next.bottom) / (2 * Math.max(halfHeight, 0.0001))
      } else {
        next.fov = fieldOfView
        next.zoom = 1
        next.position
          .copy(controls.target)
          .addScaledVector(dir, halfHeight / tangent)
      }
      next.updateProjectionMatrix()
      controls.update()
      next.updateMatrixWorld()
      suppressChanges = false
      callbacks.onProjectionChange?.(projectionOf(next))
      controls.dispatchEvent({ type: "change" })
    }

    // CadViewport sizes the renderer. Reframe the editor view for its new aspect.
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (w && h && (lastSize.x !== w || lastSize.y !== h)) {
      lastSize.set(w, h)
      place(direction(), controls.target.clone(), zoom)
    }
  })

  return {
    controls,
    get camera() {
      return camera
    },
    setView,
    zoomBy,
    fit,
    getProjection,
    setProjection,
    toggleProjection,
    stopCameraMotion,
    dispose() {
      if (destroyed) return
      destroyed = true
      stopTween()
      stopObserving()
      controls.dispose()
    },
  }
}

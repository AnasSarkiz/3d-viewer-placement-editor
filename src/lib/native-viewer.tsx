import { CadViewer, type CadViewerProps } from "@tscircuit/3d-viewer"
import type { AnyCircuitElement } from "circuit-json"
import type { ManifoldToplevel } from "manifold-3d"
import makeManifold from "manifold-3d/manifold.js"
import manifoldWasm from "manifold-3d/manifold.wasm"
import type { ComponentType } from "react"
import { createRoot } from "react-dom/client"
import * as THREE from "three"
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import type { BoardSide } from "../types"
import type { Pose, PoseMap } from "./placement-types"
import type { PlacementBoard } from "./read-placement-board"

type GeometryEngine = "jscad" | "manifold"
const PlacementCadViewer = CadViewer as ComponentType<
  CadViewerProps & {
    placementEngine: GeometryEngine
  }
>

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
type FrameListener = (time: number, delta: number) => void
type NativeScene = {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  rootObject: THREE.Object3D
  camera: Camera
  requestRender: () => void
  usePlacementInput: () => void
  setActiveCamera: (camera: Camera) => void
  addFrameListener: (listener: FrameListener) => void
  removeFrameListener: (listener: FrameListener) => void
}
type Options = {
  signal: AbortSignal
  resolveStaticAsset?: (url: string) => string
  cameraType?: Projection
  onProjectionChange?: (projection: Projection) => void
  onZoomChange?: (percent: number) => void
  onViewChange?: (name: ViewName) => void
  onProgress?: (fraction: number) => void
  onGeometryChange?: (ids: string[]) => void
}

const sceneKey = Symbol.for("placement.nativeScene")
const controlsKey = Symbol.for("placement.nativeControls")
type NativeCanvas = HTMLCanvasElement & {
  [sceneKey]?: NativeScene
  [controlsKey]?: OrbitControls
}
const maxRenderPixels = 2_400_000
let engine: Promise<ManifoldToplevel> | undefined

function prepareManifold() {
  const host = window as Window & { ManifoldModule?: ManifoldToplevel }
  if (host.ManifoldModule?.setup) return Promise.resolve(host.ManifoldModule)
  engine ??= (async () => {
    // The distributed package embeds the WASM so hosts need no asset loader.
    // Vite's development server provides a regular same-origin asset URL.
    const wasmBinary = manifoldWasm.startsWith("data:")
      ? Uint8Array.from(atob(manifoldWasm.split(",")[1]), (byte) =>
          byte.charCodeAt(0),
        )
      : undefined
    const options = { locateFile: () => manifoldWasm, wasmBinary }
    const module = await makeManifold(options)
    module.setup()
    host.ManifoldModule = module
    return module
  })().catch((error) => {
    engine = undefined
    throw error
  })
  return engine
}

function nextFrame(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const id = requestAnimationFrame(() => {
      signal.removeEventListener("abort", cancel)
      resolve()
    })
    function cancel() {
      cancelAnimationFrame(id)
      reject(signal.reason)
    }
    signal.addEventListener("abort", cancel, { once: true })
  })
}

function hasMesh(groups: THREE.Object3D[], fallback?: THREE.Object3D) {
  let found = false
  for (const group of groups) {
    group.traverseVisible((object) => {
      if (
        object !== fallback &&
        (object as THREE.Mesh).isMesh &&
        !object.userData.placementLoading
      )
        found = true
    })
    if (found) return true
  }
  return false
}

export async function createNativeViewer(
  container: HTMLElement,
  circuit: readonly AnyCircuitElement[],
  { board, parts, cadByPart }: PlacementBoard,
  callbacks: Options,
) {
  const { signal } = callbacks
  const placementEngine = await prepareManifold().then<
    GeometryEngine,
    GeometryEngine
  >(
    () => "manifold",
    () => "jscad",
  )
  signal.throwIfAborted()

  const mount = document.createElement("div")
  const surface =
    getComputedStyle(container).getPropertyValue("--canvas-surface").trim() ||
    "#e6e8ea"
  Object.assign(mount.style, {
    position: "absolute",
    inset: "0",
    overflow: "hidden",
    background: surface,
  })
  container.append(mount)
  let sceneError: unknown
  const root = createRoot(mount, {
    onUncaughtError(error) {
      sceneError = error
    },
  })
  let unmounted = false
  function unmount() {
    if (unmounted) return
    unmounted = true
    signal.removeEventListener("abort", unmount)
    // This viewer may be disposed from the host React root's effect cleanup.
    queueMicrotask(() => {
      root.unmount()
      mount.remove()
    })
  }

  signal.addEventListener("abort", unmount, { once: true })
  // Mount the original circuit once. All draft transforms act on scene objects.
  root.render(
    <PlacementCadViewer
      placementEngine={placementEngine}
      circuitJson={structuredClone(
        circuit.map((item) =>
          item.type === "pcb_board"
            ? {
                ...item,
                width: board.width,
                height: board.height,
                center: board.center,
              }
            : item,
        ),
      )}
      cameraType={callbacks.cameraType ?? "orthographic"}
      autoRotateDisabled
      foldPcbs={false}
      resolveStaticAsset={callbacks.resolveStaticAsset}
    />,
  )

  const roots = new Map<string, THREE.Object3D[]>()
  const originals = new Map<string, Pose>(
    parts.map(({ id, x, y, rot, side }) => [id, { x, y, rot, side }]),
  )
  const cadToPart = new Map(
    parts.flatMap((part) => part.cadComponentIds.map((id) => [id, part.id])),
  )
  const thickness = board.thickness || 1.6
  const boardCenter = new THREE.Vector3(
    board.center?.x ?? 0,
    board.center?.y ?? 0,
    0,
  )
  const started = performance.now()
  const initializationDeadline = started + 20_000
  let canvas: NativeCanvas | undefined
  let mountedScene: NativeScene | undefined
  let mountedControls: OrbitControls | undefined

  try {
    while (!mountedScene || !mountedControls) {
      await nextFrame(signal)
      if (sceneError) throw sceneError
      canvas = Array.from(mount.querySelectorAll<NativeCanvas>("canvas")).find(
        (item) => item[sceneKey] && item[controlsKey],
      )
      mountedScene = canvas?.[sceneKey]
      mountedControls = canvas?.[controlsKey]
      if (performance.now() > initializationDeadline)
        throw new Error("The WebGL scene did not initialize.")
    }
    const { rootObject } = mountedScene
    while (true) {
      let boardReady = false
      rootObject.traverse((object) => {
        if (
          object.name === "board-geom" ||
          (object.userData.pcb_board_id === board.pcb_board_id &&
            object.children.some((child) => (child as THREE.Mesh).isMesh))
        )
          boardReady = true
      })
      if (boardReady) break
      await nextFrame(signal)
      if (sceneError) throw sceneError
      if (performance.now() > initializationDeadline)
        throw new Error("The viewer could not create a PCB mesh.")
    }
  } catch (error) {
    unmount()
    throw error
  }
  if (!canvas || !mountedScene || !mountedControls) {
    unmount()
    throw new Error("The WebGL canvas is unavailable.")
  }

  const context = mountedScene
  const controls = mountedControls
  const { renderer, scene, rootObject, requestRender } = context
  let camera = context.camera
  renderer.shadowMap.enabled = false
  scene.background = new THREE.Color(surface)
  canvas.style.touchAction = "none"
  controls.enableDamping = true
  controls.dampingFactor = 0.14

  // The pinned viewer shows its version over the canvas, underneath the editor chrome.
  for (const label of mount.querySelectorAll("div")) {
    if (
      !label.childElementCount &&
      /^@\d+\.\d+\.\d+$/.test(label.textContent?.trim() ?? "")
    ) {
      label.hidden = true
    }
  }

  rootObject.traverse((object) => {
    const id = cadToPart.get(object.userData.cad_component_id)
    if (!id) return
    for (
      let parent = object.parent;
      parent && parent !== rootObject;
      parent = parent.parent
    ) {
      if (cadToPart.get(parent.userData.cad_component_id) === id) return
    }
    const groups = roots.get(id) ?? []
    groups.push(object)
    roots.set(id, groups)
  })

  const fallbackModels = new Map<
    string,
    { mesh: THREE.Mesh; material: THREE.MeshStandardMaterial }
  >()
  const pendingModels = new Set<string>()
  for (const part of parts) {
    const groups = roots.get(part.id) ?? []
    if (hasMesh(groups)) continue
    const models = cadByPart.get(part.id) ?? []
    const first = models[0]
    const zSize = first?.size?.z || Math.min(1.2, Math.max(0.35, part.h))
    const sign = part.side === "bottom" ? -1 : 1
    const material = new THREE.MeshStandardMaterial({
      color: "#859a96",
      roughness: 0.82,
    })
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(part.w, part.h, zSize),
      material,
    )
    box.name = part.reference + " footprint envelope"
    box.userData.placementPartId = part.id
    box.position.set(
      part.nativePcb.center.x,
      part.nativePcb.center.y,
      (sign * (thickness + zSize)) / 2,
    )
    box.rotation.z = THREE.MathUtils.degToRad(part.rot)
    rootObject.add(box)
    groups.push(box)
    roots.set(part.id, groups)
    fallbackModels.set(part.id, { mesh: box, material })
    if (
      groups.length > 1 &&
      models.some(
        (cad) =>
          cad.footprinter_string ||
          cad.model_jscad ||
          cad.model_obj_url ||
          cad.model_stl_url ||
          cad.model_wrl_url ||
          cad.model_gltf_url ||
          cad.model_glb_url ||
          cad.model_step_url,
      )
    )
      pendingModels.add(part.id)
  }
  callbacks.onProgress?.(1)

  function removeFallback(id: string) {
    const fallback = fallbackModels.get(id)
    if (!fallback) return
    const { mesh: box, material } = fallback
    const groups = roots.get(id)!
    groups.splice(groups.indexOf(box), 1)
    box.removeFromParent()
    box.geometry.dispose()
    material.dispose()
    fallbackModels.delete(id)
  }
  // Large boards can contain slow or missing supplier models. Keep them
  // interactive while models resolve into their original, already-posed groups.
  const modelDeadline = performance.now() + 45_000
  let modelTimer: ReturnType<typeof setTimeout> | undefined
  function refreshModels() {
    const changed: string[] = []
    for (const id of pendingModels) {
      if (!hasMesh(roots.get(id) ?? [], fallbackModels.get(id)?.mesh)) continue
      pendingModels.delete(id)
      changed.push(id)
    }
    if (changed.length) {
      for (const id of changed) removeFallback(id)
      callbacks.onGeometryChange?.(changed)
      requestRender()
    }
    if (pendingModels.size && performance.now() < modelDeadline) {
      modelTimer = setTimeout(refreshModels, 150)
    }
  }
  if (pendingModels.size) modelTimer = setTimeout(refreshModels, 150)

  let gridVisible = true
  function configureGrid(object: THREE.Object3D) {
    const material = (object as THREE.Mesh).material as THREE.ShaderMaterial
    if (material?.uniforms?.gridColor && material.uniforms.sectionColor) {
      object.visible = gridVisible
      material.uniforms.gridColor.value.setRGB(0.88, 0.9, 0.89)
      material.uniforms.sectionColor.value.setRGB(0.82, 0.85, 0.83)
    }
  }
  const onSceneChildAdded = ({ child }: { child: THREE.Object3D }) => {
    configureGrid(child)
    requestRender()
  }
  scene.addEventListener("childadded", onSceneChildAdded)
  function setGrid(visible: boolean) {
    if (gridVisible === visible) return
    gridVisible = visible
    scene.children.forEach(configureGrid)
    requestRender()
  }
  scene.children.forEach(configureGrid)

  const baseMatrices = new WeakMap<THREE.Object3D, THREE.Matrix4>()
  rootObject.updateWorldMatrix(true, true)
  for (const groups of roots.values()) {
    for (const group of groups)
      baseMatrices.set(group, group.matrixWorld.clone())
  }
  const previous = new Map<string, Pose>()
  const placement = new THREE.Matrix4()
  const rotation = new THREE.Matrix4()
  const local = new THREE.Matrix4()
  const sideSign = (side: BoardSide) => (side === "bottom" ? -1 : 1)

  // Transforms use Circuit JSON world coordinates, Z up, in millimetres.
  // Move from the original footprint frame into the staged footprint frame.
  function applyPoses(poses: PoseMap) {
    for (const [id, groups] of roots) {
      const original = originals.get(id)!
      const pose = poses[id] ?? original
      const last = previous.get(id) ?? original
      if (
        last.x === pose.x &&
        last.y === pose.y &&
        last.rot === pose.rot &&
        last.side === pose.side
      )
        continue
      placement
        .makeTranslation(pose.x, pose.y, (sideSign(pose.side) * thickness) / 2)
        .multiply(rotation.makeRotationZ(THREE.MathUtils.degToRad(pose.rot)))
      if (pose.side !== original.side)
        placement.multiply(rotation.makeRotationX(Math.PI))
      placement
        .multiply(
          rotation.makeRotationZ(-THREE.MathUtils.degToRad(original.rot)),
        )
        .multiply(
          rotation.makeTranslation(
            -original.x,
            -original.y,
            (-sideSign(original.side) * thickness) / 2,
          ),
        )
      for (const group of groups) {
        local
          .copy(group.parent!.matrixWorld)
          .invert()
          .multiply(placement)
          .multiply(baseMatrices.get(group)!)
        local.decompose(group.position, group.quaternion, group.scale)
        group.updateWorldMatrix(false, true)
      }
      previous.set(id, pose)
    }
  }
  const spans = { x: board?.width ?? 42, y: board?.height ?? 42 }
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
    const size = renderer.getSize(new THREE.Vector2()),
      aspect = size.x / Math.max(1, size.y)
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
  const getProjection = (): Projection =>
    camera instanceof THREE.PerspectiveCamera ? "perspective" : "orthographic"
  function setProjection(mode: Projection) {
    if (mode === getProjection()) return
    stopCameraMotion()
    const size = renderer.getSize(new THREE.Vector2()),
      aspect = size.x / Math.max(1, size.y)
    const dir = direction(),
      target = controls.target
    const distance = camera.position.distanceTo(target)
    const halfHeight =
      camera instanceof THREE.PerspectiveCamera
        ? distance * tangent
        : (camera.top - camera.bottom) / (2 * camera.zoom)
    const next =
      mode === "perspective"
        ? new THREE.PerspectiveCamera(fieldOfView, aspect, 0.1, 1000)
        : new THREE.OrthographicCamera(
            -10 * aspect,
            10 * aspect,
            10,
            -10,
            -1000,
            1000,
          )
    next.up.copy(camera.up)
    next.position.copy(camera.position)
    next.quaternion.copy(camera.quaternion)
    if (next instanceof THREE.OrthographicCamera)
      next.zoom = 10 / Math.max(halfHeight, 0.0001)
    else next.position.copy(target).addScaledVector(dir, halfHeight / tangent)
    next.updateProjectionMatrix()
    next.updateMatrixWorld()
    camera = next
    context.setActiveCamera(next)
    controls.object = next
    controls.update()
    controls.dispatchEvent({ type: "change" })
    callbacks.onProjectionChange?.(mode)
  }
  const toggleProjection = () =>
    setProjection(
      camera instanceof THREE.PerspectiveCamera
        ? "orthographic"
        : "perspective",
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
  canvas!.addEventListener("webglcontextrestored", requestRender)
  const lastSize = new THREE.Vector2()
  const resizeViewport = () => {
    if (!canvas || destroyed) return
    const w = mount.clientWidth,
      h = mount.clientHeight
    if (!w || !h) return
    const pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      1.5,
      Math.sqrt(maxRenderPixels / (w * h)),
    )
    if (renderer.getPixelRatio() !== pixelRatio) {
      renderer.setPixelRatio(pixelRatio)
      requestRender()
    }
    if (lastSize.x === w && lastSize.y === h) return
    lastSize.set(w, h)
    renderer.setSize(w, h)
    if (camera instanceof THREE.PerspectiveCamera) camera.aspect = w / h
    if (camera instanceof THREE.OrthographicCamera) {
      camera.left = (-10 * w) / h
      camera.right = (10 * w) / h
    }
    camera.updateProjectionMatrix()
    place(direction(), controls.target.clone(), zoom)
    requestRender()
  }
  const resize = new ResizeObserver(resizeViewport)
  resize.observe(mount)
  window.addEventListener("resize", resizeViewport)
  resizeViewport()
  context.usePlacementInput()
  function destroy() {
    if (destroyed) return
    destroyed = true
    stopTween()
    resize.disconnect()
    clearTimeout(modelTimer)
    window.removeEventListener("resize", resizeViewport)
    canvas!.removeEventListener("webglcontextrestored", requestRender)
    scene.removeEventListener("childadded", onSceneChildAdded)
    for (const id of fallbackModels.keys()) removeFallback(id)
    controls.removeEventListener("start", startNavigation)
    controls.removeEventListener("change", changeNavigation)
    controls.removeEventListener("change", requestRender)
    unmount()
  }
  return {
    THREE,
    canvas: canvas!,
    scene,
    get camera() {
      return camera
    },
    renderer,
    controls,
    roots,
    rootObject,
    applyPoses,
    setView,
    zoomBy,
    fit,
    getProjection,
    setProjection,
    toggleProjection,
    setGrid,
    stopCameraMotion,
    destroy,
    requestRender,
    addFrameListener: context.addFrameListener,
    removeFrameListener: context.removeFrameListener,
  }
}

export type NativeViewer = Awaited<ReturnType<typeof createNativeViewer>>

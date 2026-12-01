import { angleDelta, footprintCorners, onBoard } from "./placement-model.js"
import { footprintCrossesEdge } from "./board-boundary.js"
import { convexHull, createComponentBody } from "./component-body.js"
import {
  CourtyardContacts,
  PartHighlights,
  ROTATION_OPACITY,
} from "./placement-feedback.js"
import { createPlacementGeometry } from "./placement-geometry.js"
import { mountUnityNavigation } from "./unity-navigation.js"
import { makeMoveGizmo, pickMoveHandle, drawMoveGizmo } from "./move-gizmo.js"

const DEG = Math.PI / 180
const ROTATION_GUIDE_ORIGIN = 90 // PCB +Y, the top tick in plan view.
const BOARD_AXES = { X: { x: 1, y: 0 }, Y: { x: 0, y: 1 } }
const ORBIT_RADIANS_PER_PIXEL = 0.008
const CAMERA_TURN_SCALE = 0.5
const FAST_NAVIGATION_SCALE = 3
const NAVIGATION_BUTTON_MASK = [1, 4, 2] // Left, middle, right in PointerEvent.button order.
const COURTYARD_PREVIEW_GAP_MM = 0.5
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const isCameraGesture = (type) =>
  type === "pan" || type === "orbit" || type === "zoom"

function polygonIntersectsMarquee(corners, rect) {
  // A convex projection and a rectangle intersect when their projections
  // overlap on the rectangle axes and on all polygon edge normals.
  function overlapsOnAxis(nx, ny) {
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

export class NativePlacementInteractions {
  constructor(native, model, callbacks = {}) {
    this.native = native
    this.model = model
    this.cb = callbacks
    this.canvas = native.canvas
    this.parts = model.parts
    this.byId = new Map(this.parts.map((p) => [p.id, p]))
    this.state = {
      mode: "select",
      snap: 0.5,
      rotationSnap: 90,
      showGuides: true,
      showGrid: true,
    }
    this.half = (model.board.thickness || 1.6) / 2
    this.raycaster = new native.THREE.Raycaster()
    this.boxes = new Map()
    this.selectedFaces = new Map()
    this.originalFaces = new Map()
    this.edgeWarnings = new Set()
    this.bodies = new Map(
      this.parts.map((p) => [
        p.id,
        createComponentBody(native.roots.get(p.id) ?? []),
      ]),
    )
    this.geometry =
      callbacks.geometry ?? createPlacementGeometry(this.parts, [])
    this.contacts = new CourtyardContacts(this.parts, this.geometry)
    this.highlights = new PartHighlights(native.roots)
    this.moveGizmo = null
    this.hoverHandle = null
    this.touches = new Map()
    this.framePending = false
    this.drawingFrame = false
    this.rotationMotion = null
    this.reduceMotion = matchMedia("(prefers-reduced-motion: reduce)")
    this.isMac = /^mac/i.test(
      navigator.userAgentData?.platform ?? navigator.platform,
    )
    this.trackpadScale = null
    this.gesture = null
    this.hover = null
    this.pending = null
    this.marqueeCount = null
    this.lastPoses = null
    const overlay = (this.overlay = document.createElement("canvas"))
    overlay.setAttribute("aria-hidden", "true")
    overlay.dataset.placementGuides = ""
    overlay.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;background:transparent"
    const mount = this.canvas.parentElement
    this.viewport = callbacks.viewport
    this.rotationReadout = callbacks.rotationReadout
    if (getComputedStyle(mount).position === "static")
      mount.style.position = "relative"
    mount.appendChild(overlay)
    this.ctx = overlay.getContext("2d")
    this.canvas.style.touchAction = "none"
    this.canvas.tabIndex = 0
    this.canvas.setAttribute("aria-label", "Interactive PCB placement viewport")
    // Keep the native scene and camera updates, with one owner for input.
    native.controls.enabled = false
    this.events = {
      pointerdown: (e) => this.down(e),
      pointermove: (e) => this.move(e),
      pointerup: (e) => this.up(e),
      mousedown: (e) => {
        const g = this.gesture
        if (!g?.repeatTarget || e.button !== 0) return
        this.consume(e)
        // Use the OS click count when provided. The timer is only a fallback
        // for hosts which omit the compatibility mouse event or its detail.
        if (e.detail > 0) g.pickupOnTap = false
        if (e.detail >= 2) this.pickUpMember(g.directId, g.start, g.hitZ)
      },
      pointercancel: (e) => this.cancelPointer(e),
      lostpointercapture: (e) => {
        // Some WebKit context-menu sequences drop capture before mouseup.
        // Window listeners finish a held drag even after capture is released.
        if (!this.gesture?.floating && !this.tracksWindowRelease())
          this.cancelPointer(e)
      },
      pointerleave: () => {
        this.cursorPoint = null
        if (!this.gesture) this.pending = null
        this.setHover(null)
      },
      click: (e) => {
        if (this.isPickedUp || this.blockDropClick) {
          this.blockDropClick = false
          this.consume(e)
        }
      },
      dblclick: (e) => this.doubleClick(e),
      wheel: (e) => this.wheel(e),
      gesturestart: (e) => this.trackpadPinch(e),
      gesturechange: (e) => this.trackpadPinch(e),
      gestureend: (e) => this.trackpadPinch(e),
    }
    for (const [type, fn] of Object.entries(this.events))
      this.canvas.addEventListener(type, fn, { capture: true, passive: false })
    // Intercept the native viewer's menu above its React root, including
    // secondary clicks which target a wrapper instead of the renderer.
    this.blockMenu = (e) => this.consume(e)
    this.blockMenuStart = (e) => {
      if (e.button === 2) this.consume(e)
    }
    this.blockLongPress = (e) => e.stopPropagation()
    this.viewport.addEventListener("contextmenu", this.blockMenu, {
      capture: true,
      passive: false,
    })
    this.viewport.addEventListener("mousedown", this.blockMenuStart, true)
    this.viewport.addEventListener("touchstart", this.blockLongPress, {
      capture: true,
      passive: true,
    })
    this.outsideDown = (e) => {
      if (e.target === this.canvas) return
      this.lastTap = null
      if (!this.gesture?.floating) return
      if (e.target.closest?.("[data-during-move]")) return
      if (!this.gesture.batch && e.target.closest?.("button,select,input"))
        this.placePickup()
      else this.cancelGesture()
    }
    this.releaseDrag = (e) => {
      const g = this.capturedDrag
      if (!g || e.button !== g.button) return
      if (e.type === "pointerup" && e.pointerId !== g.pointer) return
      if (e.type === "mouseup" && g.start.touch) return
      this.up(e, { ...this.point(e), id: g.pointer })
    }
    this.trackDrag = (e) => {
      if (
        e.pointerId === this.capturedDrag?.pointer &&
        e.target !== this.canvas
      )
        this.move(e)
    }
    window.addEventListener("pointermove", this.trackDrag, {
      capture: true,
      passive: false,
    })
    window.addEventListener("pointerup", this.releaseDrag, {
      capture: true,
      passive: false,
    })
    window.addEventListener("mouseup", this.releaseDrag, {
      capture: true,
      passive: false,
    })
    document.addEventListener("pointerdown", this.outsideDown, true)
    this.invalidateBound = () => {
      if (this.gesture?.type === "marquee") this.gesture.polygons = null
      if (this.isMoving && this.gesture.floating && !this.pending)
        this.reanchorMove(this.gesture.last)
      this.invalidate()
    }
    native.controls.addEventListener("change", this.invalidateBound)
    this.resize = new ResizeObserver(this.invalidateBound)
    this.resize.observe(this.canvas)
    this.removeNavigation = mountUnityNavigation(callbacks.stage, this)
    this.renderFrame = () => this.flushFrame()
    native.addFrameListener(this.renderFrame)
    this.sync()
  }

  setState(patch) {
    if (patch.mode && patch.mode !== this.state.mode) this.cancelGesture()
    this.state = { ...this.state, ...patch }
    if ("showGrid" in patch) this.native.setGrid?.(patch.showGrid)
    this.configureNavigation()
    this.invalidate()
  }
  setMode(mode) {
    this.setState({ mode })
  }
  setBoxArmed(armed) {
    if (this.boxArmed === armed) return
    this.boxArmed = armed
    this.setHover(null)
    this.configureNavigation()
    this.invalidate()
    this.cb.onMoveStepChange?.()
  }
  tracksWindowRelease() {
    return !!this.capturedDrag
  }
  get capturedDrag() {
    const g = this.gesture
    return g?.cameraDrag ?? (g?.buttonMask != null && !g.floating ? g : null)
  }
  configureNavigation() {
    const mode = this.state.mode
    const canMove =
      this.hover &&
      (mode === "move" ||
        this.hoverOrigin ||
        this.model.selected.includes(this.hover))
    if (this.isNavigating) this.canvas.style.cursor = "grabbing"
    else if (
      this.awaitingReference ||
      this.boxArmed ||
      this.gesture?.type === "marquee"
    )
      this.canvas.style.cursor = "crosshair"
    else if (this.gesture) this.canvas.style.cursor = "grabbing"
    else if (mode === "pan" || this.hoverHandle)
      this.canvas.style.cursor = "grab"
    else
      this.canvas.style.cursor = canMove
        ? "move"
        : this.hover
          ? "pointer"
          : "crosshair"
  }
  sync() {
    const { poses } = this.model
    if (this.lastPoses !== poses) {
      this.contacts.sync(poses, this.model.original, this.model.gesture?.ids)
      this.lastPoses = poses
    }
    if (!this.rotationMotion) this.syncScenePoses(poses)
    this.configureNavigation()
    this.invalidate()
  }
  refreshGeometry(ids) {
    this.highlights.update(new Map())
    for (const id of ids)
      this.bodies.set(id, createComponentBody(this.native.roots.get(id) ?? []))
    this.scenePoses = null
    this.sync()
  }
  syncScenePoses(poses) {
    const { board } = this.model,
      previous = this.scenePoses
    const boardChanged = this.lastBoard !== board
    if (previous === poses && !boardChanged) return
    if (previous !== poses) this.native.applyPoses(poses)
    for (const p of this.parts) {
      const id = p.id,
        pose = poses[id]
      if (previous?.[id] !== pose) {
        const box = this.boxes.get(id) ?? new this.native.THREE.Box3()
        box.makeEmpty()
        for (const root of this.native.roots.get(id) ?? [])
          box.expandByObject(root)
        this.boxes.set(id, box)
      } else if (!boardChanged) continue
      // Authored connectors can already overhang the board. Check staged
      // changes, or every component when the board has been resized.
      const changed =
        pose !== this.model.poses[id] || this.model.placementChanged(id)
      if (!this.model.boardEdits?.resized && !changed) {
        this.edgeWarnings.delete(id)
        continue
      }
      const body = this.bodies.get(id)
      const outside = body
        ? body.outsideOutline(p, pose, board, this.boxes.get(id))
        : footprintCrossesEdge(footprintCorners(p, pose), board)
      if (outside) this.edgeWarnings.add(id)
      else this.edgeWarnings.delete(id)
    }
    this.scenePoses = poses
    this.lastBoard = board
  }
  selectAll(visibleOnly = false) {
    const side = this.visibleSide()
    this.model.select(
      this.parts
        .filter((p) => !visibleOnly || this.model.poses[p.id].side === side)
        .map((p) => p.id),
    )
  }
  setView(name) {
    if (!this.gesture?.floating) this.cancelGesture()
    this.native.setView(name)
    this.invalidate()
  }
  beginWidgetNavigation() {
    if (this.isNavigating || (this.gesture && !this.gesture.floating))
      return false
    if (this.isMoving && this.pending) {
      this.update(this.pending)
      this.pending = null
    }
    this.native.stopCameraMotion()
    this.native.controls.dispatchEvent({ type: "start" })
    return true
  }
  widgetMotion(kind, dx, dy, navigation) {
    if (kind === "pan") this.pan(dx, dy)
    else if (kind === "zoom")
      this.zoomBy(Math.exp(clamp((dx - dy) * 0.006, -1, 1)))
    else this.orbit(dx, dy, navigation)
    if (this.isMoving && !this.gesture.cameraDrag)
      this.reanchorMove(this.gesture.last)
    this.invalidate()
  }
  zoomBy(factor) {
    this.native.zoomBy(factor)
    this.invalidate()
  }
  frameSelection() {
    if (!this.model.selected.length) {
      this.fit()
      return
    }
    if (this.isMoving && this.pending) {
      this.update(this.pending)
      this.pending = null
    }
    const { THREE } = this.native,
      bounds = new THREE.Box3()
    for (const id of this.model.selected) {
      const box = this.boxes.get(id)
      if (box && !box.isEmpty()) {
        bounds.union(box)
        continue
      }
      const pose = this.model.poses[id],
        z = pose.side === "top" ? this.half : -this.half
      for (const p of footprintCorners(this.byId.get(id), pose))
        bounds.expandByPoint(new THREE.Vector3(p.x, p.y, z))
    }
    if (bounds.isEmpty()) {
      this.fit()
      return
    }
    const size = bounds.getSize(new THREE.Vector3())
    const padding = Math.max(0.25, (7 - Math.max(size.x, size.y, size.z)) / 2)
    this.native.fit(bounds.expandByScalar(padding))
    if (this.isMoving) this.reanchorMove(this.gesture.last)
    this.invalidate()
  }
  fit() {
    if (this.isMoving && this.pending) {
      this.update(this.pending)
      this.pending = null
    }
    const { THREE } = this.native,
      b = this.model.board
    const center = b.center ?? { x: 0, y: 0 },
      proposal = this.model.boardProposal ?? b
    const w = Math.max(b.width, proposal.width) / 2,
      h = Math.max(b.height, proposal.height) / 2
    const bounds = new THREE.Box3(
      new THREE.Vector3(center.x - w, center.y - h, -this.half),
      new THREE.Vector3(center.x + w, center.y + h, this.half),
    )
    for (const box of this.boxes.values()) if (!box.isEmpty()) bounds.union(box)
    this.native.fit(bounds)
    if (this.isMoving) this.reanchorMove(this.gesture.last)
    this.invalidate()
  }
  dispose() {
    this.cancelGesture()
    this.highlights.dispose()
    this.edgeWarnings.clear()
    this.native.removeFrameListener(this.renderFrame)
    this.resize.disconnect()
    this.removeNavigation()
    this.native.controls.removeEventListener("change", this.invalidateBound)
    for (const [type, fn] of Object.entries(this.events))
      this.canvas.removeEventListener(type, fn, true)
    this.viewport.removeEventListener("contextmenu", this.blockMenu, true)
    this.viewport.removeEventListener("mousedown", this.blockMenuStart, true)
    this.viewport.removeEventListener("touchstart", this.blockLongPress, true)
    document.removeEventListener("pointerdown", this.outsideDown, true)
    window.removeEventListener("pointermove", this.trackDrag, true)
    window.removeEventListener("pointerup", this.releaseDrag, true)
    window.removeEventListener("mouseup", this.releaseDrag, true)
    this.overlay.remove()
  }
  get isPickedUp() {
    return !!this.gesture?.pickup
  }
  get isMoving() {
    return this.gesture?.type === "move"
  }
  get isNavigating() {
    return isCameraGesture(this.capturedDrag?.type)
  }
  get awaitingReference() {
    return this.gesture?.type === "reference"
  }
  get individualStep() {
    const batch = this.gesture?.batch
    return batch
      ? {
          id: batch.ids[batch.index],
          index: batch.index + 1,
          total: batch.ids.length,
        }
      : null
  }
  selectAtCursor() {
    if (this.model.selected.length) return true
    if (!this.cursorPoint || this.gesture) return false
    const id = this.hit(this.cursorPoint)
    if (!id) return false
    this.model.select(this.cb.expandSelection?.([id]) ?? [id])
    return true
  }
  projectedStart(point, z) {
    return {
      ...this.xy(point.x, point.y, z),
      id: this.lastPointerId ?? 1,
      touch: false,
    }
  }
  moveReference(id, p, z) {
    const pose = this.model.poses[id]
    if (!this.state.anchorSnap || p.increment) return pose
    return (
      this.cb.geometry?.referenceForPart(id, pose, this.plane(p, z)) ?? pose
    )
  }
  startMove({ initialPoses, relative = false } = {}) {
    if (this.gesture) return this.isMoving
    if (this.cursorPoint?.buttons || !this.selectAtCursor()) return false
    const group = this.model.selected,
      cursor = this.cursorPoint
    const pick = cursor && this.pick(cursor)
    const grabbed = !initialPoses && pick && group.includes(pick.id)
    const id = grabbed ? pick.id : group[0]
    const z = grabbed ? pick.z : this.extentZ(id, this.model.poses[id])
    const center = this.model.center()
    const start =
      (grabbed || relative) && cursor ? cursor : this.projectedStart(center, z)
    if (
      !this.beginPickup(id, start, group, true, z, {
        initialPoses,
        pivot: grabbed ? this.moveReference(id, cursor, z) : center,
      })
    )
      return false
    // With a selection and a free cursor, bring its center to the cursor.
    // When starting on a member, keep the precise point that was grabbed.
    if (cursor && !grabbed && !relative) this.update(cursor)
    return true
  }
  startMoveWithReference() {
    if (this.gesture || !this.selectAtCursor() || !this.model.canTransform())
      return false
    this.cancelGesture()
    this.canvas.focus({ preventScroll: true })
    this.native.stopCameraMotion?.()
    this.gesture = { type: "reference" }
    this.configureNavigation()
    this.invalidate()
    this.cb.onMoveStepChange?.()
    return true
  }
  startMoveAt(p) {
    if ((this.gesture && !this.awaitingReference) || !this.selectAtCursor())
      return false
    const z = this.visibleSide() === "top" ? this.half : -this.half
    const reference = this.plane(p, z)
    if (!reference) return false
    const group = this.model.selected
    return this.beginPickup(
      group[0],
      { ...p, id: p.id ?? this.lastPointerId ?? 1 },
      group,
      true,
      z,
      { pivot: reference },
    )
  }
  startMoveIndividually() {
    if (this.gesture || !this.selectAtCursor()) return false
    this.cancelGesture()
    this.canvas.focus({ preventScroll: true })
    this.native.stopCameraMotion?.()
    if (!this.model.begin()) return false
    this.beginIndividualStep(
      { ids: [...this.model.selected], index: 0 },
      this.cursorPoint,
    )
    return true
  }
  beginIndividualStep(batch, cursor) {
    const id = batch.ids[batch.index],
      pose = this.model.poses[id],
      z = this.extentZ(id, pose)
    this.model.beginStep([id])
    this.attachPickup(id, this.projectedStart(pose, z), true, z, pose, batch)
    if (cursor) this.update(cursor)
  }
  skipIndividual() {
    const g = this.gesture
    if (!g?.batch) return false
    this.pending = null
    this.model.applyPlacement({})
    g.flipped = false
    this.finishPickupStep()
    return true
  }
  setMoveAxis(axis, distance = null) {
    if (!this.isMoving || this.isNavigating) return false
    const move = this.gesture
    move.axis = axis
    move.exactDistance = distance
    move.moved = true
    const point = this.pending ?? move.last
    this.pending = null
    this.update(point)
    this.invalidate()
    return true
  }
  transformMove({ dx = 0, dy = 0, degrees = 0, flipSide = false }) {
    if (!this.isMoving) return false
    if (degrees || flipSide) this.reanchorConstrainedMove()
    const g = this.gesture,
      point = this.pending ?? g.last
    this.pending = null
    g.degrees = ((g.degrees ?? 0) + degrees) % 360
    if (flipSide) g.flipped = !g.flipped
    g.nudgeX = (g.nudgeX ?? 0) + dx
    g.nudgeY = (g.nudgeY ?? 0) + dy
    g.moved = true
    const before = this.model.poses
    this.update(point)
    if (degrees && this.model.poses !== before) {
      this.animateRotation(this.model.gesture.ids, g.pivot, degrees, g)
    }
    return true
  }
  rotateSelection(degrees) {
    if (!degrees) return
    const ids = this.model.selected,
      pivot = this.model.handleCenter(this.state.pivot)
    const before = this.model.poses
    this.model.applyPlacement({ degrees, pivot })
    if (this.model.poses !== before) this.animateRotation(ids, pivot, degrees)
  }
  setSelectionAxes(values) {
    const { selected, poses } = this.model
    const active = selected.at(-1)
    this.model.setAxes(values, this.state.pivot)
    if (!active || this.model.poses === poses || values.flipSide) return
    const pivot = this.model.handleCenter(this.state.pivot)
    this.animateRotation(
      selected,
      pivot,
      angleDelta(poses[active].rot, this.model.poses[active].rot),
    )
  }
  animateRotation(ids, pivot, degrees, move = null) {
    if (!degrees || !ids.length || this.reduceMotion.matches) return
    const previous = this.rotationMotion
    // Consecutive steps on the same selection start from the angle that is
    // currently on screen, including if the user is carrying the selection.
    const continues =
      previous &&
      previous.move === move &&
      Math.abs(previous.pivot.x - pivot.x) < 1e-5 &&
      Math.abs(previous.pivot.y - pivot.y) < 1e-5 &&
      previous.ids.length === ids.length &&
      previous.ids.every((id, i) => id === ids[i])
    const from = (continues ? previous.offset : 0) - degrees
    const duration = clamp(115 + Math.abs(from) * 0.65, 130, 235)
    this.rotationMotion = {
      ids,
      pivot,
      move,
      from,
      offset: from,
      duration,
      progress: 0,
    }
    this.invalidate()
  }
  rotationFrame(time) {
    const { poses } = this.model,
      motion = this.rotationMotion
    if (!motion) return poses
    motion.started ??= time
    const progress = (motion.progress = clamp(
      (time - motion.started) / motion.duration,
      0,
      1,
    ))
    if (progress === 1) {
      this.rotationMotion = null
      return poses
    }
    const ease = progress * progress * (3 - 2 * progress)
    motion.offset = motion.from * (1 - ease)
    const { pivot, move } = motion
    const center = move
      ? { x: pivot.x + move.placementX, y: pivot.y + move.placementY }
      : pivot
    const displayed = { ...poses }
    for (const id of motion.ids)
      displayed[id] = this.model.rigidMove(
        poses[id],
        center,
        0,
        0,
        motion.offset,
      )
    return displayed
  }
  stopRotationMotion() {
    if (!this.rotationMotion) return
    this.rotationMotion = null
    this.syncScenePoses(this.model.poses)
    this.invalidate()
  }
  reanchorConstrainedMove() {
    const g = this.gesture
    if (!this.isMoving || !g.started || !g.axis) return
    const point = this.pending ?? g.last
    this.pending = null
    this.update(point)
    this.reanchorMove(point)
    // The remainder of this drag starts where the component already is.
    g.axisOrigin = {
      x: g.baseDx + (g.nudgeX ?? 0),
      y: g.baseDy + (g.nudgeY ?? 0),
    }
    g.exactDistance = null
    this.cb.onMoveStepChange?.()
  }
  placePickup() {
    if (!this.isPickedUp) return false
    const p = this.pending
    this.pending = null
    if (p) this.update(p)
    this.finishPickupStep()
    return true
  }
  finishPickupStep() {
    const g = this.gesture,
      batch = g.batch
    if (batch) {
      batch.changedSide ||= g.flipped
      batch.index++
      if (batch.index < batch.ids.length) {
        this.beginIndividualStep(batch, this.cursorPoint)
        return
      }
    }
    this.gesture = null
    this.model.commit()
    if (this.canvas.hasPointerCapture(g.pointer))
      this.canvas.releasePointerCapture(g.pointer)
    this.touches.clear()
    this.lastTap = null
    this.setHover(null)
    this.configureNavigation()
    this.invalidate()
    this.cb.onPickupChange?.(false)
    this.cb.onMoveStepChange?.()
    if (g.flipped || batch?.changedSide) this.cb.onMovedToOtherSide?.()
  }
  rememberTap(id, p) {
    this.lastTap =
      id && !p.add
        ? { id, x: p.x, y: p.y, time: performance.now(), touch: p.touch }
        : null
  }
  selectMemberGroup(id) {
    if (this.model.selected.includes(id)) return
    this.model.select(this.cb.expandSelection?.([id]) ?? [id])
  }
  beginPickup(id, p, group, floating = false, z, { initialPoses, pivot } = {}) {
    if (!id) return false
    this.cancelGesture()
    this.model.select(
      group.includes(id) ? group : (this.cb.expandSelection?.([id]) ?? [id]),
    )
    this.canvas.focus({ preventScroll: true })
    this.native.stopCameraMotion?.()
    if (!this.model.begin()) return false
    if (initialPoses) {
      this.model.transform((pose, center, ref) => initialPoses.get(ref) ?? pose)
      this.model.beginStep(this.model.selected)
    }
    z ??= this.extentZ(id, this.model.poses[id])
    this.attachPickup(id, p, floating, z, pivot ?? this.moveReference(id, p, z))
    return true
  }
  attachPickup(id, p, floating, z, pivot, batch = null) {
    this.gesture = {
      type: "move",
      id,
      axis: null,
      pointer: p.id,
      pivot: { ...pivot, z },
      point: this.plane(p, z),
      old: [...this.model.selected],
      start: p,
      last: p,
      moved: false,
      started: true,
      pickup: true,
      floating,
      batch,
    }
    this.setHover(null)
    this.configureNavigation()
    this.invalidate()
    this.cb.onPickupChange?.(true)
    this.cb.onMoveStepChange?.()
  }
  pickUpMember(id, p, z, released = false) {
    this.handledDouble = performance.now()
    if (!this.beginPickup(id, p, [id], false, z)) return
    if (released) {
      this.placePickup()
      this.blockDropClick = true
    } else this.canvas.setPointerCapture(p.id)
  }
  doubleClick(e) {
    if (
      e.button !== 0 ||
      this.state.mode === "pan" ||
      e.altKey ||
      e.shiftKey ||
      e.metaKey ||
      e.ctrlKey
    )
      return
    this.consume(e)
    // Most devices were already handled on the second pointerdown. Native
    // dblclick is also honored for slower OS double-click settings.
    if (
      this.isPickedUp ||
      performance.now() - (this.handledDouble ?? -Infinity) < 700
    )
      return
    const p = this.point(e),
      pick = this.pick(p),
      id = pick?.id
    if (!id) return
    // A completed drag must never become a second click on release.
    if (this.lastTap?.id !== id) return
    p.id = this.lastPointerId ?? 1
    this.pickUpMember(id, p, pick.z, true)
  }
  invalidate() {
    if (this.framePending || this.drawingFrame) return
    this.framePending = true
    this.native.requestRender()
  }
  flushFrame() {
    if (!this.framePending) return
    this.framePending = false
    this.drawingFrame = true
    try {
      const p = this.pending
      this.pending = null
      if (p) {
        if (this.gesture) this.update(p)
        else this.updateHover(p)
      }
      if (
        this.gesture?.type === "marquee" &&
        this.gesture.moved &&
        !this.gesture.polygons
      )
        this.previewMarquee(this.gesture)
      this.syncScenePoses(this.rotationFrame(performance.now()))
      this.draw()
    } finally {
      this.drawingFrame = false
    }
    if (this.rotationMotion) this.invalidate()
  }
  point(event) {
    const r = this.canvas.getBoundingClientRect()
    return {
      x: event.clientX - r.left,
      y: event.clientY - r.top,
      shift: event.shiftKey,
      add: event.shiftKey || event.ctrlKey || event.metaKey,
      increment: event.ctrlKey || event.metaKey,
      freeRotation: event.altKey,
      id: event.pointerId,
      touch: event.pointerType === "touch",
      buttons: event.buttons,
    }
  }
  visibleSide() {
    const { camera, controls } = this.native
    const planeZ = camera.isPerspectiveCamera ? 0 : controls.target.z
    return camera.position.z >= planeZ ? "top" : "bottom"
  }
  xy(x, y, z) {
    const { THREE, camera } = this.native
    const point = new THREE.Vector3(x, y, z).project(camera)
    return {
      x: ((point.x + 1) * this.width) / 2,
      y: ((1 - point.y) * this.height) / 2,
      z: point.z,
    }
  }
  cast(p) {
    const { THREE, camera } = this.native
    camera.updateMatrixWorld()
    const rect = this.canvas.getBoundingClientRect()
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        (2 * p.x) / rect.width - 1,
        1 - (2 * p.y) / rect.height,
      ),
      camera,
    )
    return this.raycaster.ray
  }
  plane(p, z) {
    const ray = this.cast(p)
    if (Math.abs(ray.direction.z) < 0.035) return null
    const t = (z - ray.origin.z) / ray.direction.z
    return {
      x: ray.origin.x + t * ray.direction.x,
      y: ray.origin.y + t * ray.direction.y,
    }
  }
  hit(p) {
    return this.pick(p)?.id ?? null
  }
  pick(p) {
    const ray = this.cast(p),
      side = this.visibleSide(),
      sign = side === "top" ? 1 : -1
    const roots = []
    for (const [id, box] of this.boxes) {
      if (
        this.model.poses[id].side !== side ||
        box.isEmpty() ||
        !ray.intersectsBox(box)
      )
        continue
      roots.push(...(this.native.roots.get(id) ?? []))
    }
    if (roots.length) {
      let pick = this.firstVisibleMesh(
        this.raycaster.intersectObjects(roots, true),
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
          this.raycaster.intersectObjects(
            this.native.rootObject.children,
            true,
          ),
          side,
        )
      }
      if (pick) return pick
    }
    const id = this.nearestFootprint(p, ray, side)
    if (id) return { id, z: sign * this.half }
    const original = this.originalAt(p)
    return original
      ? { id: original, z: this.originalFaces.get(original).z, original: true }
      : null
  }
  firstVisibleMesh(hits, side) {
    this.refForCad ??= new Map(
      this.parts.flatMap((part) =>
        part.cadComponentIds.map((id) => [id, part.id]),
      ),
    )
    for (const hit of hits) {
      if (!hit.object.isMesh) continue
      let ref,
        board = false,
        visible = true
      for (let node = hit.object; node; node = node.parent) {
        if (!node.visible) {
          visible = false
          break
        }
        ref ??=
          node.userData.placementPartId ??
          this.refForCad.get(node.userData.cad_component_id)
        if (node.userData.pcb_board_id || node.name === "board-geom")
          board = true
      }
      if (!visible) continue
      if (ref && this.model.poses[ref].side === side)
        return { id: ref, z: hit.point.z, mesh: true }
      if (board) break
    }
    return null
  }
  nearestFootprint(p, ray, side) {
    // The footprint includes the solder lands. A narrow halo in CSS pixels
    // keeps tiny SMDs reachable at any zoom or device pixel ratio.
    if (Math.abs(ray.direction.z) < 0.035) return null
    const z = side === "top" ? this.half : -this.half
    const t = (z - ray.origin.z) / ray.direction.z
    if (t <= 0) return null
    const { camera, THREE } = this.native,
      rect = this.canvas.getBoundingClientRect()
    const point = new THREE.Vector3(),
      plane = ray.at(t, new THREE.Vector3())
    const unitsPerPixel = camera.isPerspectiveCamera
      ? (2 * t * Math.tan((camera.fov * DEG) / 2)) / rect.height
      : (camera.top - camera.bottom) / (camera.zoom * rect.height)
    const slop = p.touch ? 7 : 4
    const worldSlop = (slop * unitsPerPixel) / Math.abs(ray.direction.z)
    let best = null,
      lowest = Infinity,
      nearestCenter = Infinity
    for (const part of this.parts) {
      const pose = this.model.poses[part.id]
      if (pose.side !== side) continue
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
  extentZ(id, pose) {
    const side = pose.side === "top" ? 1 : -1
    const box = this.boxes.get(id)
    if (!box || box.isEmpty()) return side * (this.half + 0.15)
    return side > 0
      ? Math.max(this.half, box.max.z) + 0.07
      : Math.min(-this.half, box.min.z) - 0.07
  }
  pivot(poses = this.model.poses) {
    const ids = this.model.gesture?.ids ?? this.model.selected
    const c = this.model.handleCenter(this.state.pivot, poses, ids),
      side = this.visibleSide(),
      visible = ids.filter((id) => poses[id].side === side)
    const zs = visible.map((id) => this.extentZ(id, poses[id]))
    return {
      ...c,
      z:
        side === "top"
          ? Math.max(this.half + 0.08, ...zs)
          : Math.min(-this.half - 0.08, ...zs),
    }
  }
  setHover(id, origin = false, handle = null) {
    if (
      this.hover === id &&
      this.hoverOrigin === origin &&
      this.hoverHandle === handle
    )
      return
    const handleChanged = this.hoverHandle !== handle
    this.hover = id
    this.hoverOrigin = origin
    this.hoverHandle = handle
    this.cb.onHover?.(id)
    if (handleChanged) this.cb.onHandleHover?.()
    this.configureNavigation()
    this.invalidate()
  }
  ringAt(p, margin = p.touch ? 10 : 6) {
    if (this.handlesFor !== this.model.selected) return false
    const ring = this.rotationRing || []
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1],
        b = ring[i],
        dx = b.x - a.x,
        dy = b.y - a.y,
        len = dx * dx + dy * dy
      const t = len
        ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len, 0, 1)
        : 0
      if (Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < margin)
        return true
    }
    return false
  }
  canGrabRotation(p) {
    return (
      !p.shift &&
      !this.boxArmed &&
      !this.model.hasLockedSelection &&
      (this.state.mode === "rotate" || this.state.showRotationRing) &&
      this.ringAt(p)
    )
  }
  moveHandleAt(p) {
    if (
      this.state.mode !== "move" ||
      this.boxArmed ||
      this.handlesFor !== this.model.selected ||
      this.model.hasLockedSelection
    )
      return null
    return pickMoveHandle(this.moveGizmo, p)
  }
  highlightedAt(p) {
    for (const [id, face] of this.selectedFaces) {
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
  updateRotationFreedom(freeRotation) {
    const g = this.gesture
    if (g?.type !== "rotate") return
    if (g.started || this.pending)
      this.pending = { ...(this.pending ?? g.last), freeRotation }
    else g.last = { ...g.last, freeRotation }
    this.invalidate()
  }
  rotationTarget(degrees, startRotation, freeRotation) {
    if (Math.abs(degrees) < 1e-6) return 0
    return freeRotation
      ? degrees
      : this.snapBoardAngle(startRotation + degrees, degrees) - startRotation
  }
  snapBoardAngle(rotation, direction = 0) {
    const step = this.state.rotationSnap
    // Measure snap angles in the board frame. Include 0° at the seam even
    // when the configured step does not divide a full turn.
    const turn = Math.floor(rotation / 360) * 360
    const angle = rotation - turn
    const lower = Math.floor(angle / step) * step,
      upper = Math.min(360, lower + step)
    const midpoint = (lower + upper) / 2
    const useLower =
      Math.abs(angle - midpoint) < 1e-9 ? direction < 0 : angle < midpoint
    return turn + (useLower ? lower : upper)
  }
  rotationGuide(drag) {
    const { degrees, pivot, last } = drag
    const free = last.freeRotation,
      active = drag.started && Math.abs(degrees) >= 1e-6
    const start = ROTATION_GUIDE_ORIGIN
    if (free) return { start, end: start + degrees, free, active }
    // Start the sweep at the top tick for every component. The label still
    // gives the absolute board angle that will be applied.
    const base = this.snapBoardAngle(pivot.rot)
    const target = active
      ? this.snapBoardAngle(pivot.rot + degrees, degrees)
      : base
    const offset = start - base
    return { start, end: target + offset, target, offset, free, active }
  }
  originalAt(p) {
    for (const [id, face] of this.originalFaces) {
      if (
        p.x >= face.left &&
        p.x <= face.right &&
        p.y >= face.top &&
        p.y <= face.bottom &&
        onBoard(p, face)
      )
        return id
    }
    return null
  }
  updateHover(p) {
    const mode = this.state.mode
    if (this.boxArmed || mode === "pan") {
      this.setHover(null)
      return
    }
    const handle = !p.shift && this.moveHandleAt(p)
    if (handle) {
      this.setHover(null, false, handle)
      return
    }
    if (
      !p.shift &&
      mode === "rotate" &&
      !this.model.hasLockedSelection &&
      this.ringAt(p)
    ) {
      this.setHover(null, false, "ring")
      return
    }
    const pick = this.pick(p)
    this.setHover(pick?.id ?? null, !!pick?.original)
  }
  consume(e) {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  beginMarquee(e, p, id) {
    this.consume(e)
    this.pending = null
    this.setHover(null)
    this.native.stopCameraMotion?.()
    this.canvas.focus({ preventScroll: true })
    try {
      this.canvas.setPointerCapture(p.id)
    } catch {}
    this.gesture = {
      type: "marquee",
      button: 0,
      buttonMask: 1,
      sawPressed: Boolean(e.buttons & 1),
      pointer: p.id,
      id,
      old: [...this.model.selected],
      start: p,
      last: p,
      add: p.add,
      moved: false,
      started: false,
      candidateIds: [],
      previewIds: [...this.model.selected],
    }
    this.configureNavigation()
    this.invalidate()
  }
  beginNavigation(e, p, type) {
    this.consume(e)
    if (this.gesture?.cameraDrag) return
    if (this.gesture?.floating && this.pending) this.update(this.pending)
    this.native.stopCameraMotion?.()
    this.pending = null
    this.lastTap = null
    this.setHover(null)
    this.canvas.focus({ preventScroll: true })
    try {
      this.canvas.setPointerCapture(p.id)
    } catch {}
    const buttonMask = NAVIGATION_BUTTON_MASK[e.button]
    const drag = {
      type,
      pointer: p.id,
      button: e.button,
      buttonMask,
      sawPressed: Boolean(e.buttons & buttonMask),
      start: p,
      last: p,
      moved: false,
    }
    if (this.gesture) this.gesture.cameraDrag = drag
    else this.gesture = drag
    this.configureNavigation()
  }
  updateCameraDrag(drag, p) {
    const dx = p.x - drag.last.x,
      dy = p.y - drag.last.y
    if (dx === 0 && dy === 0) return
    if (!drag.moved) {
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 3.5) return
      drag.moved = true
      this.native.controls.dispatchEvent({ type: "start" })
    }
    const scale =
      drag.type === "orbit"
        ? CAMERA_TURN_SCALE
        : p.shift
          ? FAST_NAVIGATION_SCALE
          : 1
    this.widgetMotion(drag.type, dx * scale, dy * scale, drag)
    drag.last = p
  }
  endCameraDrag(drag) {
    if (this.canvas.hasPointerCapture(drag.pointer))
      this.canvas.releasePointerCapture(drag.pointer)
    if (drag.moved) this.native.controls.dispatchEvent({ type: "end" })
  }
  cancelNavigation() {
    const drag = this.capturedDrag
    if (this.gesture.cameraDrag) delete this.gesture.cameraDrag
    else this.gesture = null
    this.pending = null
    this.endCameraDrag(drag)
    this.configureNavigation()
    this.invalidate()
  }
  reanchorMove(p) {
    const g = this.gesture
    g.baseDx = g.dragX ?? 0
    g.baseDy = g.dragY ?? 0
    g.start = p
    g.last = p
    g.point = this.plane(p, g.pivot.z)
  }
  updateNestedCameraDrag(p) {
    this.updateCameraDrag(this.gesture.cameraDrag, p)
    if (this.isMoving) this.reanchorMove(p)
  }
  wheel(e) {
    this.consume(e)
    if (this.trackpadScale !== null) return
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1
    const dx = e.deltaX * scale,
      dy = e.deltaY * scale
    if (this.state.trackpad && !e.ctrlKey && !e.metaKey)
      this.scrollCamera(e, null, -dx * 0.5, -dy * 0.5)
    else
      this.scrollCamera(
        e,
        Math.exp(clamp(-dy * (e.ctrlKey ? 0.01 : 0.002), -1, 1)),
      )
  }
  trackpadPinch(e) {
    this.consume(e)
    if (e.type === "gesturestart") {
      this.trackpadScale = 1
      return
    }
    if (e.type === "gestureend") {
      this.trackpadScale = null
      return
    }
    if (
      this.trackpadScale === null ||
      !Number.isFinite(e.scale) ||
      e.scale <= 0
    )
      return

    // WebKit reports scale accumulated from the start of the pinch.
    const factor = e.scale / this.trackpadScale
    this.trackpadScale = e.scale
    this.scrollCamera(e, factor)
  }
  scrollCamera(e, zoom, dx = 0, dy = 0) {
    const g = this.gesture
    if (g && (g.type !== "move" || !g.started || g.cameraDrag)) return
    if (g && this.pending) {
      this.update(this.pending)
      this.pending = null
    }
    this.native.controls.dispatchEvent({ type: "start" })
    if (zoom === null) this.orbit(dx, dy)
    else this.zoomBy(zoom)
    this.native.controls.dispatchEvent({ type: "end" })
    if (g)
      this.reanchorMove(Number.isFinite(e.clientX) ? this.point(e) : g.last)
    this.invalidate()
  }
  cameraGesture(e, freeRotation) {
    const { button, altKey, ctrlKey, metaKey } = e
    const panChord = altKey && (metaKey || (!this.isMac && ctrlKey))
    if (button === 1 || (button === 0 && panChord)) return "pan"
    // WebKit can report a macOS Control-click as a secondary button.
    if (this.isMac && ctrlKey && !metaKey && (button === 0 || button === 2))
      return "zoom"
    if (button === 2) return altKey ? "zoom" : "orbit"
    if (button === 0 && altKey && !freeRotation) return "orbit"
    return null
  }
  down(e) {
    const p = this.point(e)
    this.cursorPoint = p.touch ? null : p
    const mode = this.state.mode
    this.blockDropClick = false
    this.lastPointerId = p.id
    const freeRotation =
      e.button === 0 && e.altKey && !this.gesture && this.canGrabRotation(p)
    const navigation = this.cameraGesture(e, freeRotation)
    if (navigation || e.button !== 0) {
      if (
        navigation &&
        (!this.gesture || this.gesture.floating || this.awaitingReference)
      ) {
        this.beginNavigation(e, p, navigation)
      } else this.consume(e)
      return
    }
    if (this.awaitingReference) {
      this.consume(e)
      if (!this.gesture.cameraDrag) this.startMoveAt(p)
      return
    }
    if (this.gesture?.floating) {
      this.consume(e)
      if (this.gesture.cameraDrag) return
      this.pending = p
      this.placePickup()
      this.droppedPointer = p.id
      this.blockDropClick = true
      this.handledDouble = performance.now()
      return
    }
    if (p.touch) this.touches.set(p.id, p)
    if (p.touch && this.touches.size >= 2) {
      this.consume(e)
      this.canvas.setPointerCapture(p.id)
      if (isCameraGesture(this.gesture?.type) && this.gesture.moved)
        this.native.controls.dispatchEvent({ type: "end" })
      if (this.isPickedUp) this.cb.onPickupChange?.(false)
      if (this.gesture?.started) this.model.cancel()
      this.reportMarquee(null)
      const [a, b] = [...this.touches.values()]
      this.gesture = {
        type: "pinch",
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      }
      this.pending = null
      return
    }
    if (this.gesture) {
      this.consume(e)
      return
    }
    if (mode === "pan") {
      this.beginNavigation(e, p, "pan")
      return
    }
    this.stopRotationMotion()
    this.pending = null
    this.setHover(null)
    const tap = this.lastTap
    const repeat =
      tap &&
      !p.add &&
      p.touch === tap.touch &&
      Math.hypot(p.x - tap.x, p.y - tap.y) < (p.touch ? 13 : 7)
    // Resolve the painted control before raycasting parts underneath it.
    // At the origin keep double-click pickup available on a selected body.
    const handle = p.shift || freeRotation ? null : this.moveHandleAt(p)
    let pick = !handle || handle === "center" ? this.pick(p) : null
    if (handle === "center" && !this.model.selected.includes(pick?.id))
      pick = null
    const canRotate = mode === "rotate"
    if (canRotate && !pick?.mesh && !this.model.selected.includes(pick?.id)) {
      const id = this.highlightedAt(p)
      if (id) pick = { id, z: this.extentZ(id, this.model.poses[id]) }
    }
    const directId = pick?.id ?? null
    if (this.boxArmed) {
      this.setBoxArmed(false)
      this.beginMarquee(e, p, directId)
      return
    }
    const ring = !handle && this.canGrabRotation(p)
    const repeatTarget = repeat && directId && directId === tap.id
    const secondTap = repeatTarget && performance.now() - tap.time < 560
    if (secondTap && p.touch) {
      this.consume(e)
      this.pickUpMember(directId, p, pick.z)
      return
    }
    this.lastTap = null
    // A selected component can move the whole selection.
    const axis = handle === "X" || handle === "Y" ? handle : null
    const grabSelection =
      !p.add &&
      (handle ||
        ring ||
        pick?.original ||
        this.model.selected.includes(directId))
    if (
      !handle &&
      !ring &&
      (!directId ||
        p.shift ||
        (p.add && !this.model.selected.includes(directId)) ||
        (mode === "select" && !grabSelection))
    ) {
      this.beginMarquee(e, p, directId)
      return
    }
    this.canvas.focus({ preventScroll: true })
    const id = axis || ring ? null : directId,
      old = [...this.model.selected]
    if (id && !old.includes(id))
      this.model.select(
        p.add ? [...old, id] : (this.cb.expandSelection?.([id]) ?? [id]),
      )
    const type = ring ? "rotate" : "move"
    // MouseEvent.detail carries the OS click count. Allow the compatibility
    // mousedown so a held double-click can isolate a member before it drags.
    if (repeatTarget && !p.touch) e.stopImmediatePropagation()
    else this.consume(e)
    this.canvas.setPointerCapture(p.id)
    this.native.stopCameraMotion?.()
    const pivot =
      type === "move" && id
        ? { ...this.moveReference(id, p, pick.z), z: pick.z }
        : this.pivot()
    this.gesture = {
      type,
      id,
      directId,
      axis,
      handle,
      old,
      start: p,
      last: p,
      pivot,
      point: this.plane(p, pivot.z),
      moved: false,
      started: false,
      angle: 0,
      total: 0,
      add: p.add,
      pointer: p.id,
      button: 0,
      buttonMask: 1,
      sawPressed: Boolean(e.buttons & 1),
      repeatTarget,
      hitZ: pick?.z,
      pickupOnTap: grabSelection && secondTap,
    }
    const g = this.gesture
    const screen = this.xy(pivot.x, pivot.y, pivot.z)
    g.near = Math.hypot(p.x - screen.x, p.y - screen.y) < 8
    g.angle = g.point ? Math.atan2(g.point.y - pivot.y, g.point.x - pivot.x) : 0
    if (ring) {
      g.radius = this.rotationRadius
      g.degrees = 0
    }
    this.configureNavigation()
    this.invalidate()
  }
  move(e) {
    const p = this.point(e)
    this.cursorPoint = p.touch ? null : p
    const box = this.capturedDrag
    if (box && !p.touch && box.pointer === p.id) {
      const pressed = Boolean(e.buttons & box.buttonMask)
      // A chord release can arrive as pointermove. Some WKWebView hosts omit
      // the pressed mask throughout the drag, then report button=2/buttons=1
      // on releasing secondary. A zero mask alone is ambiguous in those hosts.
      const explicitRelease =
        !pressed &&
        e.button === box.button &&
        (e.buttons !== 0 || box.sawMotionButton)
      if (!pressed && (box.sawPressed || explicitRelease)) {
        this.up(e, explicitRelease ? p : this.pending || box.last)
        return
      }
      if (pressed) box.sawPressed = true
      if (e.button === -1) box.sawMotionButton = true
    }
    if (this.gesture?.cameraDrag) {
      this.consume(e)
      if (p.id === this.gesture.cameraDrag.pointer)
        this.updateNestedCameraDrag(p)
      return
    }
    if (this.awaitingReference) {
      this.consume(e)
      return
    }
    if (this.gesture?.floating) {
      if (!p.touch && !e.buttons && !this.cb.enteringAngle?.()) {
        this.consume(e)
        this.pending = p
        this.invalidate()
      }
      return
    }
    if (p.touch && this.touches.has(p.id)) this.touches.set(p.id, p)
    if (this.gesture) {
      this.consume(e)
      if (this.gesture.type === "pinch" || this.gesture.pointer === p.id) {
        this.pending = p
        this.invalidate()
      }
    } else if (!p.touch && !e.buttons) {
      this.pending = p
      this.invalidate()
    }
  }
  update(p) {
    const g = this.gesture
    if (!g) return
    if (isCameraGesture(g.type)) {
      this.updateCameraDrag(g, p)
      return
    }
    if (g.type === "pinch") {
      if (this.touches.size < 2) return
      const [a, b] = [...this.touches.values()]
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
      if (dist !== g.distance) this.zoomBy(dist / g.distance)
      g.distance = dist
      return
    }
    if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) < 3.5) return
    g.moved = true
    const dx = p.x - g.start.x,
      dy = p.y - g.start.y
    g.last = p
    if (g.type === "marquee") {
      this.previewMarquee(g)
      return
    }
    if (!["rotate", "move"].includes(g.type)) return
    if (!g.started) {
      if (g.blocked) return
      if (!this.model.begin()) {
        g.blocked = true
        return
      }
      g.started = true
    }
    const pos = this.plane(p, g.pivot.z)
    const origin = this.xy(g.pivot.x, g.pivot.y, g.pivot.z)
    if (g.type === "move") {
      const projected = (x, y) => {
        const q = this.xy(g.pivot.x + x, g.pivot.y + y, g.pivot.z)
        const vx = q.x - origin.x,
          vy = q.y - origin.y,
          len = vx * vx + vy * vy
        if (len <= 0.001) return 0
        const scale = (dx * vx + dy * vy) / len
        if (this.native.camera.isPerspectiveCamera) {
          // Under perspective the number of pixels per millimetre changes
          // along the arrow. Unproject the pointer's travel on its screen line.
          const hit = this.plane(
            { x: origin.x + scale * vx, y: origin.y + scale * vy },
            g.pivot.z,
          )
          if (hit) return (hit.x - g.pivot.x) * x + (hit.y - g.pivot.y) * y
        }
        return scale
      }
      let mx = 0,
        my = 0
      const direction = BOARD_AXES[g.axis]
      if (!direction && pos && g.point) {
        mx = pos.x - g.point.x
        my = pos.y - g.point.y
      } else if (!direction) {
        // Edge-on views project one board axis almost to a point.
        const x = this.xy(g.pivot.x + 1, g.pivot.y, g.pivot.z),
          y = this.xy(g.pivot.x, g.pivot.y + 1, g.pivot.z)
        if (
          Math.hypot(x.x - origin.x, x.y - origin.y) >=
          Math.hypot(y.x - origin.x, y.y - origin.y)
        )
          mx = projected(1, 0)
        else my = projected(0, 1)
      }
      const snap = p.increment ? this.state.snap : 0
      const base = g.id && this.model.gesture.base[g.id]
      const side =
        base &&
        (g.flipped ? (base.side === "top" ? "bottom" : "top") : base.side)
      const z = side === "bottom" ? -this.half : this.half
      g.anchorMatch = null
      if (
        this.state.anchorSnap &&
        this.cb.geometry &&
        !p.increment &&
        base &&
        !g.axis &&
        !g.nudgeX &&
        !g.nudgeY
      ) {
        const screen = this.xy(
          g.pivot.x + mx + (g.baseDx ?? 0),
          g.pivot.y + my + (g.baseDy ?? 0),
          z,
        )
        g.anchorMatch = this.cb.geometry.nearestAnchor(
          this.model.poses,
          screen,
          {
            side,
            exclude: this.model.gesture.ids,
            maxDistance: p.touch ? 10 : 7,
            project: (a) => this.xy(a.x, a.y, z),
          },
        )
      }
      if (snap > 0) {
        mx = Math.round(mx / snap) * snap
        my = Math.round(my / snap) * snap
      }
      g.dragX = g.anchorMatch
        ? g.anchorMatch.x - g.pivot.x
        : mx + (g.baseDx ?? 0)
      g.dragY = g.anchorMatch
        ? g.anchorMatch.y - g.pivot.y
        : my + (g.baseDy ?? 0)
      let placementX = g.dragX + (g.nudgeX ?? 0),
        placementY = g.dragY + (g.nudgeY ?? 0)
      if (base && g.pivot.kind === "pad" && g.flipped) {
        // A side flip mirrors the pad about the footprint's local X axis.
        // Translate the footprint back so this particular pad stays on the anchor.
        const a = base.rot * DEG,
          b = a + (g.degrees ?? 0) * DEG
        const localY =
          -Math.sin(a) * (g.pivot.x - base.x) +
          Math.cos(a) * (g.pivot.y - base.y)
        placementX -= 2 * localY * Math.sin(b)
        placementY += 2 * localY * Math.cos(b)
      }
      if (direction) {
        let distance = projected(direction.x, direction.y)
        if (snap > 0) distance = Math.round(distance / snap) * snap
        const anchorX = g.axisOrigin?.x ?? 0,
          anchorY = g.axisOrigin?.y ?? 0
        distance +=
          (placementX - anchorX) * direction.x +
          (placementY - anchorY) * direction.y
        if (Number.isFinite(g.exactDistance)) distance = g.exactDistance
        placementX = anchorX + distance * direction.x
        placementY = anchorY + distance * direction.y
        g.dragX = placementX - (g.nudgeX ?? 0)
        g.dragY = placementY - (g.nudgeY ?? 0)
      }
      g.placementX = placementX
      g.placementY = placementY
      this.model.applyPlacement({
        dx: placementX,
        dy: placementY,
        degrees: g.degrees,
        flipSide: g.flipped,
        pivot: g.pivot,
      })
    } else {
      const a = pos ? Math.atan2(pos.y - g.pivot.y, pos.x - g.pivot.x) : 0
      g.total += Math.atan2(Math.sin(a - g.angle), Math.cos(a - g.angle)) / DEG
      g.angle = a
      g.degrees = g.near || !pos ? dx : g.total
      this.model.applyPlacement({ degrees: g.degrees, pivot: g.pivot })
    }
  }
  orbit(dx, dy, nav) {
    const { camera, controls, THREE } = this.native
    const offset = camera.position.clone().sub(controls.target),
      radius = offset.length()
    const previousDirection = offset.clone().divideScalar(radius)
    const angleX = dx * ORBIT_RADIANS_PER_PIXEL,
      angleY = dy * ORBIT_RADIANS_PER_PIXEL
    const screenUp = new THREE.Vector3().setFromMatrixColumn(
      camera.matrixWorld,
      1,
    )
    let rollLimit = Math.hypot(angleX, angleY)
    if (nav?.type === "orbit" && nav.faceOrbit === undefined) {
      // Yaw has no travel when looking straight down on the board. Use the
      // screen axes from the start of that drag to tilt away in any direction.
      nav.faceOrbit =
        Math.abs(previousDirection.z) > 0.99999
          ? {
              eye: offset.clone(),
              right: new THREE.Vector3().setFromMatrixColumn(
                camera.matrixWorld,
                0,
              ),
              up: screenUp.clone(),
              x: 0,
              y: 0,
            }
          : null
    }
    if (nav?.faceOrbit) {
      const start = nav.faceOrbit
      start.x += angleX
      start.y += angleY
      const axis = start.right
        .clone()
        .multiplyScalar(-start.y)
        .addScaledVector(start.up, -start.x)
      offset.copy(start.eye)
      screenUp.copy(start.up)
      rollLimit = Math.hypot(start.x, start.y)
      if (rollLimit > 0) {
        axis.normalize()
        offset.applyAxisAngle(axis, rollLimit)
        screenUp.applyAxisAngle(axis, rollLimit)
      }
    } else {
      const azimuth = Math.atan2(offset.y, offset.x) - angleX
      const elevation = clamp(
        Math.asin(clamp(previousDirection.z, -1, 1)) + angleY,
        -Math.PI / 2 + 0.001,
        Math.PI / 2 - 0.001,
      )
      const horizontal = radius * Math.cos(elevation)
      offset.set(
        horizontal * Math.cos(azimuth),
        horizontal * Math.sin(azimuth),
        radius * Math.sin(elevation),
      )
    }
    // Carry the current screen-up direction with the camera. Near top and
    // bottom, immediately aligning to board Z would roll the image abruptly.
    const direction = offset.clone().divideScalar(radius)
    if (!nav?.faceOrbit)
      screenUp.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(previousDirection, direction),
      )
    const upright = new THREE.Vector3(0, 0, 1).addScaledVector(
      direction,
      -direction.z,
    )
    if (upright.lengthSq() > 1e-8) {
      upright.normalize()
      const twist = Math.atan2(
        direction.dot(new THREE.Vector3().crossVectors(screenUp, upright)),
        screenUp.dot(upright),
      )
      screenUp.applyAxisAngle(direction, clamp(twist, -rollLimit, rollLimit))
    }
    camera.up.copy(screenUp)
    camera.position.copy(controls.target).add(offset)
    controls.update()
    camera.updateMatrixWorld()
  }
  pan(dx, dy) {
    const { camera, controls, THREE } = this.native
    const distance = camera.position.distanceTo(controls.target),
      units = camera.isPerspectiveCamera
        ? (2 * distance * Math.tan((camera.fov * DEG) / 2)) / this.height
        : (camera.top - camera.bottom) / (camera.zoom * this.height)
    const offset = new THREE.Vector3()
      .setFromMatrixColumn(camera.matrix, 0)
      .multiplyScalar(-dx * units)
      .addScaledVector(
        new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1),
        dy * units,
      )
    this.translateCamera(offset)
  }
  translateCamera(offset) {
    const { camera, controls } = this.native
    controls.target.add(offset)
    camera.position.add(offset)
    controls.update()
    camera.updateMatrixWorld()
  }
  reportMarquee(count, kind) {
    if (count === this.marqueeCount && kind === this.marqueeKind) return
    this.marqueeCount = count
    this.marqueeKind = kind
    this.cb.onMarqueeChange?.(count, kind)
  }
  marqueeOutline(part, side) {
    const pose = this.model.poses[part.id],
      sign = side === "top" ? 1 : -1
    const points = [],
      v = new this.native.THREE.Vector3()
    for (const root of this.native.roots.get(part.id) ?? [])
      root.traverseVisible((mesh) => {
        if (!mesh.isMesh || mesh.userData.placementLoading || !mesh.geometry)
          return
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
        const bounds = mesh.geometry.boundingBox
        if (bounds.isEmpty()) return
        // Project the mesh boxes from their actual orientations. A tall USB
        // shell includes both its lid and its front face in an oblique view.
        // Ignore meshes wholly behind the PCB, e.g. pins on the reverse face.
        const vertices = []
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) {
              vertices.push(
                v.set(x, y, z).applyMatrix4(mesh.matrixWorld).clone(),
              )
            }
        if (vertices.every((p) => sign * p.z < this.half - 0.02)) return
        for (const p of vertices)
          points.push(this.xy(p.x, p.y, sign * Math.max(this.half, sign * p.z)))
      })
    const outline = convexHull(points)
    return outline.length >= 3
      ? outline
      : this.polygon(part, pose, this.extentZ(part.id, pose))
  }
  previewMarquee(g) {
    if (!g.polygons) {
      g.polygons = new Map()
      const side = this.visibleSide()
      for (const part of this.parts) {
        const pose = this.model.poses[part.id]
        if (pose.side !== side) continue
        g.polygons.set(part.id, this.marqueeOutline(part, side))
      }
    }
    const rect = {
      x: (g.start.x + g.last.x) / 2,
      y: (g.start.y + g.last.y) / 2,
      halfWidth: Math.abs(g.last.x - g.start.x) / 2,
      halfHeight: Math.abs(g.last.y - g.start.y) / 2,
    }
    g.contain = this.state.directionalBox && g.last.x > g.start.x
    g.candidateIds = []
    for (const [id, corners] of g.polygons) {
      const hit = g.contain
        ? corners.every(
            (p) =>
              Math.abs(p.x - rect.x) <= rect.halfWidth &&
              Math.abs(p.y - rect.y) <= rect.halfHeight,
          )
        : polygonIntersectsMarquee(corners, rect)
      if (hit) g.candidateIds.push(id)
    }
    g.previewIds = g.add
      ? [...new Set([...g.old, ...g.candidateIds])]
      : g.candidateIds
    this.reportMarquee(
      g.previewIds.length,
      g.contain ? "contained" : "crossing",
    )
  }
  finishMarquee(g, p) {
    const original = g.old,
      hit = g.id
    // Release first: a selection update can synchronously refresh controls.
    this.gesture = null
    this.pending = null
    if (this.canvas.hasPointerCapture(g.pointer))
      this.canvas.releasePointerCapture(g.pointer)
    if (g.moved) this.model.select(g.previewIds)
    else if (hit) {
      if (g.add)
        this.model.select(
          original.includes(hit)
            ? original.filter((id) => id !== hit)
            : [...original, hit],
        )
      else this.selectMemberGroup(hit)
      this.rememberTap(hit, p)
    } else if (!g.add && !hit) this.model.select([])
    this.reportMarquee(null)
    this.configureNavigation()
    this.invalidate()
  }
  up(e, p = this.point(e)) {
    if (!p.touch && e.target === this.canvas)
      this.cursorPoint = { ...p, buttons: 0 }
    const g = this.gesture
    this.touches.delete(p.id)
    if (g?.cameraDrag) {
      if (p.id !== g.cameraDrag.pointer) return
      this.consume(e)
      this.updateNestedCameraDrag(p)
      const drag = g.cameraDrag
      delete g.cameraDrag
      this.endCameraDrag(drag)
      this.configureNavigation()
      this.invalidate()
      return
    }
    if (this.awaitingReference) {
      this.consume(e)
      return
    }
    if (this.droppedPointer === p.id) {
      this.droppedPointer = null
      this.consume(e)
      return
    }
    if (!g) return
    if (g.type !== "pinch" && p.id !== g.pointer) return
    this.consume(e)
    this.pending = null
    if (g.type === "marquee") {
      this.update(p)
      this.finishMarquee(g, p)
      return
    }
    if (isCameraGesture(g.type)) {
      this.updateCameraDrag(g, p)
      this.gesture = null
      this.endCameraDrag(g)
      this.configureNavigation()
      this.invalidate()
      return
    }
    if (g.type === "rotate") {
      const displayed = g.degrees
      this.update(p)
      this.gesture = null
      if (g.started) {
        const target = this.rotationTarget(
          g.degrees,
          g.pivot.rot,
          p.freeRotation,
        )
        this.animateRotation(
          this.model.gesture.ids,
          g.pivot,
          target - displayed,
        )
        this.model.applyPlacement({ degrees: target, pivot: g.pivot })
        this.model.commit()
      }
      if (this.canvas.hasPointerCapture(p.id))
        this.canvas.releasePointerCapture(p.id)
      this.configureNavigation()
      this.invalidate()
      return
    }
    if (g.pickup) {
      if (g.floating) return
      this.update(p)
      // A stationary double-click isolates the member and exposes its handles.
      // Holding the second press lets the same member move immediately.
      const r = this.canvas.getBoundingClientRect()
      if (g.moved && (p.x < 0 || p.y < 0 || p.x > r.width || p.y > r.height))
        this.cancelGesture()
      else {
        this.placePickup()
        this.blockDropClick = true
      }
      return
    }
    if (g.type !== "pinch") {
      this.update(p)
      if (g.started) this.model.commit()
      else if (!g.moved) {
        if (g.pickupOnTap) {
          this.pickUpMember(g.directId, p, g.hitZ, true)
          return
        }
        const tapped = g.directId || g.id
        this.rememberTap(tapped, p)
        if (g.id && g.add && g.old.includes(g.id))
          this.model.select(g.old.filter((id) => id !== g.id))
        else if (tapped && !g.add) this.selectMemberGroup(tapped)
      }
    }
    this.gesture = null
    try {
      this.canvas.releasePointerCapture(p.id)
    } catch {}
    this.configureNavigation()
    this.invalidate()
    if (g.started && g.flipped) this.cb.onMovedToOtherSide?.()
  }
  cancelPointer(e) {
    const g = this.gesture
    if (e.type === "pointercancel") this.touches.delete(e.pointerId)
    if (g?.cameraDrag?.pointer === e.pointerId) {
      const drag = g.cameraDrag
      delete g.cameraDrag
      this.endCameraDrag(drag)
      this.configureNavigation()
      this.invalidate()
      return
    }
    if (g && (g.type === "pinch" || e.pointerId === g.pointer))
      this.cancelGesture()
  }
  cancelGesture() {
    if (this.boxArmed) this.setBoxArmed(false)
    const pickup = this.isPickedUp
    const g = this.gesture
    const step = !!g?.batch || this.awaitingReference
    this.gesture = null
    this.pending = null
    this.lastTap = null
    this.droppedPointer = null
    this.trackpadScale = null
    if (g?.started) this.model.cancel()
    this.stopRotationMotion()
    if (isCameraGesture(g?.type)) this.endCameraDrag(g)
    else if (g?.pointer != null && this.canvas.hasPointerCapture(g.pointer))
      this.canvas.releasePointerCapture(g.pointer)
    if (g?.cameraDrag) this.endCameraDrag(g.cameraDrag)
    for (const id of this.touches.keys())
      if (this.canvas.hasPointerCapture(id))
        this.canvas.releasePointerCapture(id)
    this.touches.clear()
    this.reportMarquee(null)
    this.setHover(null)
    this.configureNavigation()
    this.invalidate()
    if (pickup) this.cb.onPickupChange?.(false)
    if (step) this.cb.onMoveStepChange?.()
  }
  line(points, color, width = 1.5, dash = [], close = false) {
    const ctx = this.ctx
    if (!points.length) return
    ctx.beginPath()
    ctx.moveTo(points[0].x, points[0].y)
    for (const p of points.slice(1)) ctx.lineTo(p.x, p.y)
    if (close) ctx.closePath()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.setLineDash(dash)
    ctx.stroke()
    ctx.setLineDash([])
  }
  arrow(a, b, color, width = 2) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy)
    if (len < 0.6) return
    const ux = dx / len,
      uy = dy / len,
      sz = Math.min(7, len * 0.5)
    this.line([a, b], color, width)
    const ctx = this.ctx
    ctx.beginPath()
    ctx.moveTo(b.x, b.y)
    ctx.lineTo(b.x - ux * sz - uy * sz * 0.5, b.y - uy * sz + ux * sz * 0.5)
    ctx.lineTo(b.x - ux * sz + uy * sz * 0.5, b.y - uy * sz - ux * sz * 0.5)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  label(text, x, y, color = "#194f42") {
    const c = this.ctx
    c.font = "600 10px system-ui, sans-serif"
    c.textBaseline = "middle"
    const w = c.measureText(text).width + 12
    x = clamp(x, 2, this.width - w - 2)
    y = clamp(y, 2, this.height - 19)
    c.beginPath()
    c.roundRect(x, y, w, 17, 4)
    c.fillStyle = color
    c.fill()
    c.fillStyle = "#fff"
    c.fillText(text, x + 6, y + 8.5)
  }
  polygon(part, pose, z) {
    return this.projectPolygon(footprintCorners(part, pose), z)
  }
  drawGroupBounds(ids, polygons) {
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity
    const include = ({ x, y, z }) => {
      if (!(z >= -1 && z <= 1)) return
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    for (const polygon of polygons) for (const point of polygon) include(point)
    // The group frame also encloses tall bodies projecting beyond their
    // board-plane keepouts when viewed at an angle.
    for (const id of ids) {
      const box = this.boxes.get(id)
      if (!box || box.isEmpty()) continue
      const { min, max } = box
      for (const x of [min.x, max.x])
        for (const y of [min.y, max.y])
          for (const z of [min.z, max.z]) include(this.xy(x, y, z))
    }
    if (left > right || top > bottom) return
    const ctx = this.ctx,
      pad = 7
    const x = left - pad,
      y = top - pad,
      width = right - left + 2 * pad,
      height = bottom - top + 2 * pad
    ctx.save()
    ctx.setLineDash([0.8, 3.2])
    ctx.lineCap = "round"
    ctx.lineWidth = 1.5
    ctx.strokeStyle = "#bd8437"
    ctx.strokeRect(x, y, width, height)
    ctx.restore()
  }
  drawFixedObstruction(id, side) {
    const ctx = this.ctx,
      z = (side === "top" ? 1 : -1) * (this.half + 0.04)
    for (const shape of this.geometry.courtyards(id)) {
      if (shape.side !== side) continue
      this.line(this.projectPolygon(shape.points, z), "#c9273e", 1.5, [], true)
      ctx.fillStyle = "rgba(238,53,73,.32)"
      ctx.fill()
    }
  }
  tracePolygon(points) {
    const ctx = this.ctx
    for (const [i, { x, y }] of points.entries()) {
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
  }
  projectPolygon(points, z) {
    return points.map((p) => this.xy(p.x, p.y, z))
  }
  drawKeepoutOutlines(polygons, color, dotted = true) {
    if (!polygons.length) return
    const ctx = this.ctx
    ctx.save()
    ctx.beginPath()
    for (const polygon of polygons) this.tracePolygon(polygon)
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.setLineDash(dotted ? [0.1, 5.5] : [])
    ctx.lineWidth = dotted ? 4 : 2.7
    ctx.strokeStyle = "rgba(44,34,23,.85)"
    ctx.stroke()
    ctx.lineWidth = dotted ? 2.5 : 1.65
    ctx.strokeStyle = color
    ctx.stroke()
    ctx.restore()
  }
  drawPlacementClearance(side, z, selectedIds, contacts) {
    const drag = this.gesture,
      { poses } = this.model
    const edit = this.model.gesture,
      movingIds = edit?.ids
    const transforming =
      !this.rotationMotion &&
      drag?.started &&
      (drag.type === "move" || drag.type === "rotate") &&
      movingIds?.some((id) => this.model.placementChanged(id, edit.base))
    if (!transforming && !contacts.length) return
    const ctx = this.ctx
    if (contacts.length) {
      ctx.beginPath()
      for (const { regions } of contacts) {
        for (const region of regions)
          if (region.side === side)
            this.tracePolygon(this.projectPolygon(region.points, z))
      }
      ctx.fillStyle = "rgba(221,44,65,.32)"
      ctx.fill()
    }
    if (!transforming) return
    const previous = drag.clearance
    if (
      !previous ||
      previous.poses !== poses ||
      previous.ids !== movingIds ||
      previous.side !== side
    ) {
      const shapes = this.geometry.nearbyCourtyards(
        poses,
        movingIds,
        side,
        COURTYARD_PREVIEW_GAP_MM,
      )
      drag.clearance = { poses, ids: movingIds, side, shapes }
    }
    const outlines = [...drag.clearance.shapes].filter(
      (shape) => !selectedIds.has(shape.id),
    )
    this.drawKeepoutOutlines(
      outlines.map((shape) => this.projectPolygon(shape.points, z)),
      "#ffdf91",
    )
  }
  drawRotationSweep(center, pointAt, drag, guide) {
    const ctx = this.ctx
    const delta = guide.end - guide.start
    const sweep = (delta % 360) * DEG,
      start = guide.start * DEG
    const segments = Math.max(1, Math.ceil(Math.abs(sweep) / (5 * DEG)))
    const arc = Array.from({ length: segments + 1 }, (_, i) =>
      pointAt(start + (sweep * i) / segments),
    )
    const fill = (points) => {
      ctx.beginPath()
      ctx.moveTo(center.x, center.y)
      for (const p of points) ctx.lineTo(p.x, p.y)
      ctx.closePath()
      ctx.fill()
    }
    ctx.fillStyle = "rgba(255,195,45,.19)"
    if (Math.abs(delta) >= 360) fill(this.rotationRing)
    if (sweep) {
      fill(arc)
      this.line([arc[0], center, arc.at(-1)], "#ffd857", 1.65)
      this.line(arc, "#ffe780", 3)
    } else this.line([center, arc[0]], "#ffd857", 1.65)
    if (!guide.active) return

    const angle = guide.free ? drag.degrees : ((guide.target % 360) + 360) % 360
    const rounded = Math.round(angle * 10) / 10
    const degrees = guide.free ? rounded : rounded % 360
    const label =
      (guide.free && degrees > 0 ? "+" : "") +
      String(degrees).replace("-", "−") +
      "°"
    const readout = this.rotationReadout
    const description = guide.free ? "Rotation change" : "Snap angle"
    if (readout.getAttribute("aria-label") !== description)
      readout.setAttribute("aria-label", description)
    if (readout.value !== label) readout.value = label
    const endpoint = arc.at(-1),
      dx = endpoint.x - center.x,
      dy = endpoint.y - center.y
    const distance = Math.hypot(dx, dy) || 1
    const x = guide.free ? drag.last.x + 39 : endpoint.x + (30 * dx) / distance
    const y = guide.free ? drag.last.y + 25 : endpoint.y + (17 * dy) / distance
    readout.style.left = clamp(x, 39, this.width - 39) + "px"
    readout.style.top = clamp(y, 14, this.height - 14) + "px"
  }
  drawRotationMarks(pointAt, guide) {
    const ctx = this.ctx
    const tick = (degrees, inner) => {
      const angle = degrees * DEG,
        a = pointAt(angle, inner),
        b = pointAt(angle)
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    // The ring is in PCB coordinates, so these project along the actual
    // board axes in top, bottom and orbit views.
    ctx.beginPath()
    for (let angle = 0; angle < 360; angle += 90) tick(angle, 0.83)
    ctx.strokeStyle = guide ? "#fff0a5" : "#c8dfff"
    ctx.lineWidth = 2
    ctx.stroke()
    if (!guide || guide.free) return

    const step = this.state.rotationSnap
    if (step % 90 !== 0) {
      const count = Math.ceil(360 / step),
        stride = Math.ceil(count / 72)
      ctx.beginPath()
      for (let i = 0; i < count; i += stride) {
        const angle = i * step + guide.offset
        if (Math.abs(angle - Math.round(angle / 90) * 90) > 1e-6)
          tick(angle, 0.92)
      }
      ctx.strokeStyle = "#fff0a5"
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
    if (guide.active) {
      const target = guide.end * DEG
      this.line([pointAt(target, 0.76), pointAt(target, 1.045)], "#fff5c8", 2.8)
    }
  }
  drawSelectionCount(count, x, y) {
    const ctx = this.ctx,
      text = count + " selected"
    ctx.save()
    ctx.font = "600 12px system-ui, sans-serif"
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    const w = Math.ceil(ctx.measureText(text).width) + 20,
      h = 25
    x = clamp(x, 5, this.width - w - 5)
    y = clamp(y, 5, this.height - h - 5)
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, 6)
    ctx.fillStyle = "#064955"
    ctx.fill()
    ctx.strokeStyle = "#85f3f5"
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = "#fff"
    ctx.fillText(text, x + 10, y + h / 2)
    ctx.restore()
  }
  draw() {
    const rect = this.canvas.getBoundingClientRect()
    this.width = rect.width
    this.height = rect.height
    if (!this.width || !this.height) return
    const dpr = this.native.renderer.getPixelRatio()
    const w = Math.round(this.width * dpr),
      h = Math.round(this.height * dpr)
    if (this.overlay.width !== w || this.overlay.height !== h) {
      this.overlay.width = w
      this.overlay.height = h
    }
    const ctx = this.ctx
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)
    const g = this.gesture
    const rotation = g?.type === "rotate" ? g : null
    const guide = rotation ? this.rotationGuide(rotation) : null
    const motion = this.rotationMotion,
      poses = this.scenePoses
    this.rotationReadout.hidden = !guide?.active
    const marquee = g?.type === "marquee" && g.moved ? g : null
    const displayed = marquee
      ? (marquee.previewIds ?? [])
      : g?.batch
        ? [g.id]
        : this.model.selected
    const side = this.visibleSide(),
      changed = this.model.changedIds
    const styles = new Map()
    const rotating = new Set(
      motion?.ids ?? (rotation ? this.model.selected : []),
    )
    const contacts = [...this.contacts.contacts.values()].filter(
      ({ refs }) => !motion || !refs.some((id) => rotating.has(id)),
    )
    const blockers = new Set(contacts.map(({ blocker }) => blocker))
    for (const id of blockers) {
      if (this.native.roots.has(id)) styles.set(id, "obstruction")
      else this.drawFixedObstruction(id, side)
    }
    for (const id of rotating) styles.set(id, "rotation")
    const recover = motion ? Math.max(0, (motion.progress - 0.6) / 0.4) : 0
    this.highlights.update(
      styles,
      ROTATION_OPACITY + (1 - ROTATION_OPACITY) * recover,
    )
    this.moveGizmo = null
    this.rotationRing = []
    this.handlesFor = this.model.selected
    this.selectedFaces.clear()
    this.originalFaces.clear()
    if (marquee) {
      const x = Math.min(g.start.x, g.last.x),
        y = Math.min(g.start.y, g.last.y)
      const width = Math.abs(g.last.x - g.start.x),
        height = Math.abs(g.last.y - g.start.y)
      ctx.fillStyle = g.contain
        ? "rgba(49,94,192,.075)"
        : "rgba(5,161,177,.075)"
      ctx.fillRect(x, y, width, height)
      ctx.strokeStyle = g.contain ? "#396bb1" : "#147b89"
      ctx.lineWidth = 1.8
      ctx.strokeRect(x, y, width, height)
      ctx.strokeStyle = "rgba(216,255,255,.9)"
      ctx.lineWidth = 0.9
      ctx.setLineDash(g.contain ? [] : [4, 3])
      ctx.strokeRect(x, y, width, height)
      ctx.setLineDash([])
    }
    const visible = displayed.filter((id) => poses[id].side === side)
    const z = (side === "top" ? 1 : -1) * (this.half + 0.04)
    if (!marquee)
      this.drawPlacementClearance(side, z, new Set(visible), contacts)
    const inside = [],
      outside = []
    for (const id of visible) {
      const outlines = this.edgeWarnings.has(id) ? outside : inside
      for (const shape of this.geometry.courtyards(id, poses[id])) {
        if (shape.side === side)
          outlines.push(this.projectPolygon(shape.points, z))
      }
    }
    const multiple = visible.length > 1
    this.drawKeepoutOutlines(inside, "#ffbc55", !multiple)
    this.drawKeepoutOutlines(outside, "#f18132", !multiple)
    if (!marquee && multiple)
      this.drawGroupBounds(visible, [...inside, ...outside])
    if (this.state.showGuides && !marquee) {
      const guideIds = displayed.length ? displayed : this.contacts.movers
      const source = [],
        destination = []
      for (const id of changed) {
        const part = this.byId.get(id),
          old = this.model.original[id],
          now = poses[id]
        if (old.side !== side && now.side !== side) continue
        const z = (side === "top" ? 1 : -1) * (this.half + 0.09),
          outline = this.polygon(part, old, z)
        const xs = outline.map((p) => p.x),
          ys = outline.map((p) => p.y)
        this.originalFaces.set(id, {
          outline,
          z,
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        })
        if (!guideIds.includes(id)) continue
        source.push(old)
        destination.push(now)
      }
      // One board-plane displacement arrow for the working selection. Projecting
      // the destination on top of a tall connector would invent a displacement.
      if (source.length) {
        const mean = (list, key) =>
          list.reduce((n, p) => n + p[key], 0) / list.length
        const z = (side === "top" ? 1 : -1) * (this.half + 0.12)
        const oldPt = this.xy(mean(source, "x"), mean(source, "y"), z),
          target = this.xy(mean(destination, "x"), mean(destination, "y"), z)
        if (Math.hypot(target.x - oldPt.x, target.y - oldPt.y) > 4) {
          this.arrow(oldPt, target, "rgba(48,39,29,.65)", 3.5)
          this.arrow(oldPt, target, "#ffc476", 1.8)
          ctx.beginPath()
          ctx.arc(oldPt.x, oldPt.y, 2.5, 0, 2 * Math.PI)
          ctx.fillStyle = "#ffc476"
          ctx.fill()
        }
      }
    }
    if (!marquee)
      for (const id of visible) {
        const pose = poses[id],
          outline = this.polygon(
            this.byId.get(id),
            pose,
            this.extentZ(id, pose),
          )
        const xs = outline.map((p) => p.x),
          ys = outline.map((p) => p.y)
        this.selectedFaces.set(id, {
          outline,
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        })
      }
    if (visible.length && !marquee) {
      const pivot = rotation?.pivot ?? this.pivot(poses),
        c = this.xy(pivot.x, pivot.y, pivot.z)
      const showHandles =
        !this.boxArmed &&
        !this.model.hasLockedSelection &&
        this.state.mode === "move" &&
        (!this.isPickedUp || g?.axis)
      if (showHandles) {
        const unit = (axis) => {
          const v = BOARD_AXES[axis]
          return this.xy(pivot.x + v.x, pivot.y + v.y, pivot.z)
        }
        this.moveGizmo = makeMoveGizmo(
          c,
          unit("X"),
          unit("Y"),
          this.width < 580 ? 76 : 88,
        )
        const active =
          g?.type === "move"
            ? (g.axis ?? g.handle)
            : !g
              ? this.hoverHandle
              : null
        drawMoveGizmo(ctx, this.moveGizmo, active)
      }
      if (
        !this.model.hasLockedSelection &&
        (this.state.mode === "rotate" ||
          (showHandles && this.state.showRotationRing))
      ) {
        const unitX = this.xy(pivot.x + 1, pivot.y, pivot.z),
          unitY = this.xy(pivot.x, pivot.y + 1, pivot.z)
        const pxPerMm = Math.max(
          0.5,
          Math.hypot(unitX.x - c.x, unitX.y - c.y),
          Math.hypot(unitY.x - c.x, unitY.y - c.y),
        )
        let radius = rotation?.radius ?? 49 / pxPerMm
        if (this.state.mode === "rotate" && !rotation) {
          const distances = visible.flatMap((id) =>
            footprintCorners(this.byId.get(id), poses[id]).map(
              (p) => Math.hypot(p.x - pivot.x, p.y - pivot.y) + 0.5,
            ),
          )
          const viewportLimit =
            (0.44 * Math.min(this.width, this.height)) / pxPerMm
          radius = Math.min(viewportLimit, Math.max(39 / pxPerMm, ...distances))
        }
        this.rotationRadius = radius
        const pointAt = (angle, scale = 1) =>
          this.xy(
            pivot.x + radius * scale * Math.cos(angle),
            pivot.y + radius * scale * Math.sin(angle),
            pivot.z,
          )
        const ring = this.rotationRing
        for (let i = 0; i <= 72; i++) ring.push(pointAt((i * Math.PI) / 36))
        const hot = rotation || this.hoverHandle === "ring"
        this.line(ring, "rgba(16,36,77,.7)", 3.8)
        this.line(ring, hot ? "#ffd34c" : "#70a8ff", 2.1)
        if (guide) this.drawRotationSweep(c, pointAt, rotation, guide)
        this.drawRotationMarks(pointAt, guide)
      }
    }
    if (g?.anchorMatch) {
      const a = g.anchorMatch,
        p = this.xy(a.x, a.y, a.side === "bottom" ? -this.half : this.half)
      ctx.beginPath()
      ctx.arc(p.x, p.y, 5, 0, 2 * Math.PI)
      ctx.strokeStyle = "#065f46"
      ctx.lineWidth = 2
      ctx.stroke()
      this.label(
        this.model.label(a.id) +
          (a.kind === "pad" ? " · " + (a.padName || "pad") : " · origin"),
        p.x + 8,
        p.y + 6,
      )
    }
    if (marquee)
      this.drawSelectionCount(displayed.length, g.last.x + 10, g.last.y + 9)
    if (!g && this.hover && this.cursorPoint && !motion) {
      this.label(
        this.hover,
        this.cursorPoint.x + 12,
        this.cursorPoint.y + 14,
        "#29343d",
      )
    }
  }
}

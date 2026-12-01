import type { Vector3 } from "three"
import type { BoardSide } from "../types"
import type { BoardAxis, MoveHandle } from "./move-gizmo"
import type { PlacementAnchor, ProjectedCourtyard } from "./placement-geometry"
import type {
  ComponentCenter,
  PivotMode,
  Point,
  Point3,
  PoseMap,
} from "./placement-types"

export type PlacementMode = "select" | "move" | "pan" | "rotate"
export type CameraDragKind = "pan" | "orbit" | "zoom"

export interface ViewportSettings {
  mode: PlacementMode
  pivot: PivotMode
  snap: number
  rotationSnap: number
  showGuides: boolean
  showGrid: boolean
  trackpad: boolean
  anchorSnap: boolean
  directionalBox: boolean
  showRotationRing: boolean
}

export const defaultViewportSettings: ViewportSettings = {
  mode: "select",
  pivot: "center",
  snap: 0.5,
  rotationSnap: 90,
  showGuides: true,
  showGrid: true,
  trackpad: false,
  anchorSnap: false,
  directionalBox: false,
  showRotationRing: false,
}

export interface PointerLocation extends Point {
  id: number
  touch: boolean
  buttons: number
  shift: boolean
  add: boolean
  increment: boolean
  freeRotation: boolean
}

export interface PointerPosition {
  clientX?: number
  clientY?: number
  pointerId?: number
  pointerType?: string
  buttons?: number
  shiftKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
}

export interface CameraMotion {
  type: CameraDragKind
  faceOrbit?: {
    eye: Vector3
    right: Vector3
    up: Vector3
    x: number
    y: number
  } | null
}

interface GestureNavigation {
  cameraDrag?: CameraDrag
}

interface DragLocation extends GestureNavigation {
  pointer: number
  start: PointerLocation
  last: PointerLocation
  moved: boolean
  button?: number
  buttonMask?: number
  sawPressed?: boolean
  sawMotionButton?: boolean
}

export interface CameraDrag extends DragLocation, CameraMotion {
  button: number
  buttonMask: number
}

export interface IndividualMove {
  ids: string[]
  index: number
  changedSide?: boolean
}

interface ClearancePreview {
  poses: PoseMap
  ids: readonly string[]
  side: BoardSide
  shapes: Set<ProjectedCourtyard>
}

interface PlacementDrag extends DragLocation {
  started: boolean
  blocked?: boolean
  clearance?: ClearancePreview
  point: Point | null
}

export interface MovePivot extends Point3 {
  kind?: PlacementAnchor["kind"]
}

export interface MoveDrag extends PlacementDrag {
  type: "move"
  id: string | null
  directId?: string | null
  pivot: MovePivot
  axis: BoardAxis | null
  handle?: MoveHandle | null
  old: string[]
  add?: boolean
  repeatTarget?: boolean
  pickupOnTap?: boolean
  hitZ?: number
  pickup?: boolean
  floating?: boolean
  batch?: IndividualMove | null
  baseDx?: number
  baseDy?: number
  dragX?: number
  dragY?: number
  placementX?: number
  placementY?: number
  nudgeX?: number
  nudgeY?: number
  axisOrigin?: Point
  exactDistance?: number | null
  degrees?: number
  absoluteRotation?: boolean
  flipped?: boolean
  anchorMatch?: PlacementAnchor | null
}

export interface RotateDrag extends PlacementDrag {
  type: "rotate"
  pivot: Point3 & ComponentCenter
  radius: number
  degrees: number
  near: boolean
  angle: number
  total: number
}

export interface MarqueeDrag extends DragLocation {
  type: "marquee"
  id: string | null
  old: string[]
  add: boolean
  contain?: boolean
  candidateIds: string[]
  previewIds: string[]
  polygons?: Map<string, Point[]> | null
}

interface ReferenceGesture extends GestureNavigation {
  type: "reference"
}

interface PinchGesture extends GestureNavigation {
  type: "pinch"
  distance: number
}

export type ViewportGesture =
  | CameraDrag
  | MoveDrag
  | RotateDrag
  | MarqueeDrag
  | ReferenceGesture
  | PinchGesture

export function isCameraDrag(
  gesture: ViewportGesture | null,
): gesture is CameraDrag {
  return (
    gesture?.type === "pan" ||
    gesture?.type === "orbit" ||
    gesture?.type === "zoom"
  )
}

export type CapturedDrag = (
  | CameraDrag
  | MoveDrag
  | RotateDrag
  | MarqueeDrag
) & {
  button: number
  buttonMask: number
}

export function holdsPointer(
  gesture: ViewportGesture | null,
): gesture is CapturedDrag {
  return (
    !!gesture &&
    "buttonMask" in gesture &&
    gesture.buttonMask !== undefined &&
    gesture.button !== undefined &&
    !(gesture.type === "move" && gesture.floating)
  )
}

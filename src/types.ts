import type { AnyCircuitElement } from "circuit-json"

export type BoardSide = "top" | "bottom"

export interface PlacementPose {
  /** Footprint origin in board X/Y, in millimetres. */
  x: number
  y: number
  /** Counterclockwise degrees in the board's top-view coordinate frame. */
  rotation: number
  side: BoardSide
}

export interface PlacementChange {
  reference: string
  pcbComponentId: string
  sourceComponentId: string
  cadComponentIds: string[]
  before: PlacementPose
  after: PlacementPose
}

export interface BoardGeometry {
  width: number
  height: number
  center: { x: number; y: number }
  outline: { x: number; y: number }[]
  mountingHoles: Record<
    string,
    { x: number; y: number; drill: number; outer: number }
  >
}

export interface BoardPlacementChange {
  pcbBoardId: string
  before: BoardGeometry
  after: BoardGeometry
}

export interface PlacementDraft {
  changes: PlacementChange[]
  board?: BoardPlacementChange
  prompt: string
}

export type PlacementHistoryLayout =
  | "sidebar"
  | "timeline"
  | "log"
  | "compare"
  | "shapr3d"

/** A board-plane operation applied when a new placement session opens. */
export interface InitialPlacementStep {
  pcbComponentIds: readonly string[]
  dx?: number
  dy?: number
  degrees?: number
  flipSide?: boolean
}

export interface CircuitJson3dPlacementViewerProps {
  /** Published Circuit JSON for one PCB. Keep this reference stable for a placement session. */
  circuitJson: readonly AnyCircuitElement[]
  boardTitle?: string
  /** Optional source file context for the generated prompt. */
  sourcePath?: string
  resolveStaticAsset?: (modelUrl: string) => string
  historyLayout?: PlacementHistoryLayout
  /** Optional starting edits, in order. Use a stable array for the lifetime of a session. */
  initialHistory?: readonly InitialPlacementStep[]
  className?: string
  /** Receives a snapshot after committed changes, including undo, redo and reset. */
  onDraftChange?: (draft: PlacementDraft) => void
  /** Called when the user chooses Use prompt. A desktop host can fill its composer here. */
  onUsePrompt?: (draft: PlacementDraft) => void
}

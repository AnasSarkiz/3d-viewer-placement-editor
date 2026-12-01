import type { PcbBoard } from "circuit-json"
import type { BoardGeometry, BoardSide } from "../types"

export interface Point {
  x: number
  y: number
}

export interface Point3 extends Point {
  z: number
}

export interface Pose extends Point {
  rot: number
  side: BoardSide
}

export type PoseMap = Readonly<Record<string, Pose>>
export type ComponentCenter = Point & Pick<Pose, "rot">
export type PivotMode = "center" | "pivot"

export interface BoardBounds {
  center: Point
  width: number
  height: number
}

export type MountingHole = BoardGeometry["mountingHoles"][string]

export interface BoardSnapshot extends BoardBounds {
  outline: Point[]
  holes: Readonly<Record<string, MountingHole>>
}

export type PlacementBoardDefinition = PcbBoard & BoardBounds
export type PlacementBoardContext = PlacementBoardDefinition & {
  boardTitle: string
  sourcePath?: string
}

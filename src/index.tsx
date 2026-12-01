import { useEffect, useId, useRef, useState } from "react"
import { mountPlacementViewer } from "./lib/studio"
import type { CircuitJson3dPlacementViewerProps } from "./types"
import "./index.css"

export type {
  BoardGeometry,
  BoardPlacementChange,
  BoardSide,
  CircuitJson3dPlacementViewerProps,
  InitialPlacementStep,
  PlacementChange,
  PlacementDraft,
  PlacementHistoryLayout,
  PlacementPose,
} from "./types"

export function CircuitJson3dPlacementViewer({
  circuitJson,
  boardTitle,
  sourcePath,
  resolveStaticAsset,
  historyLayout = "sidebar",
  initialHistory,
  className,
  onDraftChange,
  onUsePrompt,
}: CircuitJson3dPlacementViewerProps) {
  const root = useRef<HTMLDivElement>(null)
  const identifier = useId()
  const callbacks = useRef({ onDraftChange, onUsePrompt, resolveStaticAsset })
  const [error, setError] = useState<string>()

  useEffect(() => {
    callbacks.current = { onDraftChange, onUsePrompt, resolveStaticAsset }
  }, [onDraftChange, onUsePrompt, resolveStaticAsset])

  const hasPromptHandler = Boolean(onUsePrompt)
  useEffect(() => {
    const host = root.current
    if (!host) return
    setError(undefined)
    try {
      return mountPlacementViewer(host, circuitJson, {
        identifier,
        boardTitle,
        sourcePath,
        historyLayout,
        initialHistory,
        resolveStaticAsset: (url: string) =>
          callbacks.current.resolveStaticAsset?.(url) ?? url,
        onDraftChange: (draft: import("./types").PlacementDraft) =>
          callbacks.current.onDraftChange?.(draft),
        onUsePrompt: hasPromptHandler
          ? (draft: import("./types").PlacementDraft) =>
              callbacks.current.onUsePrompt?.(draft)
          : undefined,
      })
    } catch (error) {
      host.replaceChildren()
      setError(
        error instanceof Error
          ? error.message
          : "The placement viewer could not start.",
      )
    }
  }, [
    circuitJson,
    identifier,
    boardTitle,
    sourcePath,
    historyLayout,
    initialHistory,
    hasPromptHandler,
  ])

  return (
    <div
      className={["circuit-json-3d-placement-viewer", className]
        .filter(Boolean)
        .join(" ")}
      role="region"
      aria-label="PCB placement viewer"
    >
      <div className="placement-viewer-host" ref={root} />
      {error && (
        <p className="placement-viewer-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

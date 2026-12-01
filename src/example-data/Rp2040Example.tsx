import type { AnyCircuitElement } from "circuit-json"
import { useEffect, useState } from "react"
import {
  CircuitJson3dPlacementViewer,
  type CircuitJson3dPlacementViewerProps,
} from "../index"
import rp2040Url from "../examples/rp2040-motor-controller.circuit.json?url"

export function Rp2040Example(
  props: Pick<
    CircuitJson3dPlacementViewerProps,
    "historyLayout" | "initialHistory"
  >,
) {
  const [circuit, setCircuit] = useState<AnyCircuitElement[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    fetch(rp2040Url, { signal: request.signal })
      .then((response) => {
        if (!response.ok)
          throw new Error("Could not load the Circuit JSON fixture.")
        return response.json()
      })
      .then(setCircuit)
      .catch(() => {
        if (!request.signal.aborted) setError(true)
      })
    return () => request.abort()
  }, [])
  if (error) return <p role="alert">Could not load the RP2040 fixture.</p>
  if (!circuit) return <p role="status">Loading the RP2040 Circuit JSON…</p>
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <CircuitJson3dPlacementViewer
        {...props}
        circuitJson={circuit}
        boardTitle="RP2040 motor controller"
        sourcePath="index.circuit.tsx"
      />
    </div>
  )
}

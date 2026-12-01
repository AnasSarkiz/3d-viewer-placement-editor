import type { AnyCircuitElement } from "circuit-json"
import { useEffect, useState } from "react"
import {
  CircuitJson3dPlacementViewer,
  type InitialPlacementStep,
} from "../index"
import rp2040Url from "./rp2040-motor-controller.circuit.json?url"

// Stable PCB IDs from the bundled RP2040 v1.0.57 Circuit JSON.
const sampleSteps: readonly InitialPlacementStep[] = [
  { pcbComponentIds: ["pcb_component_26"], dy: 0.5 }, // J_USB
  { pcbComponentIds: ["pcb_component_89"], degrees: 90 }, // BZ1
  { pcbComponentIds: ["pcb_component_81"], flipSide: true }, // C_TEMP
  { pcbComponentIds: ["pcb_component_97", "pcb_component_103"], dy: -0.25 }, // R_PHASE_A and R_PHASE_B
  { pcbComponentIds: ["pcb_component_60"], dx: 1 }, // J1
]

function Shapr3D() {
  const [circuit, setCircuit] = useState<AnyCircuitElement[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    fetch(rp2040Url, { signal: request.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the RP2040 fixture.")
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
        circuitJson={circuit}
        boardTitle="RP2040 motor controller"
        sourcePath="index.circuit.tsx"
        historyLayout="shapr3d"
        initialHistory={sampleSteps}
      />
    </div>
  )
}

export default { Shapr3D }

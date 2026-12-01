import { CircuitJson3dPlacementViewer } from "../index"
import { placementBoard } from "../example-data/placement-board"

export default function Placement() {
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <CircuitJson3dPlacementViewer
        circuitJson={placementBoard}
        boardTitle="Sensor hub"
        sourcePath="index.circuit.tsx"
      />
    </div>
  )
}

import {
  CircuitJson3dPlacementViewer,
  type PlacementHistoryLayout,
  type InitialPlacementStep,
} from "../index"
import { placementBoard } from "../example-data/placement-board"
import { Rp2040Example } from "../example-data/Rp2040Example"

// Stable PCB IDs from the bundled RP2040 v1.0.57 Circuit JSON.
const sampleSteps: readonly InitialPlacementStep[] = [
  { pcbComponentIds: ["pcb_component_26"], dy: 0.5 }, // J_USB
  { pcbComponentIds: ["pcb_component_89"], degrees: 90 }, // BZ1
  { pcbComponentIds: ["pcb_component_81"], flipSide: true }, // C_TEMP
  { pcbComponentIds: ["pcb_component_97", "pcb_component_103"], dy: -0.25 }, // R_PHASE_A and R_PHASE_B
  { pcbComponentIds: ["pcb_component_60"], dx: 1 }, // J1
]

function History({ layout }: { layout: PlacementHistoryLayout }) {
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <CircuitJson3dPlacementViewer
        circuitJson={placementBoard}
        boardTitle="Sensor hub"
        historyLayout={layout}
      />
    </div>
  )
}

export default {
  Sidebar: <History layout="sidebar" />,
  Timeline: <History layout="timeline" />,
  Log: <History layout="log" />,
  "Before and after": <History layout="compare" />,
  Shapr3D: (
    <Rp2040Example historyLayout="shapr3d" initialHistory={sampleSteps} />
  ),
}

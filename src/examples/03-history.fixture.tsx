import {
  CircuitJson3dPlacementViewer,
  type PlacementHistoryLayout,
} from "../index"
import { placementBoard } from "../example-data/placement-board"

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
}

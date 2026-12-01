import type { AnyCircuitElement } from "circuit-json"

export const placementBoard: AnyCircuitElement[] = [
  {
    type: "pcb_board",
    pcb_board_id: "pcb_board_0",
    center: { x: 0, y: 0 },
    width: 42,
    height: 32,
    thickness: 1.6,
    num_layers: 2,
    material: "fr4",
    outline: [
      { x: -21, y: -13 },
      { x: -18, y: -16 },
      { x: 18, y: -16 },
      { x: 21, y: -13 },
      { x: 21, y: 13 },
      { x: 18, y: 16 },
      { x: -18, y: 16 },
      { x: -21, y: 13 },
    ],
  },
  {
    type: "pcb_silkscreen_text",
    pcb_silkscreen_text_id: "board_title",
    layer: "top",
    anchor_position: { x: -14.5, y: 12 },
    anchor_alignment: "center_left",
    font: "tscircuit2024",
    font_size: 1.3,
    text: "SENSOR HUB",
  },
  {
    type: "pcb_trace",
    pcb_trace_id: "top_example_trace",
    route: [
      { route_type: "wire", layer: "top", width: 0.35, x: -10, y: 0.4 },
      { route_type: "wire", layer: "top", width: 0.35, x: -5, y: 0.4 },
      { route_type: "wire", layer: "top", width: 0.35, x: 2, y: 7.4 },
      { route_type: "wire", layer: "top", width: 0.35, x: 7, y: 7.4 },
    ],
  },
]

const components = [
  { ref: "U1", x: -9, y: -3, width: 6.2, height: 5.2, model: "soic8" },
  { ref: "U2", x: 9, y: 6, width: 6.2, height: 5.2, model: "soic8" },
  { ref: "J1", x: 13, y: -6, width: 5.1, height: 5.6, model: "pinrow3" },
  { ref: "C1", x: -2, y: 5, width: 2.4, height: 1.4, model: "0603" },
  { ref: "C2", x: 3, y: -8, width: 2.4, height: 1.4, model: "0603" },
  { ref: "R1", x: -14, y: 3, width: 2.4, height: 1.4, model: "0603" },
  { ref: "R2", x: 1, y: 8, width: 2.4, height: 1.4, model: "0603" },
  { ref: "R3", x: -11, y: 7, width: 2.4, height: 1.4, model: "0603" },
  {
    ref: "C3",
    x: 3,
    y: -5,
    width: 2.4,
    height: 1.4,
    model: "0603",
    bottom: true,
  },
]

for (const { ref, x, y, width, height, model, bottom } of components) {
  const pcbId = "pcb_" + ref
  const sourceId = "source_" + ref
  const layer = bottom ? "bottom" : "top"
  placementBoard.push(
    {
      type: "source_component",
      ftype: "simple_chip",
      name: ref,
      source_component_id: sourceId,
    },
    {
      type: "pcb_component",
      pcb_component_id: pcbId,
      source_component_id: sourceId,
      center: { x, y },
      footprint_origin: { x, y },
      obstructs_within_bounds: true,
      width,
      height,
      rotation: 0,
      layer,
    },
    {
      type: "cad_component",
      cad_component_id: "cad_" + ref,
      pcb_component_id: pcbId,
      source_component_id: sourceId,
      footprinter_string: model,
      anchor_alignment: "center_of_component_on_board_surface",
      model_object_fit: "contain_within_bounds",
      position: { x, y, z: bottom ? -0.8 : 0.8 },
      rotation: { x: 0, y: 0, z: 0 },
    },
    {
      type: "pcb_silkscreen_text",
      pcb_silkscreen_text_id: "label_" + ref,
      pcb_component_id: pcbId,
      layer,
      anchor_position: { x, y: y + height / 2 + 1.1 },
      anchor_alignment: "center",
      font: "tscircuit2024",
      font_size: 0.85,
      text: ref,
    },
    {
      type: "pcb_courtyard_rect",
      pcb_courtyard_rect_id: "court_" + ref,
      pcb_component_id: pcbId,
      center: { x, y },
      width: width + 0.5,
      height: height + 0.5,
      layer,
    },
  )
  const pinCount = model === "soic8" ? 8 : model === "pinrow3" ? 3 : 2
  for (let pin = 0; pin < pinCount; pin++) {
    const row = pin < pinCount / 2 ? 1 : -1
    const xOffset =
      model === "soic8"
        ? (width / 2 - 0.3) * row
        : model === "pinrow3"
          ? (pin - 1) * 2.54
          : 0.8 * row
    const yOffset = model === "soic8" ? ((pin % 4) - 1.5) * 1.27 : 0
    placementBoard.push({
      type: "pcb_smtpad",
      pcb_smtpad_id: "pad_" + ref + "_" + pin,
      pcb_component_id: pcbId,
      shape: "rect",
      layer,
      x: x + xOffset,
      y: y + yOffset,
      width: 0.65,
      height: 0.75,
      port_hints: [String(pin + 1)],
    })
  }
}

for (const [index, x, y] of [
  [1, -17.5, -12.5],
  [2, 17.5, -12.5],
  [3, -17.5, 12.5],
  [4, 17.5, 12.5],
]) {
  placementBoard.push({
    type: "pcb_hole",
    pcb_hole_id: "hole_" + index,
    hole_shape: "circle",
    hole_diameter: 2.6,
    x,
    y,
  })
}

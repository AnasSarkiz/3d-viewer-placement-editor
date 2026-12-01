function pose({ x, y, rot, side }) {
  return { x, y, rotation: rot, side }
}

function boardGeometry({ width, height, center, outline, holes }) {
  return { width, height, center, outline, mountingHoles: holes }
}

export function makePlacementDraft(model, boardEdits, prompt) {
  const changes = model.changedIds.map((id) => {
    const part = model.partById.get(id)
    return {
      reference: part.reference,
      pcbComponentId: part.pcbComponentId,
      sourceComponentId: part.sourceComponentId,
      cadComponentIds: part.cadComponentIds,
      before: pose(model.original[id]),
      after: pose(model.poses[id]),
    }
  })
  const board = boardEdits.changedCount
    ? {
        pcbBoardId: boardEdits.board.pcb_board_id,
        before: boardGeometry(boardEdits.original),
        after: boardGeometry(boardEdits.state),
      }
    : undefined
  return { changes, ...(board && { board }), prompt }
}

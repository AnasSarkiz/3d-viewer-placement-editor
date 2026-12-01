import type { BoardEdits } from "./board-edits"
import { roundPlacement } from "./placement-transform"

const numberText = (value: number) => String(roundPlacement(value))

export function renderBoardEditDialog(
  body: HTMLElement,
  boardEdits: BoardEdits,
  close: () => void,
) {
  const form = document.createElement("form")
  form.id = "board-edit-form"
  body.replaceChildren(form)
  const choice = document.createElement("label")
  choice.className = "key-row"
  choice.textContent = "Edit"
  const target = document.createElement("select")
  target.id = "board-edit-target"
  choice.append(target)
  form.append(choice)
  target.add(new Option("Board outline", "board"))
  for (const ref of boardEdits.mounts.keys())
    target.add(new Option(ref + " mounting hole", ref))
  target.value =
    boardEdits.target && boardEdits.mounts.has(boardEdits.target)
      ? boardEdits.target
      : "board"
  const fields = document.createElement("div")
  fields.className = "fields"
  form.append(fields)
  const aspect = document.createElement("label")
  aspect.className = "flip-field"
  const ratio = document.createElement("input")
  ratio.type = "checkbox"
  aspect.append(ratio, " Preserve aspect ratio")
  form.append(aspect)
  const note = document.createElement("p")
  note.className = "muted"
  form.append(note)
  const error = document.createElement("p")
  error.setAttribute("role", "alert")
  error.hidden = true
  form.append(error)
  const footer = document.createElement("div")
  footer.className = "dialog-footer"
  form.append(footer)
  const edit = document.createElement("button")
  edit.type = "button"
  edit.id = "board-edit-drag"
  edit.className = "quiet"
  edit.textContent = "Edit on board"
  const apply = document.createElement("button")
  apply.type = "submit"
  apply.className = "primary"
  apply.textContent = "Apply to preview"
  footer.append(edit, apply)
  edit.onclick = () => {
    close()
    boardEdits.enter(target.value)
  }
  const inputs: Record<string, HTMLInputElement> = {}
  const field = (key: string, label: string, value: number) => {
    const row = document.createElement("label")
    row.textContent = label + " (mm)"
    const input = document.createElement("input")
    input.id = "board-" + key
    input.className = "number-field"
    input.type = "number"
    input.step = "any"
    input.required = true
    input.value = numberText(value)
    if (["width", "height", "drill", "outer"].includes(key))
      input.min = "0.000001"
    row.append(input)
    fields.append(row)
    inputs[key] = input
    return input
  }
  const render = () => {
    fields.replaceChildren()
    error.hidden = true
    const t = target.value
    aspect.hidden = t !== "board"
    if (t === "board") {
      const w = boardEdits.state.width,
        h = boardEdits.state.height
      field("width", "Width", w)
      field("height", "Height", h)
      inputs.width.oninput = () => {
        if (ratio.checked && Number.isFinite(inputs.width.valueAsNumber))
          inputs.height.value = numberText((h * inputs.width.valueAsNumber) / w)
      }
      inputs.height.oninput = () => {
        if (ratio.checked && Number.isFinite(inputs.height.valueAsNumber))
          inputs.width.value = numberText((w * inputs.height.valueAsNumber) / h)
      }
      note.textContent =
        "These dimensions resize about the center. Choose Edit on board to drag an edge, corner or outline point."
    } else {
      const h = boardEdits.state.holes[t]
      field("x", "X", h.x)
      field("y", "Y", h.y)
      field("drill", "Drill diameter", h.drill)
      field("outer", "Pad diameter", h.outer)
      note.textContent =
        "Drag the mounting hole on either face to move its plated pad and drill together."
    }
  }
  target.onchange = render
  render()
  form.onsubmit = (e) => {
    e.preventDefault()
    const t = target.value,
      state = boardEdits.state
    try {
      const update =
        t === "board"
          ? {
              ...state,
              width: inputs.width.valueAsNumber,
              height: inputs.height.valueAsNumber,
            }
          : {
              ...state,
              holes: {
                ...state.holes,
                [t]: {
                  x: inputs.x.valueAsNumber,
                  y: inputs.y.valueAsNumber,
                  drill: inputs.drill.valueAsNumber,
                  outer: inputs.outer.valueAsNumber,
                },
              },
            }
      boardEdits.applyDialogEdit(update, t)
      close()
    } catch (e) {
      error.hidden = false
      error.textContent =
        e instanceof Error ? e.message : "Could not apply board changes."
    }
  }
}

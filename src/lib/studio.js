import { createNativeViewer } from "./native-viewer.tsx"
import { NativePlacementInteractions } from "./interactions.js"
import { angleDelta, PlacementModel } from "./placement-model.js"
import {
  mountPlacementTools,
  applyPlacementTool,
  planPlacementTool,
} from "./placement-tools.js"
import { createPlacementGeometry } from "./placement-geometry.js"
import { BoardEdits } from "./board-edits.js"
import { createRoutePreview } from "./routing-preview.js"
import { renderIcons } from "./icons.js"
import { installDesignUI } from "./design-ui.js"
import { mountPlacementHistory } from "./placement-history.js"
import { readPlacementBoard } from "./read-placement-board"
import { makePlacementDraft } from "./placement-draft.js"
import { placementShell } from "./shell.js"
import {
  scopeViewerControls,
  viewerMarkup,
  viewerSelector,
} from "./viewer-markup.js"

export function mountPlacementViewer(root, circuit, options) {
  const {
    identifier,
    boardTitle = "PCB placement",
    sourcePath,
    historyLayout,
    onDraftChange,
    onUsePrompt,
    resolveStaticAsset,
  } = options
  const { board: pcbBoard, parts, cadByPart } = readPlacementBoard(circuit)
  const board = { ...pcbBoard, boardTitle, sourcePath }
  const lifetime = new AbortController()
  const { signal } = lifetime
  viewerMarkup(root, placementShell, identifier)
  root.dataset.historyLayout = historyLayout
  const $ = (selector) =>
    root.querySelector(viewerSelector(selector)) ?? root.querySelector(selector)
  $(".board-title").textContent = boardTitle
  const modal = $("#modal")
  const promptPanel = $("#prompt-panel")
  const promptButton = $("#generate")
  const promptText = $("#prompt-text")
  const usePrompt = $("#use-prompt")
  usePrompt.hidden = !onUsePrompt
  const boardEdits = new BoardEdits(circuit, pcbBoard)
  const model = new PlacementModel(parts, board, boardEdits)
  const groups = model.groups
  const geometry = createPlacementGeometry(parts, circuit)
  const routes = createRoutePreview(circuit, parts)
  let draft = { changes: [], prompt: "" }
  let draftSignature
  const settings = {
    mode: "move",
    pivot: "center",
    rotationSnap: 90,
    snap: 0.5,
    showGuides: true,
    showGrid: true,
    trackpad: false,
    anchorSnap: false,
    directionalBox: false,
    showRotationRing: false,
  }
  let designUI, placementHistory
  let moveNumber = ""
  let native,
    gestures,
    routeGuides,
    pickingUp = false,
    viewName = "Top",
    toastTimer,
    keyboardMove
  let boardPick = null,
    lastBoardProposal = null
  const esc = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    )
  const fmt = (n) => String(Number(n.toFixed(4))).replace("-", "−")
  const setText = (el, value) => {
    if (el.textContent !== value) el.textContent = value
  }
  const titleCase = (s) => s[0].toUpperCase() + s.slice(1)
  function toast(message) {
    clearTimeout(toastTimer)
    setText($("#notice"), message)
    $("#notice").hidden = false
    toastTimer = setTimeout(() => ($("#notice").hidden = true), 2100)
  }
  function currentSide() {
    return gestures?.visibleSide() ?? "top"
  }
  function followSelection() {
    if (!gestures || !model.selected.length) return
    const side = model.poses[model.selected[0]].side
    if (!model.selected.every((id) => model.poses[id].side === side)) return
    // Follow the destination while a sided preset is still animating.
    const expectedSide =
      viewName === "Top" ||
      viewName === "Perspective" ||
      viewName === "Isometric"
        ? "top"
        : viewName === "Bottom" || viewName === "Underside"
          ? "bottom"
          : currentSide()
    if (side === expectedSide) return
    const flat = ["Top", "Bottom"].includes(viewName)
    setView(
      side === "bottom"
        ? flat
          ? "Bottom"
          : "Underside"
        : flat
          ? "Top"
          : "Perspective",
    )
  }
  function displayView(name) {
    viewName = name
    const flat = name === "Top" || name === "Bottom"
    $("#view").value = flat ? name : "Perspective"
    refreshDesign()
  }
  function refreshDesign() {
    const mode =
      boardEdits.editing && boardEdits.target === "board"
        ? "outline"
        : gestures?.boxArmed
          ? "select"
          : settings.mode
    designUI?.refresh({
      mode,
      pivot: settings.pivot,
      selected: model.selected,
      grid: settings.showGrid,
    })
  }
  function setView(view) {
    native?.setProjection(
      view === "Top" || view === "Bottom" ? "orthographic" : "perspective",
    )
    displayView(view)
    gestures?.setView(view)
  }
  function syncTools() {
    gestures?.setState(settings)
    updateHint()
  }
  function updateHint() {
    $("#rotate-selection").setAttribute(
      "aria-pressed",
      String(settings.mode === "rotate"),
    )
    const handle = gestures?.hoverHandle
    const moveHint =
      handle === "X" || handle === "Y"
        ? "Drag along " + handle + "   ·   Ctrl / ⌘ to snap"
        : handle === "center"
          ? "Drag anywhere in the board plane"
          : "Drag a part to move freely   ·   Drag X or Y for one axis"
    const hints = {
      select:
        "Drag to box select   ·   Shift-click to add   ·   Middle-drag to pan",
      move: model.selected.length
        ? moveHint
        : "Drag to box select   ·   Middle-drag to pan   ·   Right-drag to orbit",
      pan: "Left or middle-drag to pan   ·   Hold Shift to pan faster",
      rotate: model.selected.length
        ? "Board angle snap · " +
          settings.rotationSnap +
          "°   ·   Hold Alt / Option for free rotation"
        : "Click a component to show its rotation ring",
    }
    const step = gestures?.individualStep
    const moveAxis = gestures?.gesture?.axis
    const moving = step
      ? model.label(step.id) +
        " (" +
        step.index +
        "/" +
        step.total +
        ")   ·   Click to place   ·   Tab to skip   ·   Esc to cancel"
      : moveAxis
        ? "Move " +
          moveAxis +
          (moveNumber ? "   " + moveNumber + " mm" : "") +
          "   ·   Enter to place   ·   Esc to cancel"
        : "Move on PCB   ·   X / Y to constrain   ·   Click to place   ·   Esc to cancel"
    const mechanical =
      boardEdits.target === "board"
        ? "Squares resize   ·   Circles reshape   ·   Shift keeps proportions"
        : "Drag the mounting hole   ·   Esc to finish"
    let hint = hints[settings.mode]
    if (gestures?.boxArmed)
      hint =
        "Box select   ·   Drag from any point   ·   Shift to add   ·   Esc to cancel"
    else if (boardPick || gestures?.awaitingReference)
      hint = "Click a reference point   ·   Esc to cancel"
    else if (pickingUp) hint = moving
    else if (boardEdits.editing && settings.mode !== "pan") hint = mechanical
    setText($("#hint"), hint)
    $(".status").classList.toggle("carrying", pickingUp)
    refreshDesign()
  }
  function showMarqueeCount(count) {
    const label = $("#marquee-status")
    label.hidden = count == null
    $(".status").classList.toggle("boxing", count != null)
    if (count != null)
      setText(label, count + " selected   ·   Release to finish")
  }
  function sync(reason) {
    if (lastBoardProposal !== model.boardProposal) {
      lastBoardProposal = model.boardProposal
      boardEdits.sync(lastBoardProposal)
      model.board = { ...board, ...boardEdits.boundary }
    }
    gestures?.sync()
    routeGuides?.sync()
    const n = model.selected.length,
      count = model.changedIds.length + boardEdits.changedCount
    if (reason !== "preview") publishDraft()
    promptButton.disabled = !draft.prompt && !promptPanel.open
    promptButton.title = count
      ? "Review proposed placement changes"
      : "Move, rotate, or flip a component to review its prompt"
    $("#pending").hidden = !count
    setText($("#pending"), String(count))
    $("#undo").disabled = !model.canUndo
    $("#redo").disabled = !model.canRedo
    $("#precision").hidden = !n
    $("#rotate-selection").hidden = !n
    $("#flip-selection").hidden = !n
    $(".status").classList.toggle("has-selection", n > 0)
    if (!n) {
      const { width, height } = boardEdits.state
      const outline =
        "Board outline   ·   " + fmt(width) + " × " + fmt(height) + " mm"
      setText(
        $("#status-text"),
        boardEdits.editing
          ? boardEdits.target === "board"
            ? outline
            : boardEdits.target
          : "No selection",
      )
    } else {
      const pose = model.gesture?.ids.length
          ? model.center(model.poses, model.gesture.ids)
          : model.center(),
        id = model.selected[0],
        side = model.poses[id].side
      const selected = n === 1 ? model.label(id) : n + " selected"
      const where = model.selected.every(
        (ref) => model.poses[ref].side === side,
      )
        ? titleCase(side)
        : "Both sides"
      const start = model.gesture?.center
      const xy = start
        ? "ΔX " + fmt(pose.x - start.x) + "   ΔY " + fmt(pose.y - start.y)
        : "X " + fmt(pose.x) + "   Y " + fmt(pose.y)
      const constraint =
        start && gestures?.isMoving && gestures.gesture.axis
          ? "  ·  " + gestures.gesture.axis + " axis"
          : ""
      setText(
        $("#status-text"),
        selected +
          "  ·  " +
          where +
          constraint +
          "  ·  " +
          xy +
          " mm" +
          (n === 1 ? "  ·  " + fmt(pose.rot) + "°" : "") +
          (model.hasLockedSelection ? "  ·  Locked" : ""),
      )
    }
    if (promptPanel.open && reason !== "preview") refreshPrompt()
    if (reason !== "preview") {
      updateHint()
      placementHistory?.sync(reason)
    }
  }
  function editHistory(action) {
    if (boardEdits.drag) {
      boardEdits.cancelDrag()
      return
    }
    if (gestures?.isPickedUp) {
      gestures.cancelGesture()
      return
    }
    finishNudge()
    gestures?.cancelGesture()
    const sides = model.selected.map((id) => model.poses[id].side).join()
    model[action]()
    if (sides !== model.selected.map((id) => model.poses[id].side).join())
      followSelection()
  }
  function flip() {
    if (gestures?.transformMove({ flipSide: true })) return
    if (!gestures?.selectAtCursor()) return
    finishNudge()
    gestures.cancelGesture()
    model.flip()
    followSelection()
  }
  function turn(degrees) {
    if (gestures?.gesture?.type === "rotate") return
    if (gestures?.transformMove({ degrees })) return
    if (!gestures?.selectAtCursor()) return
    finishNudge()
    if (gestures.gesture) gestures.cancelGesture()
    gestures.rotateSelection(degrees)
  }
  function setMode(mode) {
    boardEdits.cancelDrag()
    boardEdits.exit()
    designUI?.hideRotation()
    gestures?.placePickup()
    finishNudge()
    gestures?.cancelGesture()
    settings.mode = mode
    syncTools()
  }
  function rotationTargets() {
    return gestures?.isMoving && model.gesture?.ids.length
      ? model.gesture.ids
      : model.selected
  }
  function openRotation(anchor) {
    if (!gestures || boardEdits.editing || modal.open) return
    finishNudge()
    const hasTarget = gestures.selectAtCursor()
    if (hasTarget && !model.canTransform(rotationTargets())) return
    if (!hasTarget) return
    const ids = rotationTargets(),
      ref = ids.at(-1)
    designUI.showRotation({
      angle: model.poses[ref].rot,
      ref: model.label(ref),
      count: ids.length,
      anchor,
    })
  }
  function cancelRotation() {
    designUI.hideRotation()
    native?.canvas.focus({ preventScroll: true })
  }
  function applyRotation(kind, value) {
    const ids = rotationTargets()
    if (!ids.length || !Number.isFinite(value) || !model.canTransform(ids))
      return
    const degrees =
      kind === "to"
        ? angleDelta(model.poses[ids.at(-1)].rot, value)
        : value % 360
    designUI.hideRotation()
    if (degrees && !gestures.transformMove({ degrees }))
      gestures.rotateSelection(degrees)
    native.canvas.focus({ preventScroll: true })
  }
  function cancelPendingRotation() {
    if (settings.mode === "rotate") gestures?.cancelGesture()
  }
  function toggleLock() {
    if (!gestures?.selectAtCursor()) return
    gestures.cancelGesture()
    const ids = model.selected,
      lock = !ids.every((id) => model.locked.has(id))
    model.setLocked(ids, lock)
  }
  function editGroup(action) {
    if (!model.selected.length) return
    gestures?.cancelGesture()
    finishNudge()
    if (!model.editGroup(action)) return
    if (action === "group") model.select(groups.expand(model.selected))
    toast(
      action === "group"
        ? "Selection grouped."
        : action === "split"
          ? "Selection detached from group."
          : "Selection ungrouped.",
    )
  }
  function finishNudge() {
    if (keyboardMove) {
      keyboardMove = null
      model.commit()
    }
  }
  function closeDialog() {
    if (modal.open) modal.close()
  }
  function closePrompt() {
    if (!promptPanel.open) return
    promptPanel.close()
    promptButton.disabled = !draft.prompt
    promptButton.setAttribute("aria-expanded", "false")
  }
  function refreshPrompt() {
    promptText.value = draft.prompt
    $("#copy-prompt").disabled = !draft.prompt
    usePrompt.disabled = !draft.prompt
  }
  function placementPrompt() {
    const edits = [
      model.prompt(),
      boardEdits.changedCount ? boardEdits.prompt() : "",
    ].filter(Boolean)
    if (!edits.length) return ""
    if (!model.changedIds.length)
      edits.unshift(
        "Update the PCB geometry for " +
          boardTitle +
          (sourcePath ? " in " + sourcePath : "") +
          ".",
      )
    const routing = routes.describe(model.changedIds)
    if (routing) edits.push(routing)
    return edits.join("\n\n")
  }
  function publishDraft() {
    const next = makePlacementDraft(model, boardEdits, placementPrompt())
    const signature = JSON.stringify(next)
    if (signature === draftSignature) return
    draftSignature = signature
    draft = next
    onDraftChange?.(structuredClone(draft))
  }
  $("#close-prompt").onclick = () => {
    closePrompt()
    promptButton.focus({ preventScroll: true })
  }
  usePrompt.onclick = () => {
    if (draft.prompt) onUsePrompt?.(structuredClone(draft))
  }
  $("#copy-prompt").onclick = async () => {
    if (!draft.prompt) return
    try {
      await navigator.clipboard.writeText(draft.prompt)
      if (!signal.aborted) toast("Placement prompt copied.")
    } catch {
      if (signal.aborted) return
      promptText.focus()
      promptText.select()
      toast("Press Ctrl / ⌘ C to copy the selected prompt.")
    }
  }
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      const r = modal.getBoundingClientRect()
      if (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        closeDialog()
    }
  })
  $("#close").onclick = closeDialog
  function pickBoardPoint(onPicked) {
    const canvas = native.canvas,
      viewport = $("#native-viewport"),
      events = new AbortController()
    let pointer = null
    function end(point) {
      events.abort()
      boardPick = null
      viewport.classList.remove("picking-reference")
      if (signal.aborted) return
      modal.showModal()
      updateHint()
      if (point) onPicked(point)
    }
    boardPick = () => end(null)
    closeDialog()
    viewport.classList.add("picking-reference")
    canvas.focus({ preventScroll: true })
    updateHint()
    const listen = {
      capture: true,
      passive: false,
      signal: AbortSignal.any([events.signal, signal]),
    }
    viewport.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopImmediatePropagation()
        pointer = e.pointerId
        canvas.setPointerCapture(pointer)
      },
      listen,
    )
    viewport.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId !== pointer) return
        e.preventDefault()
        e.stopImmediatePropagation()
        const p = gestures.point(e),
          side = currentSide(),
          z = (side === "top" ? 1 : -1) * gestures.half
        const anchor =
          !e.ctrlKey &&
          !e.metaKey &&
          geometry.nearestAnchor(model.poses, p, {
            side,
            maxDistance: 7,
            project: (a) => gestures.xy(a.x, a.y, z),
          })
        const point = anchor
          ? { x: anchor.x, y: anchor.y }
          : gestures.plane(p, z)
        if (canvas.hasPointerCapture(pointer))
          canvas.releasePointerCapture(pointer)
        end(point)
      },
      listen,
    )
    viewport.addEventListener("pointercancel", () => end(null), listen)
    window.addEventListener("blur", () => end(null), {
      once: true,
      signal: listen.signal,
    })
  }
  function openDialog(name, initial = "absolute") {
    if (!gestures) return
    designUI?.hideRotation()
    if (boardPick) boardPick()
    if (boardEdits.editing) boardEdits.exit()
    closePrompt()
    closeDialog()
    gestures?.placePickup()
    finishNudge()
    gestures?.cancelGesture()
    const body = $("#modal-body")
    const headings = {
      board: "Board geometry",
      parts: "Components",
      findMove: "Find and move a component",
      help: "Scene controls",
      precision:
        model.selected.length === 1
          ? "Transform · " + model.label(model.selected[0])
          : "Transform · " + model.selected.length + " components",
    }
    setText($("#modal-title"), headings[name])
    if (name === "board") {
      boardEdits.renderDialog(body, closeDialog)
    } else if (name === "parts" || name === "findMove") {
      body.innerHTML =
        '<input type="search" id="search" autocomplete="off" placeholder="Search by reference or part number" aria-label="Find components"><div class="part-list" id="part-list"></div><div class="dialog-footer"><button id="clear-selection" class="quiet">Clear selection</button><button id="done" class="primary">Done</button></div>'
      const list = $("#part-list")
      const groupControls = document.createElement("div")
      groupControls.className = "part-groups"
      list.before(groupControls)
      function renderGroups() {
        groupControls.replaceChildren()
        if (name === "findMove") return
        const add = (label, fn) => {
          const button = document.createElement("button")
          button.className = "quiet"
          button.type = "button"
          button.textContent = label
          button.onclick = () => {
            fn()
            filter()
          }
          groupControls.append(button)
        }
        if (groups.groups.length) {
          const picker = document.createElement("select")
          picker.setAttribute("aria-label", "Select a saved group")
          picker.add(new Option("Saved groups…", ""))
          const saved = groups.groups
          saved.forEach((members, index) =>
            picker.add(
              new Option(
                groups.label(members, (id) => model.label(id)),
                String(index),
              ),
            ),
          )
          picker.onchange = () => {
            if (picker.value !== "") {
              model.select(saved[Number(picker.value)])
              filter()
            }
          }
          groupControls.append(picker)
        }
        if (model.selected.length > 1)
          add("Group selection", () => editGroup("group"))
        if (
          model.selected.some(
            (id) =>
              groups.membersOf(id).length || model.lastMovedGroup.includes(id),
          )
        ) {
          add("Detach selection", () => editGroup("split"))
          add("Ungroup", () => editGroup("ungroup"))
        }
      }
      const updateSelected = () =>
        setText(
          $("#done"),
          (name === "findMove" ? "Pick up" : "Done") +
            (model.selected.length
              ? " · " + model.selected.length + " selected"
              : ""),
        )
      function filter() {
        const q = $("#search").value.trim().toLowerCase()
        const rows = parts
          .filter((p) =>
            [p.reference, p.part, p.group, p.id]
              .join(" ")
              .toLowerCase()
              .includes(q),
          )
          .sort((a, b) =>
            a.reference.localeCompare(b.reference, undefined, {
              numeric: true,
            }),
          )
        list.innerHTML =
          rows
            .map(
              (p) =>
                '<label class="part-option"><input type="checkbox" data-part="' +
                esc(p.id) +
                '" aria-label="Select ' +
                esc(p.reference) +
                '" ' +
                (model.selected.includes(p.id) ? "checked" : "") +
                '><span class="ref">' +
                esc(p.reference) +
                '</span><span class="part-name">' +
                esc(p.part || p.group) +
                '</span><span class="part-side">' +
                titleCase(model.poses[p.id].side) +
                "</span></label>",
            )
            .join("") || '<p class="muted">No matching parts.</p>'
        updateSelected()
        renderGroups()
      }
      list.onchange = (e) => {
        const id = e.target.dataset.part
        if (!id) return
        model.select(
          e.target.checked
            ? name === "findMove"
              ? [id]
              : [...model.selected, id]
            : model.selected.filter((p) => p !== id),
        )
        filter()
      }
      $("#clear-selection").onclick = () => {
        model.select([])
        filter()
      }
      $("#done").onclick = () => {
        closeDialog()
        if (name === "findMove") gestures.startMove()
        else followSelection()
      }
      $("#search").oninput = filter
      filter()
    } else if (name === "precision") {
      const center = model.handleCenter(settings.pivot),
        id = model.selected.at(-1)
      body.innerHTML =
        '<form id="transform-form"><div class="fields">' +
        [
          ["x", "X (mm)"],
          ["y", "Y (mm)"],
          ["rot", "Rotation (°)"],
        ]
          .map(
            ([k, label]) =>
              "<label>" +
              label +
              '<input class="number-field" type="number" required step="any" id="pose-' +
              k +
              '" value="' +
              center[k] +
              '"></label>',
          )
          .join("") +
        "</div>" +
        (model.selected.length > 1
          ? '<p class="muted" style="margin-top:8px">Position uses ' +
            (settings.pivot === "pivot"
              ? "the pivot of " + esc(model.label(id))
              : "the group center") +
            ". Rotation is relative to " +
            esc(model.label(id)) +
            ".</p>"
          : "") +
        '<label class="flip-field"><input type="checkbox" id="flip-side">Flip to the opposite board side</label><div class="dialog-footer"><button type="button" id="revert-selection" class="quiet">Revert selection</button><button class="primary" type="submit">Apply to preview</button></div></form>'
      $("#revert-selection").disabled = !model.selected.some((id) =>
        model.changedIds.includes(id),
      )
      $("#revert-selection").onclick = () => {
        model.revert(model.selected)
        closeDialog()
        followSelection()
      }
      $("#transform-form").onsubmit = (e) => {
        e.preventDefault()
        const flipSide = $("#flip-side").checked
        gestures.setSelectionAxes({
          x: $("#pose-x").valueAsNumber,
          y: $("#pose-y").valueAsNumber,
          rot: $("#pose-rot").valueAsNumber,
          flipSide,
        })
        closeDialog()
        if (flipSide) followSelection()
      }
      const lock = document.createElement("button")
      lock.type = "button"
      lock.className = "quiet"
      lock.id = "lock-selection"
      lock.textContent = model.selected.every((id) => model.locked?.has(id))
        ? "Unlock selection"
        : "Lock selection"
      lock.onclick = () => {
        toggleLock()
        closeDialog()
      }
      $("#revert-selection").after(lock)
      mountPlacementTools(body, model, {
        initial,
        pickPoint: pickBoardPoint,
        onApply: () => {
          closeDialog()
          followSelection()
        },
        onCommand(action, options) {
          closeDialog()
          if (action === "individual") gestures.startMoveIndividually()
          else if (action === "reference") gestures.startMoveWithReference()
          else if (action === "packMove")
            gestures.startMove({
              initialPoses: planPlacementTool(model, "pack", options),
            })
        },
      })
    } else {
      const shortcuts = [
        [
          "Orbit around the board",
          "Right-drag, Alt / Option + left-drag, or drag the view cube",
        ],
        ["Pan the view", "Middle-drag or left-drag with Pan (Q)"],
        ["Pan with a touchpad on Windows", "Ctrl + Alt + left-drag"],
        ["Pan with a trackpad on macOS", "⌘ + ⌥ + left-drag"],
        [
          "Zoom",
          "Wheel or two-finger scroll in Mouse mode. Pinch or Alt / Option + right-drag.",
        ],
        ["Zoom on macOS", "Control + left-drag, with or without Option"],
        ["Pan or zoom faster", "Hold Shift during the drag"],
        ["Frame selection / frame all", "F / Home"],
        [
          "Choose a board face or inspect in 3D",
          "Top view / Bottom view / Orbit view",
        ],
        ["Align the camera", "Click an axis on the view cube"],
        [
          "Switch perspective / orthographic",
          "Click the center of the view cube",
        ],
        ["Move along one axis", "W, then drag the X or Y arrow"],
        ["Move in the board plane", "Drag a selected component"],
        ["Constrain a free drag or pickup", "X or Y, press again to release"],
        ["Rotate in the board plane", "E, then drag. Snaps to board angles."],
        ["Rotate counterclockwise / clockwise", "R / Shift + R"],
        ["Rotate freely with the ring", "Hold Alt / Option while dragging"],
        ["Rotate by or set an exact angle", "Alt / Option + R"],
        ["Snap a move", "Hold Ctrl / ⌘ during the drag"],
        [
          "Enter a position",
          "Select a part, then choose Placement → Transform",
        ],
        ["Select multiple components", "Drag from empty space, or B then drag"],
        ["Extend or toggle selection", "Shift-drag or Shift-click"],
        [
          "Resize or reshape the board",
          "Edit board outline, then drag a square or circle",
        ],
        [
          "Move a group / isolate a member",
          "Drag a selected part / double-click it",
        ],
        ["Group / ungroup", "Ctrl / ⌘ G / Ctrl / ⌘ Shift G"],
        ["Flip to the other board side", "L"],
        ["Nudge by one or ten steps", "Arrow / Shift + arrow"],
        ["Undo / redo", "Ctrl / ⌘ Z / Ctrl / ⌘ Shift Z"],
        ["Cancel the current drag", "Esc"],
      ]
      body.innerHTML = shortcuts
        .map(
          ([a, b]) =>
            '<div class="key-row"><span>' +
            a +
            "</span><kbd>" +
            b +
            "</kbd></div>",
        )
        .join("")
      body.insertAdjacentHTML(
        "beforeend",
        '<label class="key-row snap-setting">Movement snap<select id="snap" aria-label="Movement snap"><option value="0">Free</option><option value="0.1">0.1 mm</option><option value="0.5">0.5 mm</option><option value="1">1 mm</option></select></label>',
      )
      $("#snap").value = String(settings.snap)
      $("#snap").onchange = (e) => {
        settings.snap = Number(e.target.value)
        syncTools()
      }
      body.insertAdjacentHTML(
        "beforeend",
        '<label class="key-row">Rotation step (°)<input id="rotation-snap" class="number-field" type="number" min="0.1" max="180" step="0.1" required></label>',
      )
      const rotationStep = $("#rotation-snap")
      rotationStep.value = String(settings.rotationSnap)
      rotationStep.onchange = () => {
        if (rotationStep.validity.valid)
          settings.rotationSnap = rotationStep.valueAsNumber
        rotationStep.value = String(settings.rotationSnap)
        syncTools()
      }
      body.insertAdjacentHTML(
        "beforeend",
        '<label class="key-row">Navigation<select id="navigation"><option value="mouse">Mouse</option><option value="trackpad">Trackpad</option></select></label><p class="muted" id="trackpad-help">Two-finger scroll orbits. Pinch zooms.</p><label class="key-row">Snap to pads and footprint origins<input id="anchor-snap" type="checkbox"></label><label class="key-row">Directional box selection (drag right to fully enclose)<input id="directional-box" type="checkbox"></label><label class="key-row">Show rotation ring on selection<input id="show-ring" type="checkbox"></label>',
      )
      $("#navigation").value = settings.trackpad ? "trackpad" : "mouse"
      $("#trackpad-help").hidden = !settings.trackpad
      $("#navigation").onchange = (e) => {
        settings.trackpad = e.target.value === "trackpad"
        $("#trackpad-help").hidden = !settings.trackpad
        syncTools()
      }
      for (const [id, key] of [
        ["anchor-snap", "anchorSnap"],
        ["directional-box", "directionalBox"],
        ["show-ring", "showRotationRing"],
      ]) {
        const input = $("#" + id)
        input.checked = settings[key]
        input.onchange = () => {
          settings[key] = input.checked
          syncTools()
        }
      }
    }
    // Rescope controls after constructing the dialog's fields.
    scopeViewerControls(body, identifier + "-dialog")
    renderIcons(body)
    modal.showModal()
    if (name === "parts" || name === "findMove") $("#search").focus()
  }
  promptButton.onclick = () => {
    if (!gestures) return
    if (designUI.rotationOpen) cancelRotation()
    if (promptPanel.open) {
      closePrompt()
      return
    }
    if (boardPick) boardPick()
    gestures.placePickup()
    closeDialog()
    refreshPrompt()
    promptPanel.show()
    promptButton.setAttribute("aria-expanded", "true")
    native?.canvas.focus({ preventScroll: true })
  }
  $("#help").onclick = () => openDialog("help")
  $("#precision").onclick = () => openDialog("precision")
  $("#rotate-selection").onclick = (e) => openRotation(e.currentTarget)
  $("#flip-selection").onclick = () => {
    flip()
    native?.canvas.focus({ preventScroll: true })
  }
  $("#undo").onclick = () => editHistory("undo")
  $("#redo").onclick = () => editHistory("redo")
  $("#view").onchange = (e) => {
    setView(e.target.value)
    native?.canvas.focus({ preventScroll: true })
  }
  $("#fit").onclick = () => gestures?.fit()
  root.addEventListener(
    "keydown",
    (e) => {
      if (!gestures) return
      if (boardPick) {
        if (e.key === "Escape") {
          boardPick()
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        return
      }
      if (
        e.key === "Escape" &&
        promptPanel.open &&
        promptPanel.contains(e.target)
      ) {
        closePrompt()
        promptButton.focus({ preventScroll: true })
        e.preventDefault()
        return
      }
      if (
        modal.open ||
        e.target.closest?.(
          viewerSelector(
            "#rotation-entry,input,select,textarea,[contenteditable],.menu-popup,.menu-trigger,[data-history-ui]",
          ),
        )
      )
        return
      const k = e.key.toLowerCase(),
        cmd = e.ctrlKey || e.metaKey
      if (k === "alt") gestures?.updateRotationFreedom(e.altKey)
      if (gestures?.isNavigating) {
        if (k !== "escape") return
        gestures.cancelNavigation()
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      if (e.repeat && ["a", "q", "w", "e"].includes(k)) return
      if (gestures?.isMoving && !cmd && !e.altKey) {
        const moveAxis = gestures.gesture.axis
        if (k === "x" || k === "y" || (e.shiftKey && k === "z")) {
          if (!e.repeat && !["X", "Y"].includes(gestures.gesture.handle)) {
            const axis = k === "z" ? null : k.toUpperCase()
            moveNumber = ""
            gestures.setMoveAxis(moveAxis === axis ? null : axis)
            updateHint()
          }
          e.preventDefault()
          return
        }
        if (
          gestures.isPickedUp &&
          moveAxis &&
          (k === "backspace" || /^[0-9.+-]$/.test(k))
        ) {
          const next =
            k === "backspace" ? moveNumber.slice(0, -1) : moveNumber + k
          if (/^[+-]?\d*\.?\d*$/.test(next) && next.length < 14) {
            moveNumber = next
            gestures.setMoveAxis(
              moveAxis,
              next && Number.isFinite(Number(next)) ? Number(next) : null,
            )
            updateHint()
          }
          e.preventDefault()
          return
        }
        if (
          k === "enter" &&
          moveNumber &&
          !Number.isFinite(Number(moveNumber))
        ) {
          e.preventDefault()
          return
        }
      }
      if (boardEdits.editing && k === "escape") {
        boardEdits.exit()
        e.preventDefault()
        return
      }
      if (
        boardEdits.editing &&
        !cmd &&
        k.startsWith("arrow") &&
        boardEdits.state.holes[boardEdits.target]
      ) {
        if (boardEdits.drag) return
        const ref = boardEdits.target,
          old = boardEdits.state.holes[ref],
          s = (settings.snap || 0.1) * (e.shiftKey ? 10 : 1)
        if (!keyboardMove) {
          model.begin([])
          keyboardMove = { x: 0, y: 0 }
        }
        const x = old.x + (k === "arrowleft" ? -s : k === "arrowright" ? s : 0),
          y = old.y + (k === "arrowdown" ? -s : k === "arrowup" ? s : 0)
        model.previewBoard({
          ...boardEdits.state,
          holes: { ...boardEdits.state.holes, [ref]: { ...old, x, y } },
        })
        e.preventDefault()
        return
      }
      if (
        boardEdits.editing &&
        !cmd &&
        ["l", "r", "[", "]", "m", "g", "d"].includes(k)
      ) {
        e.preventDefault()
        return
      }
      if (e.altKey && k !== "escape") {
        if (!cmd && (e.code === "KeyR" || k === "r")) {
          if (!e.repeat) openRotation()
        } else if (k === "s" && !cmd && model.selected.length) {
          if (!e.repeat) {
            gestures.cancelGesture()
            try {
              applyPlacementTool(model, "swap")
              followSelection()
            } catch (error) {
              toast(error.message)
            }
          }
        } else return
      } else if (cmd) {
        if (k === "z" || k === "y") {
          editHistory(k === "y" || e.shiftKey ? "redo" : "undo")
        } else if (k === "a") selectSide()
        else if (k === "m") {
          if (!e.repeat) gestures?.startMoveIndividually()
        } else if (k === "g") {
          if (!e.repeat) editGroup(e.shiftKey ? "ungroup" : "group")
        } else return
      } else if (k === "escape") {
        if (designUI.rotationOpen) cancelRotation()
        else if (gestures?.boxArmed) gestures.setBoxArmed(false)
        else if (
          model.gesture ||
          gestures?.gesture ||
          gestures?.awaitingReference
        ) {
          keyboardMove = null
          gestures?.cancelGesture()
          model.cancel()
        } else if (promptPanel.open) closePrompt()
        else model.select([])
      } else if (k === "b") startBox()
      else if (k === "a") {
        if (e.shiftKey) model.select([])
        else selectSide()
      } else if ((k === "m" || k === "p") && e.shiftKey) {
        if (gestures?.selectAtCursor())
          openDialog("precision", k === "m" ? "offset" : "relative")
      } else if (k === "m" || k === "g") {
        if (!e.repeat) {
          finishNudge()
          gestures?.startMove({ relative: k === "g" })
        }
      } else if (k === "d" && !e.repeat) {
        finishNudge()
        if (gestures?.startMove()) routeGuides?.start()
      } else if (k === "q") setMode("pan")
      else if (k === "w") setMode("move")
      else if (k === "e") {
        if (gestures?.isMoving) openRotation()
        else setMode("rotate")
      } else if (k === "r") {
        if (!e.repeat) turn((e.shiftKey ? -1 : 1) * settings.rotationSnap)
      } else if (k === "l" && e.shiftKey && !e.repeat) toggleLock()
      else if (k === "l" && !e.repeat) flip()
      else if (k === "tab" && gestures?.individualStep)
        gestures.skipIndividual()
      else if (k === "enter" && gestures?.isPickedUp) gestures.placePickup()
      else if (k === "p") openDialog("parts")
      else if (k === "t") openDialog("findMove")
      else if (k === "f") gestures?.frameSelection()
      else if (k === "home") gestures?.fit()
      else if (k === "?") openDialog("help")
      else if (k === "[" || k === "]")
        turn((k === "]" ? 1 : -1) * settings.rotationSnap)
      else if (
        ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k) &&
        model.selected.length
      ) {
        const s = (settings.snap || 0.1) * (e.shiftKey ? 10 : 1)
        const dx = k === "arrowleft" ? -s : k === "arrowright" ? s : 0,
          dy = k === "arrowdown" ? -s : k === "arrowup" ? s : 0
        if (!gestures?.transformMove({ dx, dy })) {
          cancelPendingRotation()
          if (!keyboardMove) {
            model.begin()
            keyboardMove = { x: 0, y: 0 }
          }
          keyboardMove.x += dx
          keyboardMove.y += dy
          model.translate(keyboardMove.x, keyboardMove.y)
        }
      } else return
      e.preventDefault()
      e.stopImmediatePropagation()
    },
    { capture: true, signal },
  )
  root.addEventListener(
    "keyup",
    (e) => {
      if (e.key === "Alt") gestures?.updateRotationFreedom(e.altKey)
      if (e.key.startsWith("Arrow")) finishNudge()
    },
    { signal },
  )
  root.addEventListener(
    "focusout",
    (e) => {
      if (!root.contains(e.relatedTarget)) finishNudge()
    },
    { signal },
  )
  window.addEventListener(
    "blur",
    () => {
      finishNudge()
      gestures?.cancelGesture()
    },
    { signal },
  )
  renderIcons(root)

  model.onChange = sync
  model.onBlocked = () =>
    toast(
      "Selection contains locked components. Unlock in Transform to move them.",
    )
  function startBox() {
    setMode("move")
    gestures?.setBoxArmed(true)
  }
  function selectSide() {
    boardEdits.cancelDrag()
    boardEdits.exit()
    gestures?.cancelGesture()
    model.select(
      parts
        .filter((part) => model.poses[part.id].side === currentSide())
        .map((part) => part.id),
    )
  }
  designUI = installDesignUI(
    root,
    {
      togglePivot() {
        settings.pivot = settings.pivot === "center" ? "pivot" : "center"
        syncTools()
      },
      toggleOutline() {
        if (!gestures) return
        const wasEditing = boardEdits.editing && boardEdits.target === "board"
        setMode("move")
        if (!wasEditing) boardEdits.enter()
      },
      selectAll: selectSide,
      frameSelection: () => gestures?.frameSelection(),
      selectNone() {
        gestures?.cancelGesture()
        model.select([])
      },
      toggleGrid() {
        settings.showGrid = !settings.showGrid
        syncTools()
      },
      setMode,
      openDialog,
      applyRotation,
      cancelRotation,
      reset() {
        if (boardPick) boardPick()
        closeDialog()
        closePrompt()
        boardEdits.cancelDrag()
        boardEdits.exit()
        finishNudge()
        gestures?.cancelGesture()
        model.reset()
        settings.pivot = "center"
        setMode("move")
        setView("Top")
        gestures?.fit()
        toast("Preview reset")
      },
    },
    signal,
  )
  placementHistory = mountPlacementHistory(root, model, historyLayout, {
    identifier,
    prepareChange() {
      if (boardPick) {
        boardPick()
        closeDialog()
      }
      closePrompt()
      boardEdits.cancelDrag()
      boardEdits.exit()
      designUI.hideRotation()
      finishNudge()
      gestures?.cancelGesture()
    },
    afterChange: followSelection,
  })
  sync("load")
  async function mount() {
    try {
      const viewChanged = displayView
      native = await createNativeViewer(
        $("#native-viewport"),
        circuit,
        { board, parts, cadByPart },
        {
          signal,
          resolveStaticAsset,
          cameraType: "orthographic",
          onProjectionChange: refreshDesign,
          onGeometryChange: (ids) => gestures?.refreshGeometry(ids),
          onViewChange: viewChanged,
          onProgress: (fraction) => {
            const percent = Math.round(fraction * 100)
            setText(
              $("#loading-label"),
              percent > 0
                ? "Loading components · " + percent + "%"
                : "Opening PCB…",
            )
          },
        },
      )
      if (signal.aborted) {
        native.destroy()
        return
      }
      gestures = new NativePlacementInteractions(native, model, {
        stage: $("#stage"),
        viewport: $("#native-viewport"),
        rotationReadout: $("#rotation-readout"),
        geometry,
        expandSelection: (ids) => model.expandSelection(ids),
        onViewChange: viewChanged,
        onMarqueeChange: showMarqueeCount,
        onHandleHover: updateHint,
        onPickupChange(active) {
          moveNumber = ""
          pickingUp = active
          designUI.hideRotation()
          routeGuides?.sync()
          updateHint()
        },
        onMovedToOtherSide: followSelection,
        onMoveStepChange() {
          moveNumber = ""
          designUI.hideRotation()
          updateHint()
        },
        onRotateTap: () => openRotation(),
        enteringAngle: () => designUI.rotationOpen,
      })
      boardEdits.attach(native, gestures, {
        busy: () => Boolean(boardPick),
        getSnap: () => settings.snap,
        onBegin: () => {
          gestures.cancelGesture()
          model.begin([])
        },
        onPreview: (snapshot) => model.previewBoard(snapshot),
        onCommit: () => model.commit(),
        onCancel: () => model.cancel(),
        onModeChange(active) {
          if (active) {
            finishNudge()
            gestures.cancelGesture()
            gestures.setHover(null)
            settings.mode = "move"
            gestures.setMode("move")
            model.select([])
          }
          sync("mechanical")
        },
      })
      routeGuides = routes.attach(native, gestures, model)
      displayView("Top")
      syncTools()
      sync("ready")
      followSelection()
      $("#native-viewport").inert = false
      $("#loading").hidden = true
      root.dataset.ready = ""
    } catch (error) {
      if (signal.aborted) return
      console.error(error)
      $("#loading").classList.add("failed")
      $(".spinner").hidden = true
      $("#loading").setAttribute("role", "alert")
      setText(
        $("#loading-label"),
        "The 3D viewer could not start. Check that WebGL is available.",
      )
      closeScene()
    }
  }
  function closeScene() {
    routeGuides?.dispose()
    boardEdits.dispose()
    gestures?.dispose()
    native?.destroy()
  }
  void mount()
  return () => {
    lifetime.abort()
    model.onChange = () => {}
    if (boardPick) boardPick()
    clearTimeout(toastTimer)
    designUI?.hideRotation()
    placementHistory?.dispose()
    closeScene()
    delete root.dataset.ready
    root.replaceChildren()
  }
}

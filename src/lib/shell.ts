export const placementShell = `
  <header class="header flex items-center">
    <div class="wordmark"><span class="brand-icon"><i data-icon="circuit-board"></i></span><span>tscircuit</span></div>
    <span class="project-divider" aria-hidden="true"></span>
    <span class="board-title"></span>
    <div class="header-actions flex items-center">
      <div class="history" role="group" aria-label="Edit history">
        <button id="undo" title="Undo (Ctrl / ⌘ Z)" aria-label="Undo" disabled><i data-icon="undo-2"></i></button>
        <button id="redo" title="Redo (Ctrl / ⌘ Shift Z)" aria-label="Redo" disabled><i data-icon="redo-2"></i></button>
      </div>
      <button type="button" id="show-placement-history" data-during-move data-history-ui aria-controls="placement-history" aria-expanded="false"><i data-icon="history"></i><span>History</span></button>
      <button class="primary" data-during-move id="generate" aria-haspopup="dialog" aria-controls="prompt-panel" aria-expanded="false"><i data-icon="prompt"></i><span>Review prompt</span><span id="pending" hidden></span></button>
    </div>
  </header>
  <div class="editor-bar flex items-center" aria-label="PCB placement tools">
    <div class="viewport-menu scene-tab" data-during-move>
      <button class="menu-trigger" title="Placement menu" aria-label="Placement menu" aria-expanded="false" aria-controls="scene-menu"><i data-icon="circuit-board"></i><span>Placement</span><i data-icon="chevron-down"></i></button>
      <div id="scene-menu" class="menu-popup" hidden>
        <button id="frame-selection"><i data-icon="focus-object"></i>Frame Selected<kbd>F</kbd></button>
        <button id="fit"><i data-icon="scan"></i>Frame All</button>
        <hr>
        <div class="menu-tool-settings">
          <button data-tool-setting="pivot" aria-pressed="false"><span>Handle position</span><span class="setting-value">Center</span></button>
          <hr>
        </div>
        <button id="part-search"><i data-icon="search"></i>Find component</button>
        <button id="select-all">Select all on this side</button><button id="select-none">Clear selection</button>
        <hr class="selection-rule" hidden>
        <button id="precision" aria-haspopup="dialog" hidden><i data-icon="move"></i>Transform…</button>
        <button id="rotate-selection" data-during-move aria-controls="rotation-entry" aria-haspopup="dialog" aria-expanded="false" hidden><i data-icon="angle"></i>Rotate by angle…</button>
        <button id="flip-selection" data-during-move hidden><i data-icon="flip-vertical-2"></i>Flip board side<kbd>L</kbd></button>
        <hr>
        <button id="design-board-size"><i data-icon="board-size"></i>Edit board…</button>
        <button id="design-reset"><i data-icon="reset-preview"></i>Reset preview</button>
      </div>
    </div>
    <div class="bar-actions">
      <label class="board-view"><select id="view" aria-label="Camera view"><option value="Top">Top view</option><option value="Bottom">Bottom view</option><option value="Perspective">Orbit view</option></select><i data-icon="chevron-down"></i></label>
      <button id="help" title="Controls and shortcuts (?)" aria-label="Controls and shortcuts"><i data-icon="keyboard"></i></button>
    </div>
  </div>
  <div class="history-workspace"><div id="stage" aria-label="Interactive PCB placement view">
    <div id="native-viewport" aria-label="tscircuit 3D viewer" inert></div>
    <div id="loading" class="loading" role="status"><span class="spinner"></span><span id="loading-label">Opening PCB…</span></div>
    <output id="rotation-readout" aria-label="Snap angle" aria-live="off" hidden></output>
    <div class="scene-overlays">
      <div class="design-toolset" role="group" aria-label="Scene tools">
        <button type="button" data-mode="pan" id="design-mode-pan" aria-label="Pan tool" aria-pressed="false" title="Pan tool (Q)"><i data-icon="hand"></i><kbd>Q</kbd></button>
        <button type="button" data-mode="move" id="design-mode-move" aria-label="Move tool" aria-pressed="true" title="Move tool (W)"><i data-icon="move"></i><kbd>W</kbd></button>
        <button type="button" data-mode="rotate" id="design-mode-rotate" aria-label="Rotate tool" aria-pressed="false" title="Rotate tool (E)"><i data-icon="rotate-cw"></i><kbd>E</kbd></button>
        <button type="button" data-mode="outline" id="design-mode-outline" aria-label="Edit board outline" aria-pressed="false" title="Resize or reshape the board outline"><i data-icon="outline-points"></i></button>
      </div>
      <button type="button" id="viewport-grid" data-during-move class="grid-toggle" title="Show grid" aria-label="Show grid" aria-pressed="false"><i data-icon="scene-grid"></i></button>
    </div>
  </div></div>
  <footer class="status flex items-center">
    <span id="marquee-status" hidden></span>
    <div class="selection-info flex items-center"><i data-icon="pointer"></i><span id="status-text">No selection</span></div>
    <div class="hint" id="hint">Drag to box select · Middle-drag to pan · Right-drag to orbit</div>
  </footer>
  <form id="rotation-entry" role="dialog" aria-label="Rotate selection" data-during-move hidden>
    <div class="angle-heading">
      <div class="angle-kind" role="group" aria-label="Rotation method">
        <button type="button" id="rotation-by" aria-pressed="true">Rotate by</button>
        <button type="button" id="rotation-to" aria-pressed="false">Set angle</button>
      </div>
      <button type="button" id="rotation-close" aria-label="Cancel angle entry" title="Cancel (Esc)"><i data-icon="x"></i></button>
    </div>
    <div class="angle-controls">
      <label class="angle-value"><input id="rotation-angle" aria-label="Rotation in degrees" type="number" step="any" required autocomplete="off"><span aria-hidden="true">°</span></label>
      <button type="submit" id="rotation-apply" class="primary">Apply</button>
    </div>
    <p id="rotation-reference" hidden></p>
  </form>
  <dialog id="prompt-panel" data-during-move aria-label="Placement prompt"><div class="dialog-heading flex items-center justify-between"><h2>Placement prompt</h2><button type="button" id="close-prompt" aria-label="Close prompt" class="icon-button"><i data-icon="x"></i></button></div>
    <textarea id="prompt-text" readonly aria-label="AI placement prompt"></textarea>
    <div class="prompt-actions"><button type="button" id="copy-prompt" class="quiet">Copy prompt</button><button type="button" id="use-prompt" class="primary" hidden>Use prompt</button></div>
  </dialog>
  <dialog id="modal" aria-labelledby="modal-title">
    <div class="dialog-heading flex items-center justify-between"><h2 id="modal-title"></h2><button id="close" aria-label="Close dialog" class="icon-button"><i data-icon="x"></i></button></div>
    <div id="modal-body"></div>
  </dialog>
  <div id="notice" role="status" hidden></div>
`

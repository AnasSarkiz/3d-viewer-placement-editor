import type { PlacementDraft } from "../types"
import { requireElement } from "./viewer-markup"

interface PromptReviewOptions {
  signal: AbortSignal
  onDraftChange?: (draft: PlacementDraft) => void
  onUsePrompt?: (draft: PlacementDraft) => void
  beforeOpen: () => boolean
  onOpen: () => void
  toast: (message: string) => void
}

export function mountPromptReview(
  root: HTMLElement,
  {
    signal,
    onDraftChange,
    onUsePrompt,
    beforeOpen,
    onOpen,
    toast,
  }: PromptReviewOptions,
) {
  const panel = requireElement<HTMLDialogElement>(root, "#prompt-panel")
  const button = requireElement<HTMLButtonElement>(root, "#generate")
  const text = requireElement<HTMLTextAreaElement>(panel, "#prompt-text")
  const copyButton = requireElement<HTMLButtonElement>(panel, "#copy-prompt")
  const useButton = requireElement<HTMLButtonElement>(panel, "#use-prompt")
  useButton.hidden = !onUsePrompt

  let draft: PlacementDraft = { changes: [], prompt: "" }
  let signature: string | undefined

  function refresh() {
    text.value = draft.prompt
    copyButton.disabled = !draft.prompt
    useButton.disabled = !draft.prompt
  }

  function close() {
    if (!panel.open) return false
    panel.close()
    button.disabled = !draft.prompt
    button.setAttribute("aria-expanded", "false")
    return true
  }

  button.onclick = () => {
    if (close() || !beforeOpen()) return
    refresh()
    panel.show()
    button.setAttribute("aria-expanded", "true")
    onOpen()
  }
  requireElement(panel, "#close-prompt").onclick = () => {
    close()
    button.focus({ preventScroll: true })
  }
  useButton.onclick = () => {
    if (draft.prompt) onUsePrompt?.(structuredClone(draft))
  }
  copyButton.onclick = async () => {
    if (!draft.prompt) return
    try {
      await navigator.clipboard.writeText(draft.prompt)
      if (!signal.aborted) toast("Placement prompt copied.")
    } catch {
      if (signal.aborted) return
      text.focus()
      text.select()
      toast("Press Ctrl / ⌘ C to copy the selected prompt.")
    }
  }

  return {
    close,
    handleEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        !panel.open ||
        !(event.target instanceof Node) ||
        !panel.contains(event.target)
      )
        return false
      close()
      button.focus({ preventScroll: true })
      event.preventDefault()
      return true
    },
    updateDraft(next: PlacementDraft) {
      const nextSignature = JSON.stringify(next)
      if (nextSignature !== signature) {
        signature = nextSignature
        draft = next
        onDraftChange?.(structuredClone(draft))
      }
      if (panel.open) refresh()
    },
    updateButton(changeCount: number) {
      button.disabled = !draft.prompt && !panel.open
      button.title = changeCount
        ? "Review proposed placement changes"
        : "Move, rotate, or flip a component to review its prompt"
    },
  }
}

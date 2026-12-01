import { escapeHtml } from "../viewer-markup"
export type MenuChoice = readonly [string, string] | null

// One menu serves step, group, filter and History buttons. Its options are
// assembled from the current selection each time it opens.
export function mountHistoryMenu(
  host: HTMLElement,
  run: (command: string) => void,
  id: string,
  signal: AbortSignal,
) {
  const menu = document.createElement("div")
  menu.id = id
  menu.className = "shapr-step-menu"
  menu.setAttribute("popover", "auto")
  menu.setAttribute("role", "menu")
  host.append(menu)
  let trigger: HTMLButtonElement | null = null
  function close(restore = false) {
    const button = trigger
    trigger = null
    button?.setAttribute("aria-expanded", "false")
    if (menu.matches(":popover-open")) menu.hidePopover()
    if (restore) button?.focus({ preventScroll: true })
  }
  function open(
    button: HTMLButtonElement,
    label: string,
    choices: MenuChoice[],
  ) {
    if (button === trigger && menu.matches(":popover-open")) {
      close(true)
      return
    }
    close()
    trigger = button
    menu.innerHTML = choices
      .map((item) =>
        item === null
          ? "<hr>"
          : '<button type="button" role="menuitem" data-command="' +
            item[0] +
            '">' +
            escapeHtml(item[1]) +
            "</button>",
      )
      .join("")
    menu.setAttribute("aria-label", label)
    menu.showPopover()
    const rect = button.getBoundingClientRect(),
      size = menu.getBoundingClientRect()
    menu.style.left =
      Math.max(
        4,
        Math.min(rect.right - size.width, innerWidth - size.width - 4),
      ) + "px"
    menu.style.top =
      Math.max(
        4,
        Math.min(
          rect.bottom + size.height + 4 < innerHeight
            ? rect.bottom + 2
            : rect.top - size.height - 2,
          innerHeight - size.height - 4,
        ),
      ) + "px"
    button.setAttribute("aria-expanded", "true")
    menu.querySelector("button")?.focus({ preventScroll: true })
  }
  menu.addEventListener("toggle", () => {
    if (!menu.matches(":popover-open") && trigger) close()
  })
  menu.addEventListener("click", (e) => {
    const option =
      e.target instanceof Element
        ? e.target.closest<HTMLButtonElement>("[data-command]")
        : null
    if (!option?.dataset.command) return
    e.stopPropagation()
    close(true)
    run(option.dataset.command)
  })
  menu.addEventListener("keydown", (e) => {
    const buttons = [...menu.querySelectorAll("button")],
      i = buttons.findIndex((button) => button === document.activeElement)
    if (e.key === "Escape") close(true)
    else if (e.key === "ArrowDown") buttons[(i + 1) % buttons.length].focus()
    else if (e.key === "ArrowUp")
      buttons[(i + buttons.length - 1) % buttons.length].focus()
    else if (e.key === "Home") buttons[0].focus()
    else if (e.key === "End") buttons.at(-1)?.focus()
    else if (e.key === "Tab") {
      close(true)
      return
    } else return
    e.preventDefault()
    e.stopPropagation()
  })
  host
    .querySelector(".history-content")!
    .addEventListener("scroll", () => close(), { passive: true })
  window.addEventListener("resize", () => close(), { signal })
  return { open, close }
}

// What a Copy button shows once the text is on the clipboard, never before: `data-copied` for a moment, from which
// style.css draws "Copied" in the button's own box, and the word said once for a screen reader. For a button React
// does not draw, such as Crepe's on a code block; a React button sets the attribute from its own state.

export const COPIED_MS = 1600;

const timers = new WeakMap<Element, number>();
let live: HTMLElement | undefined;

function say(words: string) {
  if (!live?.isConnected) {
    live = document.createElement("div");
    live.className = "visually-hidden";
    live.setAttribute("role", "status");
    document.body.append(live);
  }
  // Emptied first, so the same word is said again for a second copy.
  live.textContent = "";
  const region = live;
  requestAnimationFrame(() => { region.textContent = words; });
}

export function showCopied(button: Element) {
  window.clearTimeout(timers.get(button));
  // Taken off and read back, so a second click plays it again from the start.
  button.removeAttribute("data-copied");
  void (button as HTMLElement).offsetWidth;
  button.setAttribute("data-copied", "true");
  timers.set(button, window.setTimeout(() => button.removeAttribute("data-copied"), COPIED_MS));
  say("Copied");
}

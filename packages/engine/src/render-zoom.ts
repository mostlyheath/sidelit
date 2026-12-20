function button(label: string, text = label) {
  const el = document.createElement("button");
  el.type = "button";
  el.setAttribute("aria-label", label);
  el.textContent = text;
  return el;
}

// Keep fragment references (arrows, clips, gradients) local to the sanitized copy.
function zoomDrawing(svg: SVGSVGElement, prefix: string) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const el of [copy, ...copy.querySelectorAll("*")]) {
    for (const attr of el.attributes) {
      if (attr.value.includes(prefix)) attr.value = attr.value.replaceAll(prefix, "zoom-" + prefix);
    }
  }
  copy.setAttribute("preserveAspectRatio", "xMidYMid meet");
  copy.style.removeProperty("max-width");
  return copy;
}

export function zoomButton(svg: SVGSVGElement, prefix: string, signal?: AbortSignal) {
  const launch = button("Expand diagram", "Expand");
  launch.setAttribute("aria-haspopup", "dialog");
  launch.onclick = () => {
    expandMedia(launch, zoomDrawing(svg, prefix), "diagram", signal);
  };
  return launch;
}

export function expandMedia(launch: HTMLButtonElement, copy: HTMLElement | SVGSVGElement,
  kind: "figure" | "diagram", signal?: AbortSignal, caption?: string) {
  if (!launch.isConnected || signal?.aborted) return;
  const dialog = document.createElement("dialog");
  dialog.className = "scorro-zoom";
  dialog.setAttribute("aria-label", "Expanded " + kind);
  const controls = document.createElement("div");
  const out = button("Zoom out", "−"), reset = button("Fit " + kind, "Fit"), into = button("Zoom in", "+");
  const level = document.createElement("output");
  const close = button("Close " + kind, "Close");
  close.autofocus = true;
  controls.append(out, level, into, reset, close);
  const view = document.createElement("div");
  view.tabIndex = 0;
  view.setAttribute("role", "region");
  const subject = kind === "figure" ? "Figure" : "Diagram";
  view.setAttribute("aria-label", subject + ". Use arrow keys to scroll when enlarged.");
  view.append(copy);
  dialog.append(controls, view);
  if (caption) {
    const label = document.createElement("p");
    label.textContent = caption;
    dialog.append(label);
  }

  let zoom = 1;
  function resize(next: number) {
    const left = view.scrollLeft + view.clientWidth / 2, top = view.scrollTop + view.clientHeight / 2;
    const previous = zoom;
    zoom = Math.min(8, Math.max(1, next));
    level.value = Math.round(zoom * 100) + "%";
    copy.style.width = copy.style.height = level.value;
    out.disabled = zoom === 1;
    into.disabled = zoom === 8;
    // Keep the same point in the middle while zooming an already panned image.
    view.scrollLeft = left * zoom / previous - view.clientWidth / 2;
    view.scrollTop = top * zoom / previous - view.clientHeight / 2;
  }
  into.onclick = () => resize(zoom * 2);
  out.onclick = () => resize(zoom / 2);
  reset.onclick = () => resize(1);
  const dismiss = () => dialog.close();
  close.onclick = dismiss;
  dialog.onkeydown = event => {
    event.stopPropagation();
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") dismiss();
    else if (event.key === "+" || event.key === "=") resize(zoom * 2);
    else if (event.key === "-") resize(zoom / 2);
    else if (event.key === "0") resize(1);
    else return;
    event.preventDefault();
  };
  dialog.onclose = () => {
    signal?.removeEventListener("abort", dismiss);
    dialog.remove();
  };
  signal?.addEventListener("abort", dismiss, { once: true });
  dialog.dataset.kind = kind;
  const host = kind === "figure" && launch.closest(".scorro-reader");
  if (host) host.append(dialog);
  else launch.after(dialog);
  // Native dialogs restore the previously focused element, including on Escape.
  launch.focus({ preventScroll: true });
  dialog.showModal();
  resize(1);
}

// Inlined before the stylesheets so the first paint uses the saved palette.
(() => {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  function apply(value) {
    const mode = value === "dark" || value === "light" ? value : "system";
    const dark = mode === "system" ? system.matches : mode === "dark";
    root.dataset.theme = mode;
    root.classList.toggle("dark", dark);
    const picker = document.getElementById("theme");
    if (picker) picker.value = mode;
    const frame = document.getElementById("playground");
    if (frame) frame.dataset.theme = dark ? "deep" : "paper";
  }
  function restore() {
    let saved;
    try { saved = localStorage.getItem("scorroTheme"); } catch {}
    apply(saved);
  }
  restore();
  system.addEventListener("change", () => {
    if (root.dataset.theme === "system") apply("system");
  });
  window.addEventListener("storage", event => {
    if (event.key === "scorroTheme" || event.key === null) restore();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) restore();
  });
  document.addEventListener("DOMContentLoaded", () => {
    apply(root.dataset.theme);
    document.getElementById("theme")?.addEventListener("change", ({ target }) => {
      apply(target.value);
      try {
        if (target.value === "system") localStorage.removeItem("scorroTheme");
        else localStorage.setItem("scorroTheme", target.value);
      } catch {}
    });
  });
})();

const $ = selector => document.querySelector(selector);
const theme = $("#theme");
function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  theme.setAttribute("aria-pressed", String(dark));
}
try { setTheme((localStorage.scorroTheme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark"); } catch {}
theme.onclick = () => {
  setTheme(theme.getAttribute("aria-pressed") !== "true");
  try { localStorage.scorroTheme = document.documentElement.classList.contains("dark") ? "dark" : "light"; } catch {}
};
const menu = $("#menu");
menu.onclick = () => menu.setAttribute("aria-expanded", String($("#sidebar").classList.toggle("open")));
const dialog = $("dialog");
const input = $("input");
const results = $("#results");
let index;
function search() {
  if (!index) return;
  const terms = input.value.toLowerCase().trim().split(/\s+/);
  const matches = index.map(item => {
    const label = (item.title + " " + item.heading).toLowerCase();
    const body = item.text.toLowerCase();
    const score = terms.map(term => label.includes(term) ? 2 : body.includes(term) ? 1 : 0);
    return { item, rank: score.includes(0) ? 0 : score.reduce((a,b) => a+b) };
  }).filter(({ item, rank }) => terms[0] ? rank : !item.heading).sort((a,b) => b.rank - a.rank);
  results.replaceChildren();
  for (const { item } of matches.slice(0, 24)) {
    const link = document.createElement("a");
    link.href = item.url;
    link.textContent = [item.title, item.heading].filter(Boolean).join("  /  ");
    link.onclick = () => dialog.close();
    results.append(link);
  }
  if (!matches.length) results.textContent = "No results. Try a shorter query.";
  results.scrollTop = 0;
}
input.oninput = search;
$("#search").onclick = async () => {
  $("#sidebar").classList.remove("open");
  menu.setAttribute("aria-expanded", "false");
  dialog.showModal();
  input.select();
  try {
    index ??= await (await fetch("/search.json")).json();
    search();
  } catch { results.textContent = "Search unavailable. Use the navigation menu."; }
};
document.addEventListener("keydown", e => {
  if (dialog.open) {
    if (e.key === "Enter" && e.target === input) {
      e.preventDefault();
      results.firstElementChild?.click();
    } else if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      const links = [input, ...results.children];
      links[links.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
    }
  } else if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key === "k")) {
    e.preventDefault();
    $("#search").click();
  } else if (e.key === "Escape" && $("#sidebar").classList.contains("open")) {
    menu.click();
    menu.focus();
  }
});
for (const button of document.querySelectorAll(".code button")) {
  button.onclick = async () => {
    const code = button.closest(".code").querySelector("code");
    const label = button.querySelector("span");
    try {
      await navigator.clipboard.writeText(code.textContent);
      label.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      label.textContent = "Selected";
    }
    setTimeout(() => label.textContent = "Copy", 2000);
  };
}
const links = [...document.querySelectorAll('aside a[href^="#"]')];
function track() {
  const active = links.findLast(link => $(link.hash).getBoundingClientRect().top <= 130) || links[0];
  for (const link of links) link.classList.toggle("active", link === active);
}
window.addEventListener("scroll", track, { passive: true });
track();

const $ = selector => document.querySelector(selector);
const playground = $("#playground");
const menu = $("#menu");
const sidebar = $("#sidebar");
function revealActivePage() {
  const current = sidebar.querySelector('[aria-current="page"]');
  if (current.offsetTop + current.offsetHeight > sidebar.clientHeight) {
    sidebar.scrollTop = current.offsetTop - sidebar.clientHeight / 2;
  }
}
revealActivePage();
menu.onclick = () => {
  const open = sidebar.classList.toggle("open");
  menu.setAttribute("aria-expanded", String(open));
  if (open) revealActivePage();
};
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

// Keep links to the original combined examples page working.
if (location.pathname === "/examples/") {
  const followLegacyLink = () => {
    if (location.hash === "#bench") location.replace("/benchmarks/");
    if (location.hash === "#install") location.replace("#run-an-example");
  };
  followLegacyLink();
  window.addEventListener("hashchange", followLegacyLink);
}
if (playground) {
  const experts = new URLSearchParams(location.search).get("sample") === "experts";
  playground.src = "/playground/reader/" + (experts ? "?sample=experts" : "");
  if (document.fullscreenEnabled) {
    const expand = $("#expand");
    expand.hidden = false;
    expand.onclick = () => document.fullscreenElement
      ? document.exitFullscreen() : playground.parentElement.requestFullscreen();
    document.addEventListener("fullscreenchange", () => {
      expand.textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
    });
  }
}

const revisions = $(".revisions");
if (revisions) {
  const outcomes = {
    original: ["Passage anchor", "“the river” is on line 5 in the original Markdown."],
    text: ["Anchor moved", "“the river” moved from line 5 to line 7. The highlight follows it."],
    heading: ["Review match", "The words match, but the heading changed. Check the passage."],
  };
  const buttons = revisions.querySelectorAll("button");
  for (const button of buttons) {
    button.onclick = () => {
      const edit = button.value;
      revisions.dataset.edit = edit;
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      const line = edit === "original" ? 5 : 7;
      for (const number of revisions.querySelectorAll("[data-line]")) number.textContent = line;
      revisions.querySelector("[data-last]").textContent = line + 2;
      revisions.querySelector("[data-block]").textContent = edit === "original" ? 2 : 3;
      const [title, message] = outcomes[edit];
      revisions.querySelector("figcaption b").textContent = title;
      revisions.querySelector("figcaption span").textContent = message;
    };
  }
}

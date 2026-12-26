export function choose(id: string, attr: string, update: (key: string) => void) {
  const buttons = document.getElementById(id)!.querySelectorAll("button");
  for (const button of buttons) {
    const select = () => {
      buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
      update(button.dataset[attr]!);
    };
    button.onclick = select;
    if (button.getAttribute("aria-pressed") === "true") select();
  }
}

// WCAG contrast and the bands of Stillwater for apps (APPS.md, Contrast bands). `palette.test.ts` holds the
// theme tables to them, and the browser suite's view checks hold drawn text to them.

/** Relative luminance of a `#rrggbb` color. */
export const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
  const value = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
}, 0);

export function contrast(foreground: string, background: string) {
  const [low, high] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

/** A translucent wash (`#rrggbbaa`) laid over an opaque ground (`#rrggbb`). */
export const over = (wash: string, ground: string) => {
  const alpha = parseInt(wash.slice(7, 9), 16) / 255;
  const mixed = [0, 1, 2].map(i => Math.round(parseInt(wash.slice(1 + i * 2, 3 + i * 2), 16) * alpha + parseInt(ground.slice(1 + i * 2, 3 + i * 2), 16) * (1 - alpha)));
  return `#${mixed.map(value => value.toString(16).padStart(2, '0')).join('')}`;
};

export const BANDS = {
  /** Any text that carries information, on the background or navigation ground; also hint there. */
  text: 4.5,
  /** Hint text on a panel or raised ground. */
  hintRaised: 3.5,
  /** Each tone over the next dimmer one, as a ratio of contrast ratios. */
  step: 1.3,
};

export function eligible(text) {
  if (text.length < 16384 || text.length > 4194304) return false;
  if (import.meta.env.VITE_WASM_BROAD === "1") return text.includes("`") && !/[\r\0\t]/.test(text);
  // Bound routing work even on multi-megabyte prose. Any later CR, NUL
  // or tab is still handled by the per-region Rust guard.
  const n = Math.min(8192, Math.floor(text.length / 3));
  let required = Math.ceil(3 * n / 1024);
  for (const start of [0, Math.floor((text.length - n) / 2), text.length - n]) {
    const sample = text.slice(start, start + n);
    if (/[\r\0\t]/.test(sample)) return false;
    const markers = /[`|]/g;
    while (markers.test(sample)) required--;
  }
  return required <= 0;
}

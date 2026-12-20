// Called inside the benchmark parser after PDF.js optimizes a chunk. Preserve
// each operator and its Float32 precision. Do not touch cached input tuples.
export function packPaths(fn, args, constructPath) {
  const indices = [];
  let length = 0;
  for (let i = 0; i < fn.length; i++) {
    if (fn[i] !== constructPath) continue;
    const [, [path], bounds] = args[i];
    if (!(path instanceof Float32Array) || path.length > 64 ||
        !(bounds instanceof Float32Array) || bounds.length !== 4) continue;
    indices.push(i);
    length += path.length + 4;
    if (length > 65536) return null;
  }
  if (indices.length < 16) return null;
  const floats = new Float32Array(length);
  let offset = 0;
  function copy(values) {
    const start = offset;
    floats.set(values, start);
    offset += values.length;
    return floats.subarray(start, offset);
  }
  for (const i of indices) {
    const [op, [path], bounds] = args[i];
    args[i] = [op, [copy(path)], copy(bounds)];
  }
  return floats.buffer;
}

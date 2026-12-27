import { useRegionParser } from "../../packages/engine/src/worker";
import { createParser } from "../../packages/engine/wasm/model.mjs";
import url from "../../packages/engine/wasm/target/wasm32-unknown-unknown/release/scorro_parser.wasm?inline&url";

// This classic blob worker has no network access. Compile the trusted inline
// bytes only for structured regions, including eligible previews. Terminating
// the worker cancels parsing and releases the instance with its revision.
let parse: ReturnType<typeof createParser> | undefined;
let disabled = false;
useRegionParser(body => {
  // parse_region maps CRLF positions back to the original UTF-16 input.
  // A bare CR still needs the JavaScript line-ending rules.
  if (disabled || body.length < 256 || body.length > 65536 ||
      !/[`|*>]/.test(body) || /\r(?!\n)|[\0$<]|\]\[|\[\^|\]:/.test(body)) return;
  try {
    if (!parse) {
      const binary = atob(url.slice(url.indexOf(",") + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
      parse = createParser(instance, instance.exports.parse_region);
    }
    return parse(body);
  } catch {
    // Unsupported engines, stricter host policies and traps all retry the
    // same source through the standard parser, without a second Wasm attempt.
    disabled = true;
    parse = undefined;
  }
});

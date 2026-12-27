import type { Root } from "mdast";

export function createParser(instance: WebAssembly.Instance, parse: WebAssembly.ExportValue): (text: string) => Root | undefined;

import Parser from "./parser.ts?worker&inline";

export function create() {
  return new Parser();
}

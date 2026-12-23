import { readFileSync } from "node:fs";

// JSC inspector snapshots v3 have four integers per node and edge. Walk
// outward from the synthetic root. Never publish arbitrary property names.
export function summarize({ version, nodes, edges, nodeClassNames, edgeTypes, edgeNames }) {
  if (version !== 3 || nodes.length % 4 || edges.length % 4 || nodes[0] !== 0) throw Error("Unknown heap format");
  const classes = [], next = new Uint32Array(edges.length / 4), heads = [];
  let bytes = 0;
  for (let i = 0; i < nodes.length; i += 4) {
    classes[nodes[i]] = nodeClassNames[nodes[i + 2]];
    bytes += nodes[i + 1];
  }
  const model = new Map(), targets = new Map();
  for (let i = 0; i < edges.length; i += 4) {
    const from = edges[i], index = i / 4 + 1;
    next[index - 1] = heads[from] ?? 0;
    heads[from] = index;
    if (edgeTypes[edges[i + 2]] !== "Property") continue;
    const name = edgeNames[edges[i + 3]];
    if (name?.startsWith("scorroProbe")) targets.set(name.slice(11), from);
    const field = ["root", "headings", "input"].indexOf(name);
    if (field >= 0) model.set(from, (model.get(from) ?? 0) | 1 << field);
  }
  let models = 0;
  for (const [id, mask] of model) if (mask === 7) {
    models++;
    targets.set(models === 1 ? "Model" : "Model" + models, id);
  }
  // Locate the array indexing the first and last real block by identity.
  if (targets.has("First")) {
    const sources = new Set();
    for (let i = 0; i < edges.length; i += 4) {
      if (classes[edges[i]] !== "Array" || edgeTypes[edges[i + 2]] !== "Index") continue;
      if (edges[i + 1] !== targets.get("First") && edges[i + 1] !== targets.get("Last")) continue;
      if (sources.has(edges[i])) targets.set("Ordered", edges[i]);
      sources.add(edges[i]);
    }
  }
  const parents = new Int32Array(classes.length).fill(-1);
  const queue = [0];
  for (let n = 0; n < queue.length; n++) {
    for (let j = heads[queue[n]]; j; j = next[j - 1]) {
      const i = (j - 1) * 4, to = edges[i + 1];
      if (!to || parents[to] !== -1) continue;
      parents[to] = i;
      queue.push(to);
    }
  }
  const paths = {}, unrooted = [];
  for (const [name, target] of targets) {
    const path = [];
    for (let id = target; id;) {
      const i = parents[id];
      // Some native wrappers have no path from JSC's synthetic root.
      if (i < 0) { unrooted.push(name); break; }
      const kind = edgeTypes[edges[i + 2]], key = edgeNames[edges[i + 3]];
      path.unshift([kind, ["memoizedState", "doc", "current", "children", "stateNode", "alternate",
        "child", "return", "sibling", "next", "root", "earlyControl"].includes(key) ? key : "", classes[id]]);
      id = edges[i];
    }
    if (!unrooted.includes(name)) paths[name] = path;
  }
  return { nodes: nodes.length / 4, bytes, paths, unrooted };
}

export function rss(pid) {
  // Linux WebProcess RSS, separate from the physical footprint on macOS.
  const children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(" ").filter(Boolean);
  const status = readFileSync(`/proc/${pid}/status`, "utf8");
  return (/^Name:\s+WPEWebProcess/m.test(status) ? Number(status.match(/VmRSS:\s+(\d+)/)[1]) : 0)
    + children.reduce((sum, child) => sum + rss(child), 0);
}

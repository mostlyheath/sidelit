// Run the built opener with an in-memory bb file API. All rendering, file
// validation, frame isolation and refresh messaging use the plugin itself.
import { build } from "vite";

const [{ output }] = await build({
  configFile: false, logLevel: "silent",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "host-test",
    resolveId: id => id.endsWith("/host-test") ? id : null,
    load: id => id.endsWith("/host-test") ? `
      import * as react from "react";
      import * as jsxRuntime from "react/jsx-runtime";
      import { createRoot } from "react-dom/client";
      const root = createRoot(document.body.appendChild(document.createElement("div")));
      window.__bbPluginRuntime = { react, jsxRuntime, pluginSdkApp: {
        definePluginApp: setup => setup, useSdk: () => window.sdk,
      }};
      window.mount = (component, props) => root.render(react.createElement(component, props));
    ` : null }],
  build: { lib: { entry: "host-test", name: "host", formats: ["iife"] }, write: false },
});

export async function openPlugin(page, code, title, text) {
  await page.setContent("<style>body,body>div {height:100vh;margin:0}</style>");
  await page.addScriptTag({ content: output[0].code });
  await page.evaluate(async ({ code, title, text }) => {
    const plugin = await import(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    plugin.default({ slots: { fileOpener: opener => {
      if (!opener.extensions.includes("pdf")) throw Error("Missing PDF registration");
      window.openerComponent = opener.component;
    } } });
    window.sdk = {
      environments: { get: async () => ({ path: "/workspace", hostId: "host" }) },
      files: { read: async ({ rootPath, path, hostId }) => {
        if (rootPath !== "/workspace" || path !== rootPath + "/" + title || hostId !== "host") throw Error();
        return { contentEncoding: "utf8", sizeBytes: new TextEncoder().encode(text).length, content: text };
      } },
    };
    window.props = { source: { kind: "workspace", environmentId: "test" }, path: title, Original: () => "Original preview" };
    window.started = performance.now();
    window.mount(window.openerComponent, window.props);
  }, { code, title, text });
}

# Run Scorro outside Sidelit

[Download all four examples](https://mostlyheath.github.io/sidelit/scorro/downloads/scorro-examples-0.1.0.zip) and extract them outside the Sidelit workspace. Each directory is a standalone project. Use Node 24 or newer and pnpm 10. In the directory you want to try, run:

```sh
pnpm install
pnpm start
```

| Project | What to try |
| --- | --- |
| [Vanilla JS](vanilla/main.js) | Read Markdown with math and no framework. |
| [React](react/main.jsx) | Mount a reader, open a revision and dispose on unmount. |
| [Server-side JavaScript](node/main.mjs) | Parse two revisions without a browser and locate a passage that moved. |
| [PDF](pdf/main.js) | Choose a file, select text on the first page and replace the file. |

The browser examples also support `pnpm build`. Serve the entire `dist` folder so workers, styles and fonts are available. The manifests install versioned archives over HTTPS. Reading after installation requires no API key or backend.

Open your first Markdown document in a browser using Vite. You’ll see a heading, a paragraph with a bold word and a typeset equation.

## Run an example

Use Node 24 or later and pnpm 10. [Download the example projects](/downloads/scorro-examples-0.1.0.zip), extract them, then run these commands in the extracted directory.

```sh
cd vanilla
pnpm install
pnpm start
```

Open the local URL printed by Vite. Each of the four directories is an independent project. Try [React](/react/), [Node](/node/) or [PDF](/pdf/) the same way.

## Install in your project

If you already have a Vite project, install the Markdown package directly.

```sh
pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro-0.1.0.tgz
```

Give Scorro an empty element with a height. Put the module after that element in `index.html`.

```html
<!doctype html>
<meta name="viewport" content="width=device-width">
<main style="height:100dvh"></main>
<script type="module" src="/main.js"></script>
```

## Open a document

Save this as `main.js` and run `pnpm exec vite`.

```js
@vanilla/main.js
```

The stylesheet supplies the page layout and fonts. The reader owns the contents of `main` until you call `reader.dispose()`.

## Try a local link

Append this to `main.js`. The second open replaces the first revision. Click **Jump to results** to follow the link through the example’s `onLink` handler.

```js
await reader.open({
  id: "field-notes",
  revision: "2",
  text: "# Notes\n\n[Jump to results](#results)\n\n" +
    "Observation.\n\n".repeat(80) + "## Results\n\nFour lights.",
});
```

## Ship the build

Run `pnpm exec vite build` and serve the complete `dist` directory over HTTP or HTTPS. Keep the worker, fonts, CSS and lazy chunks together. Test a production build with `pnpm exec vite preview`. See [troubleshooting](/troubleshooting/) if the page stays blank.

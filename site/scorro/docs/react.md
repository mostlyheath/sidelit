Keep the reader in a ref and separate its lifetime from the document’s lifetime. React owns the host and Scorro owns its children.

## Mount the component

Install the [Markdown package](/downloads/#markdown) in a React project with Vite. Start with an empty `<main></main>` and put this in `main.jsx`.

```jsx
@react/main.jsx
```

## Update a revision

Pass a stable ID and update both `text` and `revision` together. The second effect opens the new content on the existing reader. For a font or theme change, use a separate effect calling `setAppearance`.

The first effect returns a disposer. This also lets React Strict Mode mount the reader again during development. A canceled open is expected during a quick switch. In production show a recovery action for other failures and keep the source available.

## Run the project

The [example ZIP](/downloads/scorro-examples-0.1.0.zip) includes the HTML, dependencies and build settings. Run `pnpm install` and `pnpm start` in `react/`. In a server-rendered app, mount the reader on the client and use the [core parser](/node/) for server work.

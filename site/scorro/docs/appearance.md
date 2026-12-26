Set typography and paper color when you create the reader or update them while the same document stays mounted.

## Choose a reading style

```js
reader.setAppearance({
  theme: "dusk",
  font: "serif",
  fontSize: 19,
  width: 38,
  lineHeight: 1.6,
});
```

| Option | Values |
| --- | --- |
| `theme` | `paper`, `white`, `dusk` or `deep` |
| `font` | `serif` or `sans` |
| `fontSize` | Positive CSS pixels |
| `width` | Positive line width in ems |
| `lineHeight` | Positive unitless multiplier |

The numeric options require finite values. Width follows the font size. A width of 38 at 19 pixels corresponds to 722 CSS pixels before the host constrains it.

## Restore defaults

```js
reader.setAppearance({ fontSize: null, width: null, lineHeight: null });
```

An omitted option keeps its current value. The reader attempts to restore the current passage after reflow. Store the preferences in your app if they should persist.

## Size the host

The reader provides its own scrolling area. Give it a definite height and let the parent shrink in a flex or grid layout.

```css
.reading-pane {
  height: 100dvh;
  min-height: 0;
  min-width: 0;
}
```

Import `@sidelit/scorro/page.css` once and serve the fonts produced by your build. A custom renderer needs the [page classes](/render/#render-blocks) too.

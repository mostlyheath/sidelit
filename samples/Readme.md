<div align="center">

# Tidewater

A small tool that keeps notes in step with the code they describe.

</div>

<p align="center">
  <img src="assets/sidelit.png" alt="Tidewater logo" width="96" height="96">
</p>

<p align="center">
  <a href="https://example.com/docs">Documentation</a> ·
  <a href="CHANGELOG.md">Changes</a> ·
  <a href="#install">Install</a>
</p>

> [!NOTE]
> Tidewater reads your notes; it never changes them without asking.

## Install

Press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> and choose **Install Tidewater**. On Linux, use <kbd>Ctrl</kbd> in place of <kbd>Cmd</kbd>.

Water is H<sub>2</sub>O, and the area of a circle is πr<sup>2</sup>. The <mark>highlighted</mark> option is the default, <ins>added</ins> in 2.0, and the <del>old flag</del> is gone. Read the <u>whole</u> page; <small>the fine print is short</small>.

You can also write <b>bold</b>, <i>italic</i>, <em>emphasis</em>, <strong>strong</strong>, <s>struck</s>, and <code>inline code</code> in HTML, and mix them: <b>bold with *emphasis* inside</b>.

First line<br>
Second line, after a break.

## Options

| Option    | Default | Notes                                                        |
| --------- | ------- | ------------------------------------------------------------ |
| `--watch` | off     | Watch for changes.<br>Stops on <kbd>Ctrl</kbd>+<kbd>C</kbd>. |
| `--quiet` | off     | Print only errors.                                           |

<table>
  <thead>
    <tr><th align="left">Platform</th><th>Status</th><th align="right">Since</th></tr>
  </thead>
  <tbody>
    <tr><td>macOS</td><td>Supported</td><td align="right">1.0</td></tr>
    <tr><td>Linux</td><td>Supported</td><td align="right">1.2</td></tr>
    <tr><td colspan="2">Windows, not yet</td><td align="right">–</td></tr>
  </tbody>
</table>

<dl>
  <dt>Note</dt>
  <dd>A Markdown file the tool keeps in step.</dd>
  <dt>Anchor</dt>
  <dd>A line in the code a note points at.</dd>
</dl>

## How it works

![A note points at code; when the code changes, the note is marked](assets/flow.svg)

## Details

<details>
<summary>Why another notes tool?</summary>

Because notes drift. Tidewater marks a note when the code it points at changes, so you know what to read again.[^drift]

* It never edits a note on its own.
* It works offline.

</details>

<details open>
<summary>Open from the start</summary>

This one is open when the page is first read.

</details>

<details>

<summary>A summary in a block of its own</summary>

Some agents leave a blank line before the summary.

<details>
<summary>And a disclosure inside it</summary>

Nested, and closed until opened.

</details>

</details>

<details><summary>All in one block</summary>A short answer, with <kbd>Enter</kbd> to confirm.</details>

* A list item with a disclosure inside:

  <details>
  <summary>Show the steps</summary>

  1. Clone the repository.
  2. Run the setup.

  </details>

> [!TIP]
> Press <kbd>?</kbd> anywhere for the list of keys.[^keys]

## Licence

<p align="center"><sub>Made with care. MIT licence.</sub></p>

[^drift]: Measured on our own notes over six months.

[^keys]: The list is also in the Help menu.

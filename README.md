# Sidelit

Sidelit is a desktop app for reading and editing the documents a terminal agent writes. It opens Markdown, HTML, and MDX files as rendered pages. You select a passage and send an Explain, Review, or Change request to your Pi session, then read Pi's answer beside the passage or look at what changed. The answer is one reply to one request, read only; Sidelit is not a chat. It is a Tauri app, with no Electron or Node runtime, and it works on local files. It also opens and edits documents without Pi or Rex, and previews work offline.

![Sidelit in dark mode showing a Markdown document with a Mermaid save-flow diagram and review checklist.](docs/images/sidelit.png)

## Get it

[Download Sidelit for macOS](https://github.com/mostlyheath/sidelit/releases/latest) (Apple Silicon Macs only, macOS 15 or later). Open the DMG and drag Sidelit into Applications.

**New here? [Getting started](docs/getting-started.md)** takes you from the download to an agent handing you a report, in four short parts.

The app alone is enough to read and edit documents. Each further step is optional:

| To | Do this |
| --- | --- |
| Open documents from a terminal | **Sidelit → Install Command Line Tool…** |
| Send requests to Pi, and teach agents the command | **Tools → Set Up Agents…** (or `sidelit setup --pi --skill`) |
| Read documents on another machine | Run the one-line host install there, then **File → Open on Another Machine…** |

**[Install Sidelit, and how it works](docs/install-and-how-it-works.md)** has every step with a way to check it, then what each piece does, what it keeps, and what it never does.

## Read more

- [Getting started](docs/getting-started.md)
- [Install, and how it works](docs/install-and-how-it-works.md)
- [User guide](docs/user-guide.md) · [Install details](docs/install.md)
- [Menus and keys](docs/shortcuts.md) · [Limits](docs/limits.md) · [Safety](docs/safety.md)
- [Compatibility](COMPATIBILITY.md): what keeps working across versions
- [Development](docs/development.md) · [Verification](VERIFICATION.md) · [Release process](RELEASING.md) · [Roadmap](ROADMAP.md)
- [Agent skill](skills/sidelit/SKILL.md) · [Pi extension](extensions/pi-sidelit/README.md)

[MIT licensed](LICENSE).

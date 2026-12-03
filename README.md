# Sidelit

Sidelit is a desktop app for reading and editing the documents a terminal agent writes. It opens Markdown, HTML, and MDX files as rendered pages. You select a passage and send an Explain, Review, or Change request to your Pi session, then look at what changed. It is a Tauri app, with no Electron or Node runtime, and it works on local files. It also opens and edits documents without Pi or Rex, and previews work offline.

![Sidelit in dark mode showing a Markdown document with a Mermaid save-flow diagram and review checklist.](docs/images/sidelit.png)

## Get it

[Download Sidelit for macOS](https://github.com/heath0xFF/sidelit/releases/latest) (macOS 13 or later, one installer for Apple Silicon and Intel). Open the DMG and drag Sidelit into Applications. To connect Pi, run `sidelit setup --pi --skill`. [Install](docs/install.md) has the first-launch note and the terminal command.

## Read more

- [User guide](docs/user-guide.md)
- [Menus and keys](docs/shortcuts.md) · [Limits](docs/limits.md) · [Safety](docs/safety.md)
- [Development](docs/development.md) · [Verification](VERIFICATION.md) · [Release process](RELEASING.md) · [Roadmap](ROADMAP.md)
- [Agent skill](skills/sidelit/SKILL.md) · [Pi extension](extensions/pi-sidelit/README.md)

[MIT licensed](LICENSE).

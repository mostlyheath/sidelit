import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, THEMES } from '../src/appearance';
import { themeRoles } from '../src/themes';
import { papers } from '../src/scorro/preferences';

const rust = readFileSync('src-tauri/src/frame.rs', 'utf8');
const constant = (name: string) => rust.match(new RegExp(`const ${name}: &str = "(#[0-9a-f]{6})";`))?.[1];

describe('the window frame color', () => {
  it('starts, on a first launch, as the frame of the default theme', () => {
    expect(constant('DEFAULT')).toBe(themeRoles(DEFAULT_THEME).chrome);
  });

  it('is sent to the command by the name and argument the command takes', () => {
    expect(readFileSync('src/api.ts', 'utf8')).toContain('setFrameColor: (color: string) => invoke<void>("set_frame_color", { color }),');
    expect(rust).toMatch(/#\[tauri::command\]\npub async fn set_frame_color\(\s*app: AppHandle,\s*window: WebviewWindow,\s*color: String,?\s*\)/);
    expect(readFileSync('src-tauri/src/main.rs', 'utf8')).toContain('frame::set_frame_color,');
  });

  it('is a color the native command accepts, in every theme', () => {
    for (const theme of THEMES) expect(themeRoles(theme).chrome, theme).toMatch(/^#[0-9a-f]{6}$/);
    for (const [name, background] of Object.values(papers)) expect(background, name).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('shows through a transparent title bar with no title text', () => {
    // The title's color follows the system's light or dark, not the theme, so it is not drawn.
    const window = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.windows[0];
    expect(window.titleBarStyle).toBe('Transparent');
    expect(window.hiddenTitle).toBe(true);
    expect(window.title).toBe('Sidelit');
  });

  it('is the color of the toolbar under it', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css.match(/\n\.toolbar \{[^}]*\}/)?.[0]).toMatch(/background: var\(--chrome\)/);
    expect(css.match(/\n\.app \{[^}]*\}/)?.[0]).toMatch(/background: var\(--chrome\)/);
  });
});

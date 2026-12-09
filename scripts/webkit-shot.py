#!/usr/bin/env python3
"""Draw the window's frontend in WebKit on a headless Linux machine and save a picture.

The app runs in WKWebView on a Mac. Playwright's specs run in Chromium, which draws some things differently
(a selection across blocks, for one). This loads a page in WebKitGTK, the same engine built for Linux, under GTK's
Broadway display, which needs no screen. It is for looking, not a test: nothing here runs in CI, and WebKitGTK is not
WKWebView (fonts, form controls, and the title bar differ), so a Mac is still the check for a release.

Needs: python3-gi, gir1.2-webkit2-4.1, and broadwayd (in libgtk-3-bin on Debian and Ubuntu).

  pnpm preview:bundle && pnpm exec vite --host 127.0.0.1 --port 5220 --strictPort &
  node scripts/webkit-init.mjs /tmp/init.js some.md
  python3 scripts/webkit-shot.py http://127.0.0.1:5220/ out.png --init /tmp/init.js --after select.js

--init is a script run before the page's own, such as the mocked backend `webkit-init.mjs` writes. --after is run
once the page has settled, to put it in the state to draw. The page's console goes to standard output, and the
page's title is printed when the picture is taken, so --after can report through `document.title`.
"""
import argparse
import atexit
import os
import shutil
import subprocess
import sys
import tempfile
import time


def main():
    parser = argparse.ArgumentParser(description="Draw a page in WebKitGTK without a screen.")
    parser.add_argument("url")
    parser.add_argument("out")
    parser.add_argument("--init")
    parser.add_argument("--after")
    parser.add_argument("--width", type=int, default=1400)
    parser.add_argument("--height", type=int, default=800)
    parser.add_argument("--settle", type=float, default=9.0, help="seconds after load before --after runs")
    parser.add_argument("--display", default=":7", help="the Broadway display to use, started if it is not running")
    args = parser.parse_args()

    os.environ["GDK_BACKEND"] = "broadway"
    os.environ["BROADWAY_DISPLAY"] = args.display
    broadway = None
    if subprocess.run(["pgrep", "-f", f"broadwayd {args.display}"], capture_output=True).returncode != 0:
        broadway = subprocess.Popen(["broadwayd", args.display], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)

    import gi

    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import GLib, Gtk, WebKit2

    # Broadway reports no resolution, and WebKit then lays the page out at a nonsense scale.
    Gtk.Settings.get_default().set_property("gtk-xft-dpi", 96 * 1024)
    content = WebKit2.UserContentManager()
    if args.init:
        with open(args.init, encoding="utf-8") as file:
            content.add_script(WebKit2.UserScript.new(
                file.read(), WebKit2.UserContentInjectedFrames.TOP_FRAME,
                WebKit2.UserScriptInjectionTime.START, None, None))
    window = Gtk.OffscreenWindow()
    window.set_default_size(args.width, args.height)
    # A store of its own, thrown away after: one run's localStorage must not choose the next run's theme. Not an
    # ephemeral view, which would also keep the page's console lines from standard output.
    store = tempfile.mkdtemp(prefix="webkit-shot-")
    atexit.register(shutil.rmtree, store, ignore_errors=True)
    data = WebKit2.WebsiteDataManager(base_data_directory=store, base_cache_directory=store)
    view = WebKit2.WebView(web_context=WebKit2.WebContext.new_with_website_data_manager(data), user_content_manager=content)
    settings = view.get_settings()
    settings.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.NEVER)
    settings.set_enable_write_console_messages_to_stdout(True)
    view.set_size_request(args.width, args.height)
    window.add(view)
    window.show_all()
    saved = []

    def snap():
        print("title:", view.get_title())
        window.get_pixbuf().savev(args.out, "png", [], [])
        saved.append(True)
        Gtk.main_quit()
        return False

    def act():
        if args.after:
            with open(args.after, encoding="utf-8") as file:
                view.evaluate_javascript(file.read(), -1, None, None, None, None, None)
        GLib.timeout_add(1500, snap)
        return False

    def loaded(_view, event):
        if event == WebKit2.LoadEvent.FINISHED:
            GLib.timeout_add(int(args.settle * 1000), act)

    view.connect("load-changed", loaded)
    view.load_uri(args.url)
    GLib.timeout_add_seconds(int(args.settle) + 60, Gtk.main_quit)
    Gtk.main()
    if broadway:
        broadway.terminate()
    return 0 if saved else 1


if __name__ == "__main__":
    sys.exit(main())

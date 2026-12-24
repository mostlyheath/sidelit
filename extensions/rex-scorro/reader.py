"""A read-only, keyboard-operated Scorro pane for Rex."""
from bisect import bisect_right
import curses
from pathlib import Path
import sys
import unicodedata

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "generated")]
from engine import Engine
from markdown import read_markdown


def safe(text):
    # Never let document controls become terminal instructions or bidi overrides.
    return "".join(c if c.isprintable() else " " for c in text)


def wrap(line, width):
    if not line:
        yield ""
    start = 0
    while start < len(line):
        end, room, boundary = start, width, start
        for ch in line[start:start + width]:
            room -= 2 if unicodedata.east_asian_width(ch) in "WF" else 1
            if room < 0:
                break
            end += 1
            if ch == " ":
                boundary = end
        if end < len(line) and boundary > start:
            end = boundary
        yield line[start:end]
        start = end


def lines(blocks, width):
    rows = []
    for i, (_, text) in enumerate(blocks):
        if not text:
            continue
        offset = 0
        for line in text.split("\n"):
            for part in wrap(safe(line), width):
                rows.append((i, offset, part))
                offset += len(part)
            offset += 1
        rows.append((i, offset, ""))
    return rows


def prompt(screen, row, width):
    query = ""
    while True:
        screen.move(row, 0)
        screen.clrtoeol()
        screen.addstr(row, 0, "/" + query[-max(1, width // 2 - 2):])
        key = screen.get_wch()
        if key in ("\n", "\r", curses.KEY_ENTER):
            return query.strip()
        if key in ("\x1b", curses.KEY_RESIZE):
            return None
        if key in ("\x7f", "\b", curses.KEY_BACKSPACE):
            query = query[:-1]
        elif isinstance(key, str) and key.isprintable() and len(query) < 256:
            query += key


def read(screen, engine, blocks, name):
    curses.curs_set(0)
    top = width = current = 0
    hits, rows = [], []
    status = ""
    jump = False
    while True:
        height, cols = screen.getmaxyx()
        screen.erase()
        if height < 5 or cols < 16:
            if screen.get_wch() == "q":
                return
            continue
        count = height - 3
        if width != min(78, cols - 4):
            anchor = rows[top][:2] if top < len(rows) else (0, 0)
            width = min(78, cols - 4)
            rows = lines(blocks, width)
            positions = [r[:2] for r in rows]
            top = max(0, bisect_right(positions, anchor) - 1)
        selected = -1
        if hits:
            hit = hits[current]
            block = hit["block"]
            # Scorro indexes UTF-16. Python string positions count code points.
            prefix = blocks[block][1].encode("utf-16-le")[:hit["start"] * 2]
            selected = bisect_right(positions, (block, len(prefix.decode("utf-16-le")))) - 1
            if jump:
                top = selected - count // 3
                jump = False
        top = max(0, min(top, len(rows) - count))
        left = (cols - width) // 2
        screen.addstr(0, 1, ("Scorro  ·  " + safe(name))[:(cols - 3) // 2], curses.A_BOLD)
        for index in range(top, min(top + count, len(rows))):
            i, _, part = rows[index]
            style = curses.A_BOLD if blocks[i][0] == "heading" else curses.A_NORMAL
            if blocks[i][0] == "blockquote":
                screen.addstr(2 + index - top, left - 2, "│", curses.A_DIM)
            if blocks[i][0] == "list" and (index == 0 or rows[index - 1][0] != i
                    or blocks[i][1][rows[index][1] - 1] == "\n") and part:
                screen.addstr(2 + index - top, left - 2, "•")
            if index == selected:
                style |= curses.A_REVERSE
            screen.addstr(2 + index - top, left, part, style)
        info = f"{current + 1}/{len(hits)}{status}" if hits else status
        percent = 100 * min(len(rows), top + count) // max(1, len(rows))
        footer = f"{percent}%  {info}  / Find  n N  ·  Space Page  ·  g G  ·  q Close"
        screen.addstr(height - 1, 1, footer[:cols - 3], curses.A_DIM)
        key = screen.get_wch()
        if key == "q":
            return
        if key == "/":
            query = prompt(screen, height - 1, cols)
            if query is not None:
                result = engine.call("find", query)
                hits = result["matches"]
                current, jump = 0, bool(hits)
                status = "+" if result["truncated"] else ("No matches" if query and not hits else "")
        elif key in ("n", "N") and hits:
            current = (current + (1 if key == "n" else -1)) % len(hits)
            jump = True
        elif key == "\x1b":
            hits, status = [], ""
        elif key in ("g", curses.KEY_HOME):
            top = 0
        elif key in ("G", curses.KEY_END):
            top = len(rows)
        else:
            top += {"j": 1, "k": -1, curses.KEY_UP: -1, curses.KEY_DOWN: 1,
                    curses.KEY_PPAGE: -count, "b": -count, curses.KEY_NPAGE: count, " ": count}.get(key, 0)


def main(path):
    text = read_markdown(path)
    engine = Engine()
    try:
        blocks = engine.call("open", text)
        curses.wrapper(read, engine, blocks, path.name)
    finally:
        engine.close()


if __name__ == "__main__":
    try:
        main(Path(sys.argv[1]))
    except (IndexError, OSError, ValueError, curses.error, KeyboardInterrupt):
        sys.exit("Scorro needs JavaScriptCore, a terminal and a saved UTF-8 Markdown file up to 4 MiB.")

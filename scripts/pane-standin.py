#!/usr/bin/env python3
# A stand-in for Claude Code in a Rex pane: reports app=claude-code through OSC 7501, turns bracketed paste on,
# and draws an input box between two rules as Claude Code does. Logs every paste and every submit to the file named
# as its argument. Start it with argv[0] `claude` (`exec -a claude`), as Sidelit types only into a program that is
# what it reports. For the end-to-end test in src-tauri/src/panes/tests.rs; see docs/development.md.
import os, sys, tty, termios, select, time, base64
if len(sys.argv) != 2:
    sys.exit('usage: pane-standin.py LOG')
log = open(sys.argv[1], 'ab', buffering=0)
work = float(os.environ.get('WORK', '1.5'))
out = sys.stdout


def status(state):
    out.write('\x1b]7501;state=' + state + ':app=claude-code:title=' + base64.b64encode(b'pane-standin').decode() + '\x07')
    out.flush()


def draw(text=None):
    rule = '─' * 60
    out.write('\x1b[2J\x1b[H')
    out.write('stand-in for Claude Code\r\n\r\n')
    out.write(rule + '\r\n')
    if text is None:
        out.write('❯ \x1b[2mTry "explain this"\x1b[0m\r\n')
    else:
        out.write('❯ ' + text + '\r\n')
    out.write(rule + '\r\n')
    out.write('  \x1b[2m? for shortcuts\x1b[0m\r\n')
    out.flush()


fd = sys.stdin.fileno()
old = termios.tcgetattr(fd)
tty.setraw(fd)
out.write('\x1b[?2004h')
draw()
status('idle')
buf = b''
pasted = None
busy_until = 0
try:
    while True:
        r, _, _ = select.select([fd], [], [], 0.1)
        if busy_until and time.time() > busy_until:
            busy_until = 0
            draw()
            status('done')
        if not r:
            continue
        data = os.read(fd, 65536)
        log.write(b'READ ' + str(len(data)).encode() + b'\n')
        if b'\x04' in data:
            break
        buf += data
        while buf:
            if buf.startswith(b'\x1b[200~'):
                end = buf.find(b'\x1b[201~')
                if end < 0:
                    break
                pasted = buf[6:end]
                buf = buf[end + 6:]
                log.write(b'PASTE ' + repr(pasted).encode() + b'\n')
                draw('[Pasted text #1 +%d lines]' % pasted.count(b'\n'))
                continue
            if buf.startswith(b'\r'):
                buf = buf[1:]
                log.write(b'SUBMIT ' + repr(pasted).encode() + b'\n')
                pasted = None
                draw()
                status('working')
                busy_until = time.time() + work
                continue
            log.write(b'OTHER ' + repr(buf[:1]).encode() + b'\n')
            buf = buf[1:]
finally:
    termios.tcsetattr(fd, termios.TCSADRAIN, old)

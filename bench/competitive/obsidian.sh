#!/bin/bash
# Run from a scratch directory with the official Linux tarball extracted.
# Requires bubblewrap, Python 3 and Xvfb dependencies. On this Ubuntu host we used
# apt-get download xvfb x11-xkb-utils libxfont2 xserver-common libfontenc1 libxkbfile1 python3-websocket
# for deb in *.deb; do dpkg-deb -x "$deb" x; done
# Inputs must be the three synthetic reports. Never use an existing vault.
set -eu
script=$(realpath "$(dirname "$0")/obsidian.py")
inputs=$1
size=$2
case $size in small|medium|large) ;; *) exit 2 ;; esac
root=$(mktemp -d "$PWD/obsidian-test-XXXXXX")
profile="$root/profile"
mkdir -p "$profile/.config/obsidian" "$profile/vault/.obsidian"
printf 'bench:x:%s:%s:Test:/home/bench:/bin/sh\n' "$(id -u)" "$(id -g)" >"$root/passwd"
echo '22222222222222222222222222222222' >"$root/machine-id"
cp "$inputs"/{small,medium,large}.md "$profile/vault/"
(cd "$profile/vault" && sha256sum --status --check - <<'HASHES'
4f59e26c22a4bb0881d0709d9e81c5c256f8b4973e4b67d21f532244190dc633  small.md
7d261d47ed581b70a234e95d269b6092944e112450eb514bbe7c9dbab4ebbd91  medium.md
a913cd9cfcd8c1de89e694eae553ec9458042e1b4e0318d74bb43849e2834e2f  large.md
HASHES
)
echo 'Benchmark landing page' >"$profile/vault/start.md"
echo '{"vaults":{"aabbccddaabbccdd":{"path":"/home/bench/vault","ts":1797696000000,"open":true}},"updateDisabled":true}' >"$profile/.config/obsidian/obsidian.json"
echo '{"x":0,"y":0,"width":1280,"height":860,"isMaximized":false,"devTools":false,"zoom":0}' >"$profile/.config/obsidian/aabbccddaabbccdd.json"
echo '{"defaultViewMode":"preview","showInlineTitle":false}' >"$profile/vault/.obsidian/app.json"
# This host disallows nested user namespaces. Put the entire desktop and harness
# in an isolated OS sandbox, with a private network and only a disposable home.
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
  --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv HOME /home/bench \
  --setenv ROUND "${3:-0}" --setenv SIZE "$size" --setenv PYTHONPATH /x/lib/python3/dist-packages \
  --ro-bind /usr/lib /usr/lib --ro-bind /usr/lib64 /usr/lib64 --ro-bind /usr/share /usr/share \
  --ro-bind /usr/bin/dash /usr/bin/sh --ro-bind /usr/bin/sleep /usr/bin/sleep \
  --ro-bind "$(realpath /usr/bin/python3)" /usr/bin/python3 --symlink /usr/bin /bin \
  --symlink /usr/lib /lib --symlink /usr/lib64 /lib64 --ro-bind /etc/fonts /etc/fonts \
  --ro-bind /etc/ld.so.cache /etc/ld.so.cache --ro-bind "$PWD/x/usr/bin/xkbcomp" /usr/bin/xkbcomp \
  --ro-bind "$PWD/x/usr" /x --setenv LD_LIBRARY_PATH /x/lib/x86_64-linux-gnu --setenv DISPLAY :99 \
  --dir /var/lib/xkb --ro-bind "$root/passwd" /etc/passwd --ro-bind "$root/machine-id" /etc/machine-id \
  --ro-bind /etc/ssl/certs /etc/ssl/certs --proc /proc --dev /dev --tmpfs /tmp --dir /tmp/.X11-unix \
  --tmpfs /dev/shm --ro-bind "$PWD/obsidian-1.15.1" /app --bind "$profile" /home/bench \
  --ro-bind "$script" /run.py --chdir /home/bench /bin/sh -c '
    /x/bin/Xvfb :99 -xkbdir /usr/share/X11/xkb -screen 0 1280x860x24 -nolisten tcp >&2 &
    sleep .3
    /app/obsidian --no-sandbox --disable-gpu --ozone-platform=x11 --window-size=1280,860 \
      --remote-debugging-port=9222 --disable-background-networking --disable-component-update \
      --no-first-run --disable-sync >&2 &
    sleep 2
    exec python3 /run.py'

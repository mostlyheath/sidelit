#!/bin/sh
# Installs the Sidelit host for this user on a Linux machine or an Apple Silicon Mac:
#
#   curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
#
# Pin a stable version with `| sh -s -- 0.12.0` or opt in to Nightly with `| sh -s -- nightly`.
#
# It downloads the archive and SHA256SUMS.txt from one GitHub release over HTTPS, checks the
# SHA-256, and installs to ~/.local/share/sidelit/host/VERSION, linking ~/.local/bin/sidelit-host
# and ~/.local/bin/sidelit to it. Then it runs `sidelit-host setup`, which installs the agent skill.
# There is no signature check: the checksum comes from the same release as the archive.
# It never uses sudo, never edits a shell profile, and never replaces a sidelit or sidelit-host
# that is not its own link. Everything it changes, it prints. It never stops a host that is
# running: that one keeps its old version until `sidelit-host stop`, and the script says so.
#
# SIDELIT_HOST_BASE_URL replaces https://github.com/mostlyheath/sidelit/releases, for a mirror or a
# test. It uses latest/download/FILE, download/vVERSION/FILE and download/nightly/FILE.
#
# The body is one function, called on the last line, so a download cut short runs nothing. The
# call ends with the word "end", which the function requires: a line cut after the function's name,
# or inside the arguments, would otherwise run it without the version it was given.

sidelit_install_host() (
	set -eu
	umask 022

	say() { printf '%s\n' "$*"; }
	fail() {
		printf 'sidelit install: %s\n' "$*" >&2
		exit 1
	}

	base=${SIDELIT_HOST_BASE_URL:-https://github.com/mostlyheath/sidelit/releases}
	base=${base%/}
	case "$base" in
	https://*) ;;
	*) say "Warning: SIDELIT_HOST_BASE_URL is $base, which is not HTTPS." ;;
	esac
	case "$#/${1:-}/${2:-}" in
	1/end/) wanted= ;;
	2/*/end) wanted=$1 ;;
	*) fail "give at most one version, such as 0.12.0, or the script was cut short; nothing was changed" ;;
	esac

	system=$(uname -s)
	machine=$(uname -m)
	# A shell under Rosetta says x86_64 on an Apple Silicon Mac, which runs the arm64 host.
	if [ "$system/$machine" = Darwin/x86_64 ] && [ "$(sysctl -in sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
		machine=arm64
	fi
	case "$system/$machine" in
	Linux/x86_64 | Linux/amd64) os=linux arch=x86_64 described="Linux on x86_64" ;;
	Linux/aarch64 | Linux/arm64) os=linux arch=arm64 described="Linux on arm64" ;;
	Darwin/arm64) os=macos arch=arm64 described="macOS on Apple Silicon" ;;
	*) fail "the Sidelit host is built for Linux on x86_64 and arm64, and for macOS on Apple Silicon; this is $system on $machine." ;;
	esac

	case "${HOME:-}" in
	/*) ;;
	*) fail "HOME is not set to an absolute folder" ;;
	esac

	if command -v curl >/dev/null 2>&1; then
		fetch() {
			case "$1" in
			https://*) curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --output "$2" "$1" ;;
			*) curl --fail --silent --show-error --location --output "$2" "$1" ;;
			esac
		}
	elif command -v wget >/dev/null 2>&1; then
		fetch() { wget -q -O "$2" "$1"; }
	else
		fail "neither curl nor wget is installed; install one of them and run this again"
	fi
	if command -v sha256sum >/dev/null 2>&1; then
		sha256() { sha256sum "$1" | cut -d ' ' -f 1; }
	elif command -v shasum >/dev/null 2>&1; then
		sha256() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
	else
		fail "neither sha256sum nor shasum is installed, so the download cannot be checked"
	fi
	for tool in tar gzip mktemp ln mv cmp readlink cut; do
		command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed"
	done

	versions="$HOME/.local/share/sidelit/host"
	bin="$HOME/.local/bin"

	# Our own link points at versions/VERSION/sidelit-host. Anything else is left alone, and the
	# install stops before it changes anything.
	ours() {
		target=$(readlink "$1") || return 1
		case "$target" in
		"$versions"/*/sidelit-host)
			rest=${target#"$versions"/}
			case "${rest%%/*}" in
			'' | .*) return 1 ;;
			esac
			[ "${rest%/sidelit-host}" = "${rest%%/*}" ]
			;;
		*) return 1 ;;
		esac
	}
	for name in sidelit-host sidelit; do
		link="$bin/$name"
		app_note=
		if [ "$os/$name" = macos/sidelit ]; then
			app_note=" On a Mac with the Sidelit app, that is probably the app's own sidelit command. The app reads this Mac's documents without a host; the host is for serving them to Sidelit on another Mac, and it cannot share the sidelit name with the app."
		fi
		if [ -L "$link" ]; then
			ours "$link" || fail "$link is a link to $(readlink "$link"), which this script did not make. Nothing was changed. Move it aside yourself if you want this installation, then run this again.$app_note"
		elif [ -e "$link" ]; then
			fail "$link already exists and is not a link this script made. Nothing was changed. Move it aside yourself if you want this installation, then run this again.$app_note"
		fi
	done

	case "$wanted" in
	'') ;;
	v[0-9]*) wanted=${wanted#v} ;;
	esac
	case "$wanted" in
	'' | nightly | [0-9]*.[0-9]*.[0-9]*) ;;
	*) fail "a version looks like 0.12.0" ;;
	esac
	case "$wanted" in
	nightly) command -v grep >/dev/null 2>&1 || fail "grep is required for nightly installs" ;;
	*[!0-9.]* | *..* | *.*.*.*) fail "a version looks like 0.12.0" ;;
	esac

	if [ ! -d "$versions" ]; then
		say "Making $versions"
		mkdir -p "$versions"
	fi
	work=$(mktemp -d "$versions/.install.XXXXXX")
	trap 'rm -rf "$work"' EXIT
	trap 'exit 1' HUP INT TERM

	if [ "$wanted" = nightly ]; then
		release="$base/download/nightly"
	elif [ -n "$wanted" ]; then
		release="$base/download/v$wanted"
	else
		release="$base/latest/download"
	fi
	say "Downloading $release/SHA256SUMS.txt"
	fetch "$release/SHA256SUMS.txt" "$work/SHA256SUMS.txt" || fail "could not download SHA256SUMS.txt from $release"

	# Lines read "HASH  NAME". The release names the version in the archive's name.
	pattern="sidelit-host-*-$os-$arch.tar.gz"
	archive=
	while read -r sum name; do
		name=${name#\*}
		# shellcheck disable=SC2254
		case "$name" in
		$pattern)
			[ -z "$archive" ] || fail "the release lists more than one host archive for $described"
			archive=$name
			expected=$sum
			;;
		esac
	done <"$work/SHA256SUMS.txt"
	[ -n "$archive" ] || fail "the release at $release has no Sidelit host for $described"
	version=${archive#sidelit-host-}
	version=${version%-"$os"-"$arch".tar.gz}
	if [ "$wanted" = nightly ]; then
		# Only the rolling tag carries prereleases. If it moves during the
		# install, the exact filename and checksum must still agree.
		printf '%s\n' "$version" | LC_ALL=C grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-nightly\.[0-9]{8}(\.[0-9]+)?$' ||
			fail "the nightly release names an archive with an unexpected version"
	else
		case "$version" in
		*[!0-9.]* | *..* | .* | *.) fail "the release names an archive with an unexpected version" ;;
		esac
		[ -z "$wanted" ] || [ "$version" = "$wanted" ] || fail "the release for $wanted lists a host archive for $version"
		release="$base/download/v$version"
	fi
	case "$expected" in
	*[!0-9a-f]*) fail "SHA256SUMS.txt has a malformed checksum for $archive" ;;
	esac
	[ "${#expected}" -eq 64 ] || fail "SHA256SUMS.txt has a malformed checksum for $archive"

	say "Downloading $release/$archive"
	fetch "$release/$archive" "$work/$archive" || fail "could not download $archive"
	actual=$(sha256 "$work/$archive")
	[ "$actual" = "$expected" ] || fail "the SHA-256 of $archive is $actual, but SHA256SUMS.txt says $expected. Nothing was installed."
	say "Checked the SHA-256 of $archive against SHA256SUMS.txt from the same release"

	[ "$(tar -tzf "$work/$archive")" = sidelit-host ] || fail "$archive does not hold just sidelit-host"
	mkdir "$work/unpacked"
	tar -xzf "$work/$archive" -C "$work/unpacked"
	binary="$work/unpacked/sidelit-host"
	if [ ! -f "$binary" ] || [ -L "$binary" ]; then
		fail "$archive does not hold just sidelit-host"
	fi
	chmod 755 "$binary"
	printed=$("$binary" --version) || fail "the downloaded sidelit-host does not run on this machine"
	[ "$printed" = "Sidelit $version host" ] || fail "the downloaded sidelit-host says it is \"$printed\", not Sidelit $version host"

	destination="$versions/$version"
	if [ -e "$destination" ]; then
		cmp -s "$binary" "$destination/sidelit-host" || fail "$destination exists and holds something else. Nothing was changed. Remove it yourself, then run this again."
		say "Version $version is already in $destination"
	else
		mv "$work/unpacked" "$destination"
		say "Installed $printed in $destination"
	fi

	if [ ! -d "$bin" ]; then
		say "Making $bin"
		mkdir -p "$bin"
	fi
	switched=
	for name in sidelit-host sidelit; do
		link="$bin/$name"
		if [ -L "$link" ] && [ "$(readlink "$link")" = "$destination/sidelit-host" ]; then
			say "$link already points to version $version"
			continue
		fi
		if [ -L "$link" ]; then
			ours "$link" || fail "$link changed during the install. Nothing more was changed."
			switched=yes
		elif [ -e "$link" ]; then
			fail "$link appeared during the install. Nothing more was changed."
		fi
		# Made beside the link and renamed over it, so the link is never missing.
		rm -f "$bin/.$name.new.$$"
		ln -s "$destination/sidelit-host" "$bin/.$name.new.$$"
		mv -f "$bin/.$name.new.$$" "$link"
		say "Linked $link to $destination/sidelit-host"
	done
	if [ -n "$switched" ]; then
		say "A Sidelit host that is already running keeps its old version until it is stopped. This script stops nothing."
		say "To use the new version, run $bin/sidelit-host stop. The Sidelit app starts the new one when it next connects."
	fi

	# Run from the version's own folder, the files just checked, not through the link.
	say "Running $destination/sidelit-host setup"
	status=0
	"$destination/sidelit-host" setup || status=$?
	case "$status" in
	0) ;;
	1) say "Setup kept a custom skill, as it said above. The host is installed." ;;
	*) fail "setup failed. The host is installed; run $bin/sidelit-host setup to try again." ;;
	esac

	case ":${PATH:-}:" in
	*":$bin:"*)
		found=$(command -v sidelit 2>/dev/null || true)
		if [ -n "$found" ] && [ "$found" != "$bin/sidelit" ]; then
			say "Note: sidelit on your PATH is $found, which comes before $bin/sidelit."
		fi
		;;
	*)
		say "$bin is not on your PATH. This script does not change your shell profile."
		say "Run the commands by their full paths: $bin/sidelit and $bin/sidelit-host."
		;;
	esac
	say "Done. $bin/sidelit-host doctor says what is running and connected."
)

sidelit_install_host "$@" end

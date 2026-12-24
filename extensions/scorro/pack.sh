#!/bin/sh
# Bundle only the runtime files. The bb opener is installed on the bb server.
set -eu
cd "$(dirname "$0")/../.."
mkdir -p test-results/plugins
tar -czf test-results/plugins/scorro-host.tar.gz -C extensions \
  scorro/open.py scorro/bridge.py scorro/README.md scorro/SKILL.md \
  tern-scorro/plugin.toml tern-scorro/window.luau tern-scorro/scorro.py \
  tern-scorro/generated/reader.html tern-scorro/generated/pdf.html tern-scorro/generated/markdown.py \
  rex-scorro/open.lua rex-scorro/reader.py rex-scorro/engine.py \
  rex-scorro/generated/engine.js rex-scorro/generated/markdown.py

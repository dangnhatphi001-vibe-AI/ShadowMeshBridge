#!/bin/sh
set -eu
REPO="https://github.com/dangnhatphi001-vibe-AI/ShadowMeshBridge.git"
DEST="${SHADOWMESHBRIDGE_HOME:-$HOME/Tools/ShadowMeshBridge}"
command -v node >/dev/null 2>&1 || { echo "Node.js 24+ is required: https://nodejs.org" >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "Git is required: https://git-scm.com" >&2; exit 1; }
if [ -d "$DEST/.git" ]; then
  git -C "$DEST" pull --ff-only
else
  mkdir -p "$(dirname "$DEST")"
  git clone --depth 1 "$REPO" "$DEST"
fi
node "$DEST/scripts/shadow.mjs" install --all
node "$DEST/scripts/shadow.mjs" doctor --all || true
echo "ShadowMeshBridge installed in $DEST"

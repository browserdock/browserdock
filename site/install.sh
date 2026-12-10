#!/bin/sh
set -eu

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  printf '%s\n' "browserdock needs Node.js 20+ and npm. Install Node.js from https://nodejs.org, then rerun this installer." >&2
  exit 1
fi

node_major=$(node -p 'Number(process.versions.node.split(".")[0])')
if [ "$node_major" -lt 20 ]; then
  printf '%s\n' "browserdock needs Node.js 20 or newer; found $(node --version)." >&2
  exit 1
fi

printf '%s\n' "Installing browserdock from github.com/browserdock/browserdock…"
npm install --global github:browserdock/browserdock#main

printf '\n%s\n' "Installed. Start the browserdock app with:"
printf '%s\n' "  browserdock --open"
printf '\n%s\n' "Connect Claude Code with:"
printf '%s\n' "  claude mcp add browserdock -- browserdock mcp"

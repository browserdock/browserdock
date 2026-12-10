#!/bin/sh
set -eu

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
  printf '%s\n' "browserdock needs Node.js 20+, npm, curl and tar. Install Node.js from https://nodejs.org, then rerun this installer." >&2
  exit 1
fi

node_major=$(node -p 'Number(process.versions.node.split(".")[0])')
if [ "$node_major" -lt 20 ]; then
  printf '%s\n' "browserdock needs Node.js 20 or newer; found $(node --version)." >&2
  exit 1
fi

printf '%s\n' "Installing browserdock from github.com/browserdock/browserdock…"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT HUP INT TERM
mkdir "$work_dir/source"
curl -fsSL https://codeload.github.com/browserdock/browserdock/tar.gz/refs/heads/main |
  tar -xz --strip-components=1 -C "$work_dir/source"
cd "$work_dir/source"
npm ci --include=dev --ignore-scripts
npm run build
npm pack --silent --pack-destination "$work_dir" >/dev/null
package_archive=$(find "$work_dir" -maxdepth 1 -name 'browserdock-*.tgz' -print -quit)
if [ -z "$package_archive" ]; then
  printf '%s\n' "Could not create the browserdock install package." >&2
  exit 1
fi
npm install --global --ignore-scripts "$package_archive"

printf '\n%s\n' "Installed. Start the browserdock app with:"
printf '%s\n' "  browserdock --open"
printf '\n%s\n' "Connect Claude Code with:"
printf '%s\n' "  claude mcp add browserdock -- browserdock mcp"

#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
./node_modules/.bin/esbuild qa/render.jsx --platform=node --bundle --loader:.css=empty --loader:.webp=file \
  --define:import.meta.env='{}' --define:process.env.NODE_ENV='"production"' --outfile="$out/render.cjs"
node "$out/render.cjs"

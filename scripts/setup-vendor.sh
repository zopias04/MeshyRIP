#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
decoder_url=https://www.meshy.ai/pt-BR/resource/decrypt
stage=$(mktemp -d "${TMPDIR:-/tmp}/meshy-decoder.XXXXXXXX")
trap 'rm -f -- "$stage/mesh_loader.js" "$stage/mesh_loader.wasm"; rmdir -- "$stage"' 0

for name in mesh_loader.js mesh_loader.wasm; do
    printf 'Downloading %s\n' "$name"
    curl --proto =https --fail --silent --show-error --output "$stage/$name" "$decoder_url/$name"
done

if ! grep -Fq 'export default' "$stage/mesh_loader.js" ||
    [ "$(od -An -tx1 -N8 "$stage/mesh_loader.wasm" | tr -d '[:space:]')" != 0061736d01000000 ]; then
    printf '%s\n' 'Meshy did not return valid decoder files.' >&2
    exit 1
fi

for browser in chrome firefox; do
    vendor="$root/extensions/$browser/vendor"
    mkdir -p -- "$vendor"
    cp -- "$stage/mesh_loader.js" "$stage/mesh_loader.wasm" "$vendor/"
done

printf '%s\n' 'Decoder files are ready for Chrome and Firefox.'

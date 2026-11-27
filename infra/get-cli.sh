#!/usr/bin/env bash
# Official Flagsmith CLI v2.0.0 for Linux; run only inside a container.
set -euo pipefail
cd "$(dirname "$0")/.."
V=2.0.0
case "$(uname -m)" in arm64|aarch64) A=arm64;; x86_64) A=amd64;; *) echo 'Unsupported architecture' >&2; exit 2;; esac
OUT=bin/flagsmith
while [ "$#" -gt 0 ]; do
  case "$1" in
    --arch) A="${2:?missing architecture}"; shift 2;;
    --out) OUT="${2:?missing output path}"; shift 2;;
    *) echo "Unknown option: $1" >&2; exit 2;;
  esac
done
case "$A" in amd64|arm64) ;; *) echo 'Architecture must be amd64 or arm64' >&2; exit 2;; esac
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
U="https://github.com/Flagsmith/flagsmith-cli/releases/download/v$V"
ASSET="flagsmith_${V}_linux_${A}.tar.gz"
curl -fsSL -o "$T/$ASSET" "$U/$ASSET"
curl -fsSL -o "$T/sums" "$U/checksums.txt"
SUM=$(awk -v asset="$ASSET" '$2 == asset { print $1 "  " asset }' "$T/sums")
[ -n "$SUM" ] || { echo 'Release checksum missing' >&2; exit 1; }
(cd "$T" && printf '%s\n' "$SUM" | sha256sum -c -)
tar -xzf "$T/$ASSET" -C "$T" flagsmith
mkdir -p "$(dirname "$OUT")"
cp "$T/flagsmith" "$OUT"
chmod 755 "$OUT"
echo "$OUT ready (Linux $A, v$V, checksum verified)"

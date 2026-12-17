#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
target="${1:-dist}/CodingBranch.app"
base="$target/Contents"
res="$base/Resources"
mkdir -p "$base/MacOS" "$res"/{public,src,plugins/coding-branch}
cp public/* "$res/public/"
cp src/*.js "$res/src/"
cp plugins/coding-branch/store.mjs "$res/plugins/coding-branch/"
cp package.json "$res/"
node -p 'process.execPath' > "$res/node-path"
command -v codex > "$res/codex-path" || true
cp desktop/Info.plist "$base/Info.plist"
xcrun swiftc -target "$(uname -m)-apple-macosx13.0" -swift-version 5 -module-cache-path "$PWD/dist/SwiftCache" desktop/main.swift desktop/Dictation.swift -o "$base/MacOS/CodingBranch"
codesign --force --sign - "$target"
echo "$PWD/$target"

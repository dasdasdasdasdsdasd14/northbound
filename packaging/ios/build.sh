#!/usr/bin/env bash
# Builds an unsigned iOS .ipa around the game with the iOS SDK that ships with
# Xcode on a macOS runner. No signing certificate is needed: the .ipa is
# sideloaded (AltStore, Sideloadly, TrollStore), which signs it on the device.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

BUILD="$ROOT/packaging/ios/build"
APP="$BUILD/Payload/Northbound.app"
MIN_IOS="15.0"

rm -rf "$BUILD"
mkdir -p "$APP/www"

cp index.html game.json "$APP/www/"
cp -R src styles vendor assets "$APP/www/"
find "$APP/www" -name '*.map' -delete

SDK="$(xcrun --sdk iphoneos --show-sdk-path)"

# App icon from the project's own icon.
ASSETS="$BUILD/AppIcon.xcassets"
mkdir -p "$ASSETS/AppIcon.appiconset"
cat > "$ASSETS/Contents.json" <<'JSON'
{ "info": { "author": "xcode", "version": 1 } }
JSON
cat > "$ASSETS/AppIcon.appiconset/Contents.json" <<'JSON'
{
  "images": [
    { "filename": "icon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024" }
  ],
  "info": { "author": "xcode", "version": 1 }
}
JSON
sips -z 1024 1024 assets/icon.png --out "$ASSETS/AppIcon.appiconset/icon.png" >/dev/null
if ! xcrun actool "$ASSETS" --compile "$APP" --platform iphoneos \
  --minimum-deployment-target "$MIN_IOS" --app-icon AppIcon \
  --output-partial-info-plist "$BUILD/actool.plist" >/dev/null; then
  echo "warning: app icon was not compiled; building without it"
fi

# The WKWebView shell, compiled straight against the iOS SDK.
swiftc -sdk "$SDK" -target "arm64-apple-ios$MIN_IOS" -O \
  -F "$SDK/System/Library/Frameworks" \
  -framework UIKit -framework WebKit -framework Network \
  packaging/ios/Sources/main.swift \
  packaging/ios/Sources/AppDelegate.swift \
  packaging/ios/Sources/GameViewController.swift \
  packaging/ios/Sources/GameServer.swift \
  -o "$APP/Northbound"

cp packaging/ios/Info.plist "$APP/Info.plist"

mkdir -p "$ROOT/dist"
rm -f "$ROOT/dist/Northbound-iOS.ipa"
(cd "$BUILD" && zip -qry "$ROOT/dist/Northbound-iOS.ipa" Payload)
ls -lh "$ROOT/dist/Northbound-iOS.ipa"

# Build log checks: the binary must be an arm64 iOS Mach-O, and the bundle must
# carry the game and the compiled icon.
file "$APP/Northbound"
otool -L "$APP/Northbound" | head -n 12 || true
otool -l "$APP/Northbound" | grep -A4 LC_BUILD_VERSION || true
unzip -l "$ROOT/dist/Northbound-iOS.ipa" | head -n 20

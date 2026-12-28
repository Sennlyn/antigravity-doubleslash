#!/usr/bin/env bash
set -euo pipefail

# DoubleSlash macOS Native Menu Bar App Builder (Zero External Dependencies)
# Uses Apple Swift toolchain + iconutil + ad-hoc codesign (+ optional --dmg / --install)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BUILD_DIR="${SCRIPT_DIR}/build"
DIST_DIR="${SCRIPT_DIR}/dist"
APP_NAME="DoubleSlash"
APP_BUNDLE="${DIST_DIR}/${APP_NAME}.app"
VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('${REPO_ROOT}/package.json','utf8')).version)")"

MAKE_DMG=0
INSTALL_APP=0

for arg in "$@"; do
  case "$arg" in
    --dmg) MAKE_DMG=1 ;;
    --install) INSTALL_APP=1 ;;
    -h|--help)
      echo "用法: ./apps/macos/build.sh [--dmg] [--install]"
      exit 0
      ;;
    *)
      echo "[build] 未知参数: ${arg}" >&2
      exit 1
      ;;
  esac
done

echo "[build] DoubleSlash v${VERSION} (arm64 · macOS 13.0+)"
rm -rf "${BUILD_DIR}" "${APP_BUNDLE}"
mkdir -p "${BUILD_DIR}" "${DIST_DIR}" \
  "${APP_BUNDLE}/Contents/MacOS" \
  "${APP_BUNDLE}/Contents/Resources/engine/scripts"

# 1. Generate crisp Apple-style vector AppIcon.icns programmatically
ICONSET="${BUILD_DIR}/AppIcon.iconset"
mkdir -p "${ICONSET}"
cat > "${BUILD_DIR}/gen_icon.swift" <<'SWIFT'
import AppKit

let outDir = CommandLine.arguments[1]
let sizes: [(String, Int)] = [
  ("icon_16x16.png", 16), ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32), ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128), ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256), ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512), ("icon_512x512@2x.png", 1024),
]

for (filename, px) in sizes {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
  )!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let s = CGFloat(px)
  let pad = s * 0.09
  let rect = NSRect(x: pad, y: pad, width: s - pad * 2, height: s - pad * 2)
  let radius = rect.width * 0.225
  let sq = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)

  let bg = NSGradient(colors: [
    NSColor(calibratedRed: 0.16, green: 0.17, blue: 0.20, alpha: 1.0),
    NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.11, alpha: 1.0),
  ])!
  bg.draw(in: sq, angle: -90)

  // Subtle top specular inner border
  NSColor(white: 1.0, alpha: 0.16).setStroke()
  sq.lineWidth = max(1, s * 0.014)
  sq.stroke()

  // Crisp double-slash glyph: electric blue + white
  let strokeW = max(1.8, s * 0.085)
  let slash1 = NSBezierPath()
  slash1.lineWidth = strokeW
  slash1.lineCapStyle = .round
  slash1.move(to: NSPoint(x: s * 0.29, y: s * 0.27))
  slash1.line(to: NSPoint(x: s * 0.48, y: s * 0.73))
  NSColor(calibratedRed: 0.22, green: 0.58, blue: 1.0, alpha: 1.0).setStroke()
  slash1.stroke()

  let slash2 = NSBezierPath()
  slash2.lineWidth = strokeW
  slash2.lineCapStyle = .round
  slash2.move(to: NSPoint(x: s * 0.52, y: s * 0.27))
  slash2.line(to: NSPoint(x: s * 0.71, y: s * 0.73))
  NSColor(white: 0.97, alpha: 1.0).setStroke()
  slash2.stroke()

  NSGraphicsContext.restoreGraphicsState()
  let png = rep.representation(using: .png, properties: [:])!
  try png.write(to: URL(fileURLWithPath: "\(outDir)/\(filename)"))
}
SWIFT

swift "${BUILD_DIR}/gen_icon.swift" "${ICONSET}"
iconutil -c icns "${ICONSET}" -o "${APP_BUNDLE}/Contents/Resources/AppIcon.icns"

# 2. Compile native SwiftUI menu bar binary (arm64, macOS 13.0+)
echo "[build] 编译 SwiftUI 原生可执行文件…"
swiftc \
  -O \
  -parse-as-library \
  -swift-version 5 \
  -target arm64-apple-macosx13.0 \
  -framework AppKit \
  -framework SwiftUI \
  -framework Security \
  -framework ServiceManagement \
  "${SCRIPT_DIR}/Sources/KeychainStore.swift" \
  "${SCRIPT_DIR}/Sources/Models.swift" \
  "${SCRIPT_DIR}/Sources/RuntimeManager.swift" \
  "${SCRIPT_DIR}/Sources/MenuBarView.swift" \
  "${SCRIPT_DIR}/Sources/SettingsView.swift" \
  "${SCRIPT_DIR}/Sources/main.swift" \
  -o "${APP_BUNDLE}/Contents/MacOS/${APP_NAME}"

# 3. Copy Info.plist and stamp current version
cp "${SCRIPT_DIR}/Info.plist" "${APP_BUNDLE}/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${VERSION}" "${APP_BUNDLE}/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${VERSION}" "${APP_BUNDLE}/Contents/Info.plist"

# 4. Bundle zero-dependency Node engine so .app works anywhere standalone
cp -R "${REPO_ROOT}/src" "${APP_BUNDLE}/Contents/Resources/engine/src"
cp "${REPO_ROOT}/package.json" "${APP_BUNDLE}/Contents/Resources/engine/package.json"
cp "${REPO_ROOT}/scripts/launch-agy-cdp.sh" "${APP_BUNDLE}/Contents/Resources/engine/scripts/launch-agy-cdp.sh"
chmod +x "${APP_BUNDLE}/Contents/Resources/engine/scripts/launch-agy-cdp.sh"

# 5. Ad-hoc codesign & verify
echo "[build] 执行 Ad-hoc 签名…"
codesign --force --deep --sign - "${APP_BUNDLE}"
codesign --verify --deep --strict "${APP_BUNDLE}"
echo "[build] 应用构建完成: ${APP_BUNDLE}"
du -sh "${APP_BUNDLE}"

if [[ "${MAKE_DMG}" -eq 1 ]]; then
  DMG_STAGE="${BUILD_DIR}/dmg-stage"
  DMG_OUT="${DIST_DIR}/${APP_NAME}-${VERSION}-arm64.dmg"
  rm -rf "${DMG_STAGE}" "${DIST_DIR}/${APP_NAME}-"*"-arm64.dmg"
  mkdir -p "${DMG_STAGE}"
  cp -R "${APP_BUNDLE}" "${DMG_STAGE}/${APP_NAME}.app"
  ln -s /Applications "${DMG_STAGE}/Applications"
  hdiutil create -volname "${APP_NAME}" -srcfolder "${DMG_STAGE}" -ov -format UDZO "${DMG_OUT}" >/dev/null
  echo "[build] DMG 安装包完成: ${DMG_OUT}"
  du -sh "${DMG_OUT}"
fi

# Clean temporary build/dmg-stage so Spotlight never indexes a duplicate .app bundle
rm -rf "${BUILD_DIR}"

if [[ "${INSTALL_APP}" -eq 1 ]]; then
  pkill -TERM -f "${APP_NAME}\.app/Contents/MacOS/${APP_NAME}" >/dev/null 2>&1 || true
  sleep 0.6
  rm -rf "/Applications/${APP_NAME}.app"
  cp -R "${APP_BUNDLE}" "/Applications/${APP_NAME}.app"
  echo "[build] 已安装至 /Applications/${APP_NAME}.app"
fi

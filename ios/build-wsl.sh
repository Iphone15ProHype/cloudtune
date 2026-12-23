#!/bin/bash
# The native half of the build, run inside WSL (Ubuntu) as root by build-ios.sh.
# usage: build-wsl.sh <path of ios/ as seen from WSL>
set -e
SRC="$1"
T=/opt/theos/toolchain/linux/iphone/bin
[ -x $T/clang ] && [ -d /opt/theos/sdks/iPhoneOS16.5.sdk ] || bash "$SRC/install-toolchain.sh"
export THEOS=/opt/theos

W=/root/cloudtune-ios
rm -rf "$W" && mkdir -p "$W"
cp -r "$SRC/Makefile" "$SRC/Sources" "$SRC/Resources" "$W/"
cd "$W"
VERSION="$(grep -A1 CFBundleShortVersionString Resources/Info.plist | tail -1 | sed 's/.*<string>\(.*\)<\/string>.*/\1/')"
printf 'Package: com.cloudtune.app\nName: Cloudtune\nVersion: %s\nArchitecture: iphoneos-arm64\nDescription: SoundCloud with a clean, animated theme\nMaintainer: Cloudtune\nAuthor: Cloudtune\nSection: Multimedia\n' "$VERSION" > control
make package FINALPACKAGE=1 PACKAGE_FORMAT=ipa

# iOS gives apps its current design (Liquid Glass controls, like the Now Playing slider) only when
# they're built for the iOS 26 SDK; older ones run in compatibility mode. The headers used here
# are iOS 16.5's, and nothing newer is called, so the binary is marked as built for iOS 26
# (minimum iOS 15 unchanged) and signed again.
IPA="$(ls packages/*.ipa | head -1)"
rm -rf repack && mkdir repack && cd repack
unzip -q "../$IPA"
BIN=Payload/Cloudtune.app/Cloudtune
$T/vtool -set-build-version ios 15.0 26.0 -replace -output "$BIN.new" "$BIN" 2>/dev/null
mv -f "$BIN.new" "$BIN"
chmod 755 "$BIN"
$T/ldid -S -Icom.cloudtune.app "$BIN"
$T/vtool -show "$BIN" | grep -A3 LC_BUILD_VERSION
rm -f "../$IPA"
zip -qry "../$IPA" Payload
cd ..

mkdir -p "$SRC/out"
cp "$IPA" "$SRC/out/"

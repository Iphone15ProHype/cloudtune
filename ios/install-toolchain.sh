#!/bin/bash
# One-time setup of the open-source iOS build toolchain inside WSL (run as root):
# Theos + L1ghtmann's LLVM iOS toolchain (clang/ld64/ldid) + the iOS 16.5 SDK from theos/sdks.
set -e
export DEBIAN_FRONTEND=noninteractive
export THEOS=/opt/theos
apt-get update -qq
apt-get install -y -qq build-essential fakeroot rsync curl perl zip unzip git xz-utils zstd >/dev/null
apt-get install -y -qq libxml2-16 >/dev/null 2>&1 || apt-get install -y -qq libxml2 >/dev/null 2>&1 || true
[ -d $THEOS/.git ] || git clone --recursive --depth 1 https://github.com/theos/theos.git $THEOS
if [ ! -x $THEOS/toolchain/linux/iphone/bin/clang ]; then
  mkdir -p $THEOS/toolchain
  curl -fsSL https://github.com/L1ghtmann/llvm-project/releases/latest/download/iOSToolchain-x86_64.tar.xz | tar -xJ -C $THEOS/toolchain
fi
if [ ! -d $THEOS/sdks/iPhoneOS16.5.sdk ]; then
  mkdir -p $THEOS/sdks
  curl -fsSL https://github.com/theos/sdks/releases/download/master-146e41f/iPhoneOS16.5.sdk.tar.xz | tar -xJ -C $THEOS/sdks
fi
$THEOS/toolchain/linux/iphone/bin/clang --version | head -1
echo TOOLCHAIN_OK

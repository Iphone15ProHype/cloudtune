TARGET := iphone:clang:16.5:15.0
ARCHS := arm64

include $(THEOS)/makefiles/common.mk

APPLICATION_NAME = Cloudtune
Cloudtune_FILES = $(wildcard Sources/*.m)
Cloudtune_FRAMEWORKS = UIKit WebKit JavaScriptCore AVFoundation CoreGraphics MediaPlayer
Cloudtune_CFLAGS = -fobjc-arc -Wno-deprecated-declarations -Wno-unused-function
Cloudtune_CODESIGN_FLAGS = -S

include $(THEOS_MAKE_PATH)/application.mk

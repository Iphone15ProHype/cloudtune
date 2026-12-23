<div align="center">

<img src="docs/icon.png" width="128" alt="Cloudtune icon">

# Cloudtune

**SoundCloud on iPhone, with a clean, animated look of its own.**

### [⬇ Download for iPhone](https://github.com/Iphone15ProHype/cloudtune/releases/latest)

iOS 15 or later · iPhone and iPad · first public release

</div>

---

## What you get

| | |
|---|---|
| 🎨 **Make it yours** | Themes, accent colors, fonts, frosted glass, and your own photo or video as the background |
| 🎧 **Keeps playing** | Background audio with lock screen controls |
| 📥 **Offline listening** | Save songs and playlists for when you have no internet |
| 🎚 **Sound** | Equalizer, dynamic volume and smooth transitions between songs |
| 🎤 **Lyrics** | Lyrics on the Now Playing screen, in a few styles |

## Phone and PC, connected

The exclusive part: the iPhone app and Cloudtune for Windows work together over your own Wi-Fi.

- **Finds your PC by itself.** No codes or addresses. You approve the phone once on the PC.
- **See what's playing** on the other device.
- **Control it** both ways: play, pause, skip, seek, or start a song over there.
- **Move the music** between devices. It keeps playing until the other one has picked it up.
- **Change the sound remotely:** equalizer, Dynamic volume (every song at the same loudness) and transitions.

This needs the Windows app, which is under heavy reconstruction and has no download yet.

## Install

The app isn't on the App Store, so you sideload it. **[Sideloadly](https://sideloadly.io) is the recommended way** (free, Windows and Mac).

1. Download `Cloudtune-3.13.3.ipa` from the [latest release](https://github.com/Iphone15ProHype/cloudtune/releases/latest).
2. Install [Sideloadly](https://sideloadly.io) on your computer. On Windows it needs iTunes and iCloud from Apple's website, not the Microsoft Store versions.
3. Connect your iPhone with a cable and tap **Trust** on the phone.
4. Drag the `.ipa` into Sideloadly, enter your Apple ID and press **Start**.
5. On the iPhone, open **Settings › General › VPN & Device Management** and trust your Apple ID.
6. On iOS 16 or later, also turn on **Settings › Privacy & Security › Developer Mode** (the phone restarts).
7. Open Cloudtune and sign in with your SoundCloud account.

With a free Apple ID the app expires after 7 days. Sideload it again the same way to renew it.

AltStore, SideStore and TrollStore also work.

## Windows

> 🚧 **The Cloudtune app for Windows is under heavy reconstruction.** There's no Windows download for now.

## Build it yourself

The iOS app is built on Windows with open-source tools: Node.js, Python with Pillow, and [Theos](https://theos.dev) inside WSL (Ubuntu). From Git Bash:

```bash
bash ios/build-ios.sh
```

The first run installs the toolchain.

## Good to know

Cloudtune is a solo, unofficial project. It is **not affiliated with or endorsed by SoundCloud**. SoundCloud is a trademark of its owner, and you use your own account under SoundCloud's terms.

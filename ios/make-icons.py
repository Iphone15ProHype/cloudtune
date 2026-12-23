# iOS app icons from build/icon.png: full-bleed and opaque (iOS rounds the corners itself).
import os
import sys
from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
src = Image.open(os.path.join(here, "..", "build", "icon.png")).convert("RGBA")
# The desktop icon is a rounded tile inset 16px on a 512 canvas; keep the tile, fill its corners.
tile = src.crop((16, 16, 496, 496))
bg = Image.new("RGBA", tile.size, (11, 11, 11, 255))
bg.alpha_composite(tile)
full = bg.convert("RGB")

out = os.path.join(here, "Resources")
os.makedirs(out, exist_ok=True)
sizes = {
    "AppIcon60x60@2x.png": 120,
    "AppIcon60x60@3x.png": 180,
    "AppIcon76x76@2x.png": 152,
    "AppIcon83.5x83.5@2x.png": 167,
    "iTunesArtwork@2x.png": 1024,
}
for name, px in sizes.items():
    full.resize((px, px), Image.LANCZOS).save(os.path.join(out, name))
print("icons written")
sys.exit(0)

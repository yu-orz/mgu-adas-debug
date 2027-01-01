"""Regenerate bundled glyph coverage and tile with Pillow and Noto Sans CJK JP."""
from pathlib import Path
from PIL import Image, ImageFont, ImageDraw
import json
import zlib

app = Path(__file__).resolve().parents[1] / 'apps' / 'adas_debug'
font = ImageFont.truetype('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 64, index=0)
chars = set(map(chr, range(32, 127)))
for src in ('dashboard.js', 'feeds.js', 'decode.js'):
    chars.update(c for c in (app / src).read_text(encoding='utf8') if ord(c) > 127)
metrics = {}
pixels = bytearray()
for c in sorted(chars):
    w = round(font.getlength(c))
    glyph = Image.new('L', (w, 80))
    ImageDraw.Draw(glyph).text((0, 60), c, font=font, fill=255, anchor='ls')
    metrics[c] = [len(pixels), w]
    pixels.extend(glyph.tobytes())
(app / 'glyphs.pack').write_bytes(zlib.compress(json.dumps(metrics).encode() + b'\n' + pixels, 9))

tile = Image.new('RGB', (256, 256), '#081727')
draw = ImageDraw.Draw(tile)
for x, end in [(67, 18), (189, 238)]:
    draw.line((x, 42, end, 215), '#93afc8', 8)
for y, w in [(44, 36), (166, 60)]:
    draw.rounded_rectangle((128-w, y, 128+w, y+w), 12, '#50dcff' if y == 44 else 'white')
    draw.rectangle((128-w+14, y+7, 128+w-14, y+w//2), '#081727')
for y in (104, 125):
    draw.rectangle((98, y, 158, y+8), '#50dcff')
# The builder copies the entire tile. Leave a quiet margin inside the 256 px slot.
icon = Image.new('RGB', tile.size, '#081727')
icon.paste(tile.resize((176, 176), Image.Resampling.LANCZOS), (40, 40))
icon.save(app / 'icon.png')

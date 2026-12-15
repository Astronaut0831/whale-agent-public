#!/usr/bin/env python3
"""Resize one image for the model. Small supported images pass through unchanged."""
import json
import os
import sys

from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
max_edge = int(sys.argv[3]) if len(sys.argv) > 3 else 2048
max_bytes = int(sys.argv[4]) if len(sys.argv) > 4 else 2 * 1024 * 1024
size = os.path.getsize(src)

try:
    with Image.open(src) as im:
        fmt = (im.format or '').upper()
        width, height = im.size
        supported = fmt in {'JPEG', 'PNG', 'WEBP', 'GIF'}
        if size <= max_bytes and max(width, height) <= max_edge and supported:
            print(json.dumps({"ok": True, "path": src, "passthrough": True,
                              "width": width, "height": height, "bytes": size}))
            sys.exit(0)

        frame = im.convert("RGB")
        frame.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        quality = 88
        while True:
            frame.save(dst, "JPEG", quality=quality, optimize=True)
            out_size = os.path.getsize(dst)
            if out_size <= max_bytes or quality <= 55:
                break
            quality -= 5
        print(json.dumps({"ok": True, "path": dst, "passthrough": False,
                          "width": frame.width, "height": frame.height,
                          "bytes": out_size}))
except Exception as exc:
    print(json.dumps({"ok": False, "error": str(exc)[:300]}))
    sys.exit(1)

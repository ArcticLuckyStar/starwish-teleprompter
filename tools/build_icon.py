#!/usr/bin/env python3
"""生成桌面应用图标 assets/app.ico 与 assets/app.png（品牌：深墨底 + 橙色声波）。需要 Pillow。"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets"
OUT.mkdir(exist_ok=True)
S = 1024  # 4x 超采样


def render(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = size / 256.0
    # 圆角深墨底
    d.rounded_rectangle([8 * k, 8 * k, 248 * k, 248 * k], radius=56 * k, fill=(19, 22, 19, 255))
    # 细微内描边
    d.rounded_rectangle([9 * k, 9 * k, 247 * k, 247 * k], radius=55 * k, outline=(255, 255, 255, 20), width=max(1, round(2 * k)))
    # 橙色声波（对应页面 Logo 的 5 根竖条）
    bars = [(50, 118, 138), (92, 76, 180), (128, 42, 214), (165, 86, 170), (206, 112, 144)]
    for cx, y0, y1 in bars:
        w = 21 * k
        d.rounded_rectangle([cx * k - w / 2, y0 * k, cx * k + w / 2, y1 * k], radius=w / 2, fill=(255, 92, 51, 255))
    return img.resize((256, 256), Image.LANCZOS)


big = render(S)
big.save(OUT / "app.png")
big.save(OUT / "app.ico", format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
print("wrote", OUT / "app.ico", (OUT / "app.ico").stat().st_size, "bytes")

#!/usr/bin/env python3
"""重新生成 web/static/pinyin-map.js（用于同音容错对齐，无声调）。需要 pypinyin。"""
from __future__ import annotations

import json
from pathlib import Path

from pypinyin import Style, lazy_pinyin

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "static" / "pinyin-map.js"


def main() -> None:
    mapping: dict[str, str] = {}
    for cp in range(0x4E00, 0xA000):
        ch = chr(cp)
        py = lazy_pinyin(ch, style=Style.NORMAL, errors="ignore")
        if not py:
            continue
        syllable = py[0].replace("ü", "v")
        if syllable and syllable.isascii() and syllable.isalpha():
            mapping[ch] = syllable
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        "/* 星愿提词 · 常用汉字拼音表（无声调，用于同音容错对齐） */\n"
        "window.PINYIN_MAP=" + json.dumps(mapping, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"wrote {OUT.relative_to(ROOT)}: {len(mapping)} chars, {OUT.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()

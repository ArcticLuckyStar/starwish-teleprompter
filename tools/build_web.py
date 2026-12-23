#!/usr/bin/env python3
"""把 frontend-src/*.js 按顺序内联进 web/index.html（设计稿单文件要求）。"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
SRC = ROOT / "frontend-src"
START = "/*__APP_JS_START__*/"
END = "/*__APP_JS_END__*/"


def main() -> None:
    parts = []
    for path in sorted(SRC.glob("*.js")):
        parts.append(f"\n/* ---- {path.name} ---- */\n")
        parts.append(path.read_text(encoding="utf-8"))
    bundle = "/* 星愿提词 · 前端应用（由 web/src 构建内联，请勿直接手改此处） */\n(function () {\n'use strict';\n" + "\n".join(parts) + "\n})();\n"
    html_path = WEB / "index.html"
    html = html_path.read_text(encoding="utf-8")
    pattern = re.compile(re.escape(START) + r".*?" + re.escape(END), re.S)
    if not pattern.search(html):
        raise SystemExit("找不到 JS 标记，无法内联")
    html = pattern.sub(lambda _: f"{START}\n{bundle}{END}", html, count=1)
    html_path.write_text(html, encoding="utf-8")
    check_dir = ROOT / "tmp"
    check_dir.mkdir(exist_ok=True)
    (check_dir / "_bundle.check.js").write_text(bundle, encoding="utf-8")
    print(f"inlined {len(parts)//2} source files, {len(bundle):,} chars; html {len(html):,} chars")


if __name__ == "__main__":
    main()

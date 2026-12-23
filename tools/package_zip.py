#!/usr/bin/env python3
"""把整个项目打包成可直接解压运行的 zip（默认输出到桌面）。"""
from __future__ import annotations

import argparse
import os
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOP_NAME = "星愿提词"
EXCLUDE_DIRS = {"tmp", "__pycache__", ".git", ".pytest_cache", ".mypy_cache"}
EXCLUDE_FILES = {".DS_Store", "Thumbs.db", "desktop.ini"}
EXCLUDE_SUFFIXES = {".pyc", ".pyo"}


def should_skip(rel: Path) -> bool:
    parts = rel.parts
    if any(p in EXCLUDE_DIRS for p in parts):
        return True
    if rel.name in EXCLUDE_FILES or rel.suffix.lower() in EXCLUDE_SUFFIXES:
        return True
    if rel.name.endswith(".part") or rel.name.endswith(".tmp"):
        return True
    return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="", help="输出 zip 路径（默认桌面）")
    parser.add_argument("--include-node-modules", action="store_true", help="是否包含 tools/e2e/node_modules")
    parser.add_argument("--include-venv", action="store_true", help="是否包含开发用的 .venv（默认在已有 runtime 时排除）")
    args = parser.parse_args()

    desktop = Path(os.path.expanduser("~")) / "Desktop"
    try:
        import ctypes

        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 0, None, 0, buf) == 0 and buf.value:
            desktop = Path(buf.value)
    except Exception:
        pass
    out = Path(args.out) if args.out else desktop / "星愿提词-完整离线版-v1.1.zip"
    out.parent.mkdir(parents=True, exist_ok=True)

    files = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        rel_dir = Path(dirpath).relative_to(ROOT)
        has_runtime = (ROOT / "runtime" / "python.exe").exists()
        dirnames[:] = sorted(
            d for d in dirnames
            if d not in EXCLUDE_DIRS
            and not (d == ".venv" and rel_dir == Path(".") and has_runtime and not args.include_venv)
            and not (d == "node_modules" and rel_dir.parts[:2] == ("tools", "e2e") and not args.include_node_modules)
        )
        for name in sorted(filenames):
            rel = rel_dir / name
            if should_skip(rel):
                continue
            if rel.parts[:3] == ("tools", "e2e", "node_modules") and not args.include_node_modules:
                continue
            files.append((Path(dirpath) / name, rel))

    total_bytes = sum(p.stat().st_size for p, _ in files)
    print(f"打包 {len(files)} 个文件，未压缩约 {total_bytes/1024/1024:.1f} MB")
    print(f"输出：{out}")
    started = time.time()
    tmp_out = out.with_suffix(out.suffix + ".building")
    try:
        if tmp_out.exists():
            tmp_out.unlink()
        with zipfile.ZipFile(tmp_out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as zf:
            for idx, (src, rel) in enumerate(files, 1):
                arcname = f"{TOP_NAME}/{rel.as_posix()}"
                zf.write(src, arcname)
                if idx % 400 == 0 or idx == len(files):
                    print(f"  {idx}/{len(files)}  {time.time()-started:.1f}s", flush=True)
        tmp_out.replace(out)
    except Exception:
        if tmp_out.exists():
            tmp_out.unlink()
        raise
    print(f"完成：{out}  大小 {out.stat().st_size/1024/1024:.1f} MB，用时 {time.time()-started:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

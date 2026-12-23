#!/usr/bin/env python3
"""
构建「星愿提词 · 桌面版」发布包：
  1. 用 PyInstaller 把 desktop.py 打成 windowed/onedir 应用（dist/星愿提词/）；
  2. 把 dist 与 README / 使用说明 / 第三方许可 打成 zip，输出到桌面。

用法：
  python tools/build_desktop.py                 # 完整构建 + 打包
  python tools/build_desktop.py --skip-build    # 仅打包现有 dist
  python tools/build_desktop.py --build-only    # 仅构建 exe
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
APP_NAME = "星愿提词"
APP_DIR = DIST / APP_NAME
DEFAULT_ZIP_NAME = "星愿提词-桌面版-V3.5-Release.zip"
DOC_FILES = ["README.md", "使用说明.txt", "第三方许可.txt"]
EXCLUDE_DIRS = {"__pycache__", ".pytest_cache"}
EXCLUDE_SUFFIXES = {".pyc", ".pyo", ".map"}


def desktop_dir() -> Path:
    try:
        import ctypes

        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 0, None, 0, buf) == 0 and buf.value:
            return Path(buf.value)
    except Exception:
        pass
    return Path.home() / "Desktop"


def build_exe() -> None:
    root = ROOT.as_posix()
    cmd = [
        sys.executable, "-m", "PyInstaller",
        "--noconfirm", "--clean", "--windowed", "--onedir",
        "--name", APP_NAME,
        "--icon", f"{root}/assets/app.ico",
        "--version-file", f"{root}/assets/version_info.txt",
        "--distpath", f"{root}/dist",
        "--workpath", f"{root}/build/pyinstaller",
        "--specpath", f"{root}/build",
        "--paths", root,
        "--add-data", f"{root}/web;web",
        "--add-data", f"{root}/models;models",
        "--add-data", f"{root}/assets;assets",
        "--collect-all", "sherpa_onnx",
        "--collect-all", "webview",
        "--collect-all", "pythonnet",
        "--collect-all", "clr_loader",
        "--hidden-import", "webview.platforms.edgechromium",
        "--hidden-import", "webview.platforms.winforms",
        "--hidden-import", "aiohttp.web",
        "--hidden-import", "server",
        "--exclude-module", "pypinyin",
        "--exclude-module", "PIL",
        "--exclude-module", "pefile",
        "--exclude-module", "playwright",
        f"{root}/desktop.py",
    ]
    print("== 构建 PyInstaller 桌面应用 ==")
    started = time.time()
    log = ROOT / "tmp" / "pyinstaller.log"
    log.parent.mkdir(exist_ok=True)
    with log.open("w", encoding="utf-8", errors="replace") as fp:
        proc = subprocess.run(cmd, cwd=str(ROOT), stdout=fp, stderr=subprocess.STDOUT)
    print(f"PyInstaller 退出码 {proc.returncode}，用时 {time.time() - started:.1f}s（日志：{log}）")
    if proc.returncode != 0:
        raise SystemExit("PyInstaller 构建失败，请查看日志")
    exe = APP_DIR / f"{APP_NAME}.exe"
    if not exe.exists():
        raise SystemExit(f"构建产物缺失：{exe}")
    print(f"应用目录：{APP_DIR}（{sum(p.stat().st_size for p in APP_DIR.rglob('*') if p.is_file())/1024/1024:.1f} MB）")


def package_zip(out_path: Path) -> None:
    if not (APP_DIR / f"{APP_NAME}.exe").exists():
        raise SystemExit("找不到 dist 产物，请先构建")
    print("== 打包桌面版 zip ==")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out_path.with_suffix(out_path.suffix + ".building")
    if tmp_out.exists():
        tmp_out.unlink()

    files: list[tuple[Path, str]] = []
    for p in sorted(APP_DIR.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(APP_DIR)
        if any(part in EXCLUDE_DIRS for part in rel.parts):
            continue
        if p.suffix.lower() in EXCLUDE_SUFFIXES:
            continue
        files.append((p, f"{APP_NAME}/{rel.as_posix()}"))
    for name in DOC_FILES:
        src = ROOT / name
        if not src.exists():
            raise SystemExit(f"缺少发布文档：{name}")
        files.append((src, f"{APP_NAME}/{name}"))

    total = sum(p.stat().st_size for p, _ in files)
    print(f"共 {len(files)} 个文件，未压缩 {total/1024/1024:.1f} MB → {out_path}")
    started = time.time()
    try:
        with zipfile.ZipFile(tmp_out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as zf:
            for idx, (src, arcname) in enumerate(files, 1):
                zf.write(src, arcname)
                if idx % 200 == 0 or idx == len(files):
                    print(f"  {idx}/{len(files)}  {time.time()-started:.1f}s", flush=True)
        tmp_out.replace(out_path)
    except Exception:
        if tmp_out.exists():
            tmp_out.unlink()
        raise
    print(f"完成：{out_path}（{out_path.stat().st_size/1024/1024:.1f} MB，用时 {time.time()-started:.1f}s）")


def main() -> int:
    parser = argparse.ArgumentParser(description="构建并打包星愿提词桌面版")
    parser.add_argument("--skip-build", action="store_true", help="跳过 PyInstaller，直接打包现有 dist")
    parser.add_argument("--build-only", action="store_true", help="只构建 exe，不打包 zip")
    parser.add_argument("--out", default="", help="zip 输出路径（默认桌面）")
    args = parser.parse_args()

    if not args.skip_build:
        build_exe()
    if args.build_only:
        return 0
    out = Path(args.out) if args.out else desktop_dir() / DEFAULT_ZIP_NAME
    package_zip(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

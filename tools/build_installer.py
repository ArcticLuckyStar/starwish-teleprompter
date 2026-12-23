#!/usr/bin/env python3
"""用 Inno Setup 把 dist/星愿提词 打成 Windows 安装包（含卸载器）。"""
from __future__ import annotations

import ctypes
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist" / "星愿提词"
INSTALLER_DIR = ROOT / "dist" / "installer"
SETUP_NAME = "星愿提词-V3.5-Release-Setup.exe"


def desktop_dir() -> Path:
    try:
        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 0, None, 0, buf) == 0 and buf.value:
            return Path(buf.value)
    except Exception:
        pass
    return Path.home() / "Desktop"


def find_iscc() -> Path:
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Inno Setup 6" / "ISCC.exe",
        Path(r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe"),
        Path(r"C:\Program Files\Inno Setup 6\ISCC.exe"),
    ]
    for path in candidates:
        if path.exists():
            return path
    found = shutil.which("iscc")
    if found:
        return Path(found)
    raise SystemExit("找不到 Inno Setup 编译器 ISCC.exe。请先安装 Inno Setup 6。")


def main() -> int:
    if not (DIST / "星愿提词.exe").exists():
        raise SystemExit("找不到 dist/星愿提词/星愿提词.exe，请先运行 build_desktop.py --build-only")
    INSTALLER_DIR.mkdir(parents=True, exist_ok=True)
    iscc = find_iscc()
    iss = ROOT / "tools" / "installer.iss"
    cmd = [
        str(iscc),
        "/Qp",
        f"/DMyAppDir={DIST}",
        f"/DMyOutputDir={INSTALLER_DIR}",
        f"/DMyProjectRoot={ROOT}",
        str(iss),
    ]
    print("== 编译 Windows 安装包 ==")
    print(" ".join(cmd))
    proc = subprocess.run(cmd, cwd=str(ROOT))
    if proc.returncode != 0:
        raise SystemExit(f"Inno Setup 编译失败，退出码 {proc.returncode}")
    setup = INSTALLER_DIR / SETUP_NAME
    if not setup.exists():
        raise SystemExit(f"安装包未生成：{setup}")
    target = desktop_dir() / SETUP_NAME
    shutil.copy2(setup, target)
    print(f"安装包：{target}（{target.stat().st_size / 1024 / 1024:.1f} MB）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

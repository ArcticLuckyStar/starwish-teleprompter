#!/usr/bin/env python3
"""
构建自带的独立 Python 运行时（runtime/），用于在没有安装 Python 的电脑上直接运行星愿提词。

做三件事：
  1. 解压 Python 官方 Windows embeddable 包（3.14.10 x64）；
  2. 写入 python314._pth，使其直接加载 runtime/Lib/site-packages；
  3. 从 .venv/Lib/site-packages 复制运行所需依赖（sherpa-onnx / numpy / aiohttp 等）。

需要重新构建时运行：python tools/build_runtime.py
"""
from __future__ import annotations

import hashlib
import os
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNTIME = ROOT / "runtime"
SITE = RUNTIME / "Lib" / "site-packages"
EMBED_VERSION = "3.14.10"
EMBED_ZIP_NAME = f"python-{EMBED_VERSION}-embed-amd64.zip"
EMBED_URLS = [
    f"https://www.python.org/ftp/python/{EMBED_VERSION}/{EMBED_ZIP_NAME}",
    f"https://mirrors.huaweicloud.com/python/{EMBED_VERSION}/{EMBED_ZIP_NAME}",
    f"https://mirrors.aliyun.com/python-release/windows/{EMBED_ZIP_NAME}",
    f"https://mirrors.tuna.tsinghua.edu.cn/python/{EMBED_VERSION}/{EMBED_ZIP_NAME}",
]
EMBED_SHA256 = "90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159"

# 不进入运行时的开发依赖
SKIP_TOP = {"pip", "pypinyin"}
SKIP_SUFFIXES = {".pyc", ".pyo"}

# VC++ 运行库（微软可再分发组件）；embeddable 包已带 vcruntime140 / vcruntime140_1
VC_DLLS = ["msvcp140.dll", "msvcp140_1.dll", "concrt140.dll", "vcruntime140_threads.dll"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()


def get_embed_zip(cache: Path) -> Path:
    cache.mkdir(parents=True, exist_ok=True)
    dest = cache / EMBED_ZIP_NAME
    if dest.exists() and dest.stat().st_size > 10_000_000 and sha256(dest) == EMBED_SHA256:
        return dest
    last = None
    for url in EMBED_URLS:
        try:
            print(f"下载 {url}")
            req = urllib.request.Request(url, headers={"User-Agent": "xingyuan-builder/1.1"})
            with urllib.request.urlopen(req, timeout=60) as resp, dest.open("wb") as f:
                while True:
                    chunk = resp.read(1024 * 256)
                    if not chunk:
                        break
                    f.write(chunk)
            if sha256(dest) != EMBED_SHA256:
                raise IOError("SHA-256 校验失败")
            print(f"已下载 {EMBED_ZIP_NAME}（{dest.stat().st_size/1024/1024:.1f} MB）")
            return dest
        except Exception as exc:
            last = exc
            print(f"  失败：{exc}")
    raise SystemExit(f"无法下载 Python embeddable 包：{last}")


def copy_package(src: Path, dst: Path) -> None:
    if src.is_dir():
        for root, dirs, files in os.walk(src):
            rel = Path(root).relative_to(src)
            dirs[:] = [d for d in dirs if d != "__pycache__" and d != "tests"]
            target = dst / rel
            target.mkdir(parents=True, exist_ok=True)
            for name in files:
                p = Path(root) / name
                if p.suffix.lower() in SKIP_SUFFIXES:
                    continue
                shutil.copy2(p, target / name)
    else:
        shutil.copy2(src, dst)


def main() -> int:
    print("== 构建独立 Python 运行时 ==")
    embed_zip = get_embed_zip(ROOT / "tmp" / "embed-download")
    if RUNTIME.exists():
        shutil.rmtree(RUNTIME)
    RUNTIME.mkdir(parents=True)
    with zipfile.ZipFile(embed_zip) as z:
        z.extractall(RUNTIME)
    print(f"已解压 embeddable 包 → {RUNTIME.relative_to(ROOT)}")

    # 让嵌入版 Python 加载 runtime/Lib/site-packages；不启用 user site，避免受目标机器环境影响
    (RUNTIME / "python314._pth").write_text(
        "python314.zip\n.\nLib\\site-packages\n", encoding="utf-8", newline="\r\n"
    )

    venv_site = ROOT / ".venv" / "Lib" / "site-packages"
    if not venv_site.exists():
        raise SystemExit("找不到 .venv/Lib/site-packages，无法收集依赖")
    SITE.mkdir(parents=True, exist_ok=True)
    copied = 0
    for item in sorted(venv_site.iterdir()):
        name = item.name
        if name == "__pycache__":
            continue
        if name in SKIP_TOP or any(name.startswith(s + "-") for s in SKIP_TOP):
            continue
        copy_package(item, SITE / name)
        copied += 1
    print(f"已复制依赖：{copied} 项 → runtime/Lib/site-packages")

    # 从 pyvenv 的 dist-info 确认关键依赖版本
    for pkg in ("sherpa_onnx", "numpy", "aiohttp"):
        print(f"  - {pkg}: {'OK' if (SITE / pkg).exists() else 'MISSING'}")

    sys32 = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"
    for dll in VC_DLLS:
        src = sys32 / dll
        if src.exists():
            shutil.copy2(src, RUNTIME / dll)
            print(f"  + {dll}")

    # 许可与说明
    (RUNTIME / "RUNTIME-README.txt").write_text(
        "本目录是星愿提词自带的独立 Python 运行时（Python 3.14.10 embeddable x64 + 依赖包）。\r\n"
        "请勿单独移动或删除其中文件；启动脚本会优先使用 runtime\\python.exe，无需在电脑上安装 Python。\r\n"
        "Python 许可证见 LICENSE.txt；第三方包许可证见 Lib\\site-packages 下各自的 dist-info 目录。\r\n",
        encoding="utf-8",
    )

    total = sum(p.stat().st_size for p in RUNTIME.rglob("*") if p.is_file())
    count = sum(1 for p in RUNTIME.rglob("*") if p.is_file())
    longest = max((len(str(p.relative_to(RUNTIME))) for p in RUNTIME.rglob("*")), default=0)
    print(f"运行时完成：{count} 个文件，{total/1024/1024:.1f} MB，最长相对路径 {longest} 字符")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

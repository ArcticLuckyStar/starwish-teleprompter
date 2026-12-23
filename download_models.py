#!/usr/bin/env python3
"""
星愿提词 · 模型下载 / 校验工具
--------------------------------
模型默认从 hf-mirror.com 下载（失败时自动回退 huggingface.co），支持断点续传与 SHA-256 校验。
用法：
    python download_models.py            # 下载缺失或损坏的模型文件
    python download_models.py --check    # 只校验，不下载
    python download_models.py --source huggingface
"""
from __future__ import annotations

import argparse
import hashlib
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent

SOURCES = {
    "mirror": "https://hf-mirror.com/{repo}/resolve/main/{path}",
    "huggingface": "https://huggingface.co/{repo}/resolve/main/{path}",
}

STREAM_REPO = "csukuangfj/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30"
SENSE_REPO = "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09"

MODELS = [
    # (仓库, 仓库内路径, 本地路径, 大小, sha256)
    (STREAM_REPO, "encoder.int8.onnx", "models/streaming-zh/encoder.int8.onnx", 161141793,
     "5ac51e27981bb4dab01bb9be4958453ba50c3b61c063ddda0eab23fd3671aa4f"),
    (STREAM_REPO, "decoder.onnx", "models/streaming-zh/decoder.onnx", 5165083,
     "06522ad63cec0fdf6809f4e1db9bb4f7d710c34582e3b35db62ac60eccafac7e"),
    (STREAM_REPO, "joiner.int8.onnx", "models/streaming-zh/joiner.int8.onnx", 1033416,
     "b34584dc6f561089e1d747fedebb3765f2caa72c927ef54d7ca55e5ae40a814b"),
    (STREAM_REPO, "tokens.txt", "models/streaming-zh/tokens.txt", 20628,
     "6193c7ea1c96d0d9a1e9652789b40d13a8a913b434a5451e93158f5a09fd6652"),
    (SENSE_REPO, "model.int8.onnx", "models/sensevoice/model.int8.onnx", 237115547,
     "12ca1a2ae7ecf3e0019ef2822307ee0b5cadc9196569e379b4c4026f8205276d"),
    (SENSE_REPO, "tokens.txt", "models/sensevoice/tokens.txt", 315894,
     "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
]


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fp:
        for block in iter(lambda: fp.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def human(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.1f} {unit}" if unit != "B" else f"{int(n)} B"
        n /= 1024
    return f"{n:.1f} GB"


def is_valid(local: Path, size: int, sha: str) -> bool:
    if not local.exists() or local.stat().st_size != size:
        return False
    return sha256_of(local) == sha


def download_one(repo: str, remote: str, local: Path, size: int, sha: str, sources: list[str], retries: int = 3) -> bool:
    local.parent.mkdir(parents=True, exist_ok=True)
    part = local.with_name(local.name + ".part")
    last_error = ""
    for source_name in sources:
        url = SOURCES[source_name].format(repo=repo, path=remote)
        for attempt in range(1, retries + 1):
            try:
                existing = part.stat().st_size if part.exists() else 0
                if existing > size:
                    part.unlink()
                    existing = 0
                headers = {"User-Agent": "xingyuan-teleprompter/1.0"}
                if existing:
                    headers["Range"] = f"bytes={existing}-"
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=45) as resp:
                    if existing and resp.status != 206:
                        existing = 0
                        part.unlink(missing_ok=True)
                    mode = "ab" if existing else "wb"
                    total = size
                    print(f"  ↓ {remote}  [{source_name}]  {human(existing)} / {human(total)}", flush=True)
                    last_print = time.time()
                    with part.open(mode) as fp:
                        while True:
                            chunk = resp.read(1024 * 256)
                            if not chunk:
                                break
                            fp.write(chunk)
                            existing += len(chunk)
                            if time.time() - last_print > 1.2:
                                pct = min(100.0, existing * 100.0 / max(1, total))
                                print(f"    {pct:5.1f}%  {human(existing)}", flush=True)
                                last_print = time.time()
                if part.stat().st_size != size:
                    raise IOError(f"文件大小不符：{part.stat().st_size} != {size}")
                actual = sha256_of(part)
                if actual != sha:
                    part.unlink(missing_ok=True)
                    raise IOError("SHA-256 校验失败")
                part.replace(local)
                print(f"  ✓ {local.relative_to(ROOT)} 下载完成并通过校验", flush=True)
                return True
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as exc:
                last_error = str(exc)
                wait = min(8, 1.5 * attempt)
                print(f"  ! 第 {attempt} 次尝试失败（{exc}），{wait:.1f}s 后重试…", flush=True)
                time.sleep(wait)
    print(f"  ✗ 下载失败：{local.relative_to(ROOT)}  {last_error}", flush=True)
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="下载 / 校验星愿提词的本地语音模型")
    parser.add_argument("--check", action="store_true", help="只校验现有文件，不下载")
    parser.add_argument("--source", choices=["mirror", "huggingface"], default="mirror", help="首选下载源（默认 hf-mirror）")
    args = parser.parse_args()
    sources = ["mirror", "huggingface"] if args.source == "mirror" else ["huggingface", "mirror"]

    all_ok = True
    for repo, remote, rel, size, sha in MODELS:
        local = ROOT / rel
        ok = is_valid(local, size, sha)
        if ok:
            print(f"✓ 已存在且校验通过：{rel}")
            continue
        if args.check:
            print(f"✗ 缺失或校验失败：{rel}")
            all_ok = False
            continue
        print(f"→ 需要下载：{rel}（{human(size)}）")
        if local.exists():
            local.unlink()  # 损坏文件重新下载
        if not download_one(repo, remote, local, size, sha, sources):
            all_ok = False

    if all_ok:
        print("\n全部模型文件完整，可以运行：python server.py --open")
        return 0
    print("\n部分模型文件未就绪，请检查网络后重试，或手动从 Hugging Face 下载后放入 models/ 对应目录。")
    return 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass
    raise SystemExit(main())

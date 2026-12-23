"""用 TTS 测试音频快速评估字错误率（CER），对比精准 / 极速模式。需先启动 server.py。"""
import argparse
import asyncio
import json
import re
import sys
import time
import wave
from pathlib import Path

import aiohttp
import numpy as np

ROOT = Path(__file__).resolve().parent.parent


def read_wav(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        sr, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if sr != 16000:
        n = int(round(len(x) * 16000 / sr))
        x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    return x.astype(np.float32)


def normalize_ref(text: str) -> str:
    text = re.sub(r"\s+", "", text)
    table = str.maketrans("零一二三四五六七八九", "零一二三四五六七八九")
    return "".join(ch for ch in text if "\u4e00" <= ch <= "\u9fff" or ch.isalnum()).lower()


def edit_distance(a: str, b: str) -> int:
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


async def transcribe(url: str, x: np.ndarray, mode: str) -> tuple[str, float]:
    parts = []
    async with aiohttp.ClientSession() as session:
        async with session.ws_connect(f"{url}/ws/asr?mode={mode}") as ws:
            ready_evt = asyncio.Event()
            drained = asyncio.Event()
            t0 = time.perf_counter()

            async def reader():
                async for msg in ws:
                    if msg.type != aiohttp.WSMsgType.TEXT:
                        continue
                    data = json.loads(msg.data)
                    if data.get("type") == "ready":
                        ready_evt.set()
                    elif data.get("type") == "final":
                        parts.append(data.get("text", ""))
                    elif data.get("type") == "drained":
                        drained.set()

            task = asyncio.create_task(reader())
            await asyncio.wait_for(ready_evt.wait(), 5)
            tail = np.zeros(int(16000 * 1.2), dtype=np.float32)
            audio = np.concatenate([x, tail])
            for i in range(0, len(audio), 1280):
                await ws.send_bytes(audio[i:i + 1280].astype("<f4").tobytes())
            await ws.send_json({"type": "finish"})
            await asyncio.wait_for(drained.wait(), 15)
            elapsed = time.perf_counter() - t0
            task.cancel()
            await ws.close()
    return "".join(parts), elapsed


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8765")
    ap.add_argument("--wav", default=str(ROOT / "tests/audio/sample.wav"))
    ap.add_argument("--text", default=str(ROOT / "tests/audio/sample.txt"))
    args = ap.parse_args()
    x = read_wav(Path(args.wav))
    ref = normalize_ref(Path(args.text).read_text(encoding="utf-8"))
    print(f"参考文本 {len(ref)} 字，音频 {len(x)/16000:.1f} 秒")
    for mode in ("accurate", "fast"):
        text, elapsed = await transcribe(args.url, x, mode)
        hyp = normalize_ref(text)
        dist = edit_distance(ref, hyp)
        print(f"[{mode}] CER {dist/max(1,len(ref))*100:.2f}% ({dist}/{len(ref)})  解码耗时 {elapsed:.2f}s  RTF {elapsed/(len(x)/16000):.3f}")
        if hyp != ref:
            print("  识别:", hyp)


if __name__ == "__main__":
    asyncio.run(main())

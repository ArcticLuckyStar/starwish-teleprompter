"""端到端测试：把 WAV 按 80ms 分块通过 WebSocket 送给本地语音服务。"""
import argparse
import asyncio
import json
import time
import wave
from pathlib import Path

import aiohttp
import numpy as np


def read_wav_16k(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        sr = w.getframerate()
        ch = w.getnchannels()
        sw = w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if sw != 2:
        raise ValueError("只支持 16-bit PCM WAV")
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if sr != 16000:
        n = int(round(len(x) * 16000 / sr))
        x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    return x.astype(np.float32)


async def run(url: str, wav: Path, mode: str, realtime: bool, silence_tail: float):
    x = read_wav_16k(wav)
    tail = np.zeros(int(16000 * silence_tail), dtype=np.float32)
    x = np.concatenate([x, tail])
    print(f"audio: {len(x)/16000:.2f}s  mode={mode}  realtime={realtime}", flush=True)
    t0 = time.perf_counter()
    finals: list[dict] = []
    drained = asyncio.Event()
    ready_event = asyncio.Event()
    first_partial_at = None

    async with aiohttp.ClientSession() as session:
        async with session.ws_connect(f"{url}/ws/asr?mode={mode}") as ws:
            async def reader():
                nonlocal first_partial_at
                async for msg in ws:
                    if msg.type != aiohttp.WSMsgType.TEXT:
                        continue
                    data = json.loads(msg.data)
                    typ = data.get("type")
                    if typ == "ready":
                        print("ready:", data.get("engine"), flush=True)
                        ready_event.set()
                    elif typ == "partial":
                        if first_partial_at is None:
                            first_partial_at = time.perf_counter() - t0
                        print(f"  {time.perf_counter()-t0:5.2f}s PARTIAL u{data.get('utterance')}: {data.get('text')}", flush=True)
                    elif typ == "final":
                        finals.append(data)
                        print(f"  {time.perf_counter()-t0:5.2f}s FINAL   [{data.get('engine')}] {data.get('text')}", flush=True)
                    elif typ == "error":
                        print("  ERROR:", data, flush=True)
                    elif typ == "drained":
                        drained.set()
                    elif typ == "replaced":
                        print("  REPLACED", flush=True)

            reader_task = asyncio.create_task(reader())
            await asyncio.wait_for(ready_event.wait(), timeout=5)
            chunk = 1280  # 80ms
            for i in range(0, len(x), chunk):
                piece = x[i:i + chunk]
                await ws.send_bytes(piece.astype("<f4").tobytes())
                if realtime:
                    await asyncio.sleep(0.08)
            await ws.send_json({"type": "finish"})
            try:
                await asyncio.wait_for(drained.wait(), timeout=10)
            except asyncio.TimeoutError:
                print("WARN: drained timeout", flush=True)
            reader_task.cancel()
            try:
                await reader_task
            except asyncio.CancelledError:
                pass
            await ws.close()
    print(f"elapsed: {time.perf_counter()-t0:.2f}s  first partial: {first_partial_at}")
    return finals


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8765")
    ap.add_argument("--wav", default="models/test_wavs/streaming-1.wav")
    ap.add_argument("--mode", default="accurate")
    ap.add_argument("--fast", action="store_true", help="不按真实时间发送")
    ap.add_argument("--silence-tail", type=float, default=1.8)
    args = ap.parse_args()
    await run(args.url, Path(args.wav), args.mode, not args.fast, args.silence_tail)


if __name__ == "__main__":
    asyncio.run(main())

#!/usr/bin/env python3
"""
星愿提词 · 本地语音服务
-----------------------
本机离线语音识别服务：
  * 流式引擎：Sherpa-ONNX Zipformer 中文流式模型，负责低延迟增量识别
  * 精修引擎：Sherpa-ONNX SenseVoice 模型，在停顿/句末对整句重新识别
所有音频只在本机内存中处理，不上传、不落盘。
"""
from __future__ import annotations

import argparse
import asyncio
import io
import json
import logging
import os
import platform
import queue
import signal
import sys
import threading
import time
import webbrowser
import zipfile
from dataclasses import dataclass, field
from xml.etree import ElementTree
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import aiohttp
import numpy as np
from aiohttp import WSMsgType, web

# 桌面版可通过 XINGYUAN_APP_ROOT 指定资源根目录（PyInstaller 解包目录）；普通启动则使用 server.py 所在目录
ROOT = Path(os.environ.get("XINGYUAN_APP_ROOT") or getattr(sys, "_MEIPASS", Path(__file__).resolve().parent)).resolve()
WEB_DIR = ROOT / "web"
MODELS_DIR = ROOT / "models"

SAMPLE_RATE = 16000
CHUNK_SECONDS = 0.08
MAX_UTTERANCE_SECONDS = 24.0
STREAM_THREADS = 2
OFFLINE_THREADS = 2

STREAM_DIR = MODELS_DIR / "streaming-zh"
SENSE_DIR = MODELS_DIR / "sensevoice"

LOG = logging.getLogger("xingyuan")


def setup_logging() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s  %(levelname)-7s %(message)s",
        datefmt="%H:%M:%S",
    )


# ---------------------------------------------------------------------------
# 状态信息
# ---------------------------------------------------------------------------
STATUS: dict[str, Any] = {
    "ok": True,
    "ready": False,
    "loading": True,
    "error": None,
    "engine": "sherpa-onnx",
    "version": None,
    "sampleRate": SAMPLE_RATE,
    "chunkMs": int(CHUNK_SECONDS * 1000),
    "threads": STREAM_THREADS,
    "streaming": {
        "name": "Zipformer 中文流式 · int8",
        "detail": "2025-06-30 · 低延迟增量识别",
        "loaded": False,
    },
    "refine": {
        "name": "SenseVoice 多语种 · int8",
        "detail": "2025-09-09 · 句末高精度精修",
        "loaded": False,
    },
    "loadMs": None,
    "warmupMs": None,
    "warmedAt": None,
    "privacy": "音频只在本机内存中处理，不上传、不保存",
}


# ---------------------------------------------------------------------------
# 语音引擎
# ---------------------------------------------------------------------------
class EngineError(RuntimeError):
    pass


class AsrEngine:
    """封装流式与精修两个识别器。所有调用都由 lock 串行化。"""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.online = None
        self.offline = None
        self.can_refine = False

    # -- 加载 ---------------------------------------------------------------
    def load(self) -> None:
        started = time.perf_counter()
        try:
            import sherpa_onnx
        except Exception as exc:  # pragma: no cover
            raise EngineError(f"无法导入 sherpa-onnx：{exc}") from exc

        STATUS["version"] = getattr(sherpa_onnx, "__version__", None)

        stream_files = {
            "encoder": STREAM_DIR / "encoder.int8.onnx",
            "decoder": STREAM_DIR / "decoder.onnx",
            "joiner": STREAM_DIR / "joiner.int8.onnx",
            "tokens": STREAM_DIR / "tokens.txt",
        }
        missing = [str(p.relative_to(ROOT)) for p in stream_files.values() if not p.exists()]
        if missing:
            raise EngineError(
                "缺少流式语音模型文件：" + "、".join(missing) + "。请运行 python download_models.py 下载模型。"
            )

        LOG.info("正在加载流式模型 Zipformer…")
        self.online = sherpa_onnx.OnlineRecognizer.from_transducer(
            tokens=str(stream_files["tokens"]),
            encoder=str(stream_files["encoder"]),
            decoder=str(stream_files["decoder"]),
            joiner=str(stream_files["joiner"]),
            num_threads=STREAM_THREADS,
            sample_rate=SAMPLE_RATE,
            feature_dim=80,
            decoding_method="greedy_search",
            enable_endpoint_detection=True,
            rule1_min_trailing_silence=2.4,
            rule2_min_trailing_silence=0.9,
            rule3_min_utterance_length=12.0,
        )
        STATUS["streaming"]["loaded"] = True

        sense_files = {
            "model": SENSE_DIR / "model.int8.onnx",
            "tokens": SENSE_DIR / "tokens.txt",
        }
        if all(p.exists() for p in sense_files.values()):
            try:
                LOG.info("正在加载精修模型 SenseVoice…")
                self.offline = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=str(sense_files["model"]),
                    tokens=str(sense_files["tokens"]),
                    num_threads=OFFLINE_THREADS,
                    language="zh",
                    use_itn=True,
                )
                self.can_refine = True
                STATUS["refine"]["loaded"] = True
            except Exception as exc:  # 精修失败不影响流式主流程
                LOG.warning("SenseVoice 加载失败，将仅使用流式引擎：%s", exc)
                STATUS["refine"]["loaded"] = False
                STATUS["refine"]["error"] = str(exc)
        else:
            STATUS["refine"]["loaded"] = False
            STATUS["refine"]["error"] = "未找到 SenseVoice 模型文件，已自动降级为流式单引擎"
            LOG.warning("未找到 SenseVoice 模型，精修引擎关闭")

        # 预热：让首次真实识别不承担初始化开销
        warm = np.zeros(int(SAMPLE_RATE * 0.4), dtype=np.float32)
        t0 = time.perf_counter()
        stream = self.online.create_stream()
        stream.accept_waveform(SAMPLE_RATE, warm)
        stream.accept_waveform(SAMPLE_RATE, np.zeros(int(SAMPLE_RATE * 0.2), dtype=np.float32))
        while self.online.is_ready(stream):
            self.online.decode_stream(stream)
        if self.offline is not None:
            os_ = self.offline.create_stream()
            os_.accept_waveform(SAMPLE_RATE, warm)
            self.offline.decode_stream(os_)
        warm_ms = int((time.perf_counter() - t0) * 1000)

        load_ms = int((time.perf_counter() - started) * 1000)
        STATUS["loadMs"] = load_ms
        STATUS["warmupMs"] = warm_ms
        STATUS["warmedAt"] = time.strftime("%Y-%m-%d %H:%M:%S")
        STATUS["loading"] = False
        STATUS["ready"] = True
        LOG.info("引擎就绪：加载 %d ms，预热 %d ms", load_ms, warm_ms)

    # -- 底层识别（调用方须持锁） ------------------------------------------
    def new_stream(self):
        return self.online.create_stream()

    def decode_stream(self, stream, samples: np.ndarray) -> str:
        stream.accept_waveform(SAMPLE_RATE, samples)
        while self.online.is_ready(stream):
            self.online.decode_stream(stream)
        return self.online.get_result(stream)

    def is_endpoint(self, stream) -> bool:
        try:
            return bool(self.online.is_endpoint(stream))
        except Exception:
            return False

    def refine(self, samples: np.ndarray) -> str:
        if self.offline is None:
            return ""
        stream = self.offline.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        self.offline.decode_stream(stream)
        return (stream.result.text or "").strip()


ENGINE = AsrEngine()


# ---------------------------------------------------------------------------
# 音频工具
# ---------------------------------------------------------------------------
def float32_from_bytes(raw: bytes) -> np.ndarray:
    """浏览器发送小端 Float32 PCM；长度异常时安全忽略。"""
    if not raw or len(raw) % 4 != 0:
        return np.empty(0, dtype=np.float32)
    arr = np.frombuffer(raw, dtype="<f4").astype(np.float32, copy=False)
    if not np.all(np.isfinite(arr)):
        arr = np.nan_to_num(arr, nan=0.0, posinf=1.0, neginf=-1.0)
    return np.clip(arr, -1.0, 1.0)


def normalize_text(text: str) -> str:
    return " ".join((text or "").split())


def is_reasonable_refinement(refined: str, raw: str) -> bool:
    """防止精修引擎在极短/噪声片段上输出空串或严重截断。"""
    a = normalize_text(refined)
    b = normalize_text(raw)
    if not a:
        return False
    if not b:
        return True
    if len(a) < max(1, int(len(b) * 0.35)):
        return False
    return True


# ---------------------------------------------------------------------------
# 单个连接的工作线程
# ---------------------------------------------------------------------------
@dataclass
class SessionContext:
    """一个识别会话的内部状态。"""
    samples: list[np.ndarray] = field(default_factory=list)
    duration: float = 0.0
    stream: Any = None
    utterance_id: int = 1
    last_partial: str = ""
    last_emit_at: float = 0.0
    partial_emits: int = 0
    finals: int = 0


class RecognitionWorker(threading.Thread):
    """消费音频块，驱动识别并把事件投递回 asyncio 事件循环。"""

    def __init__(self, loop: asyncio.AbstractEventLoop, out_queue: asyncio.Queue, mode: str = "accurate"):
        super().__init__(daemon=True, name="asr-worker")
        self.loop = loop
        self.out_queue = out_queue
        self.in_queue: queue.Queue = queue.Queue()
        self.mode = "accurate" if mode != "fast" else "fast"
        self.stop_event = threading.Event()
        self.ctx = SessionContext()
        self._started_decoder = False

    # -- 线程间投递 ---------------------------------------------------------
    def _emit(self, payload: dict) -> None:
        self.loop.call_soon_threadsafe(self.out_queue.put_nowait, payload)

    def submit(self, kind: str, data: Any = None) -> None:
        self.in_queue.put((kind, data))

    def stop(self) -> None:
        self.stop_event.set()
        self.in_queue.put(("stop", None))

    # -- 线程主体 -----------------------------------------------------------
    def run(self) -> None:
        try:
            with ENGINE.lock:
                self.ctx.stream = ENGINE.new_stream()
            self._emit({"type": "stage", "stage": "listening", "mode": self.mode})
        except Exception as exc:
            self._emit({"type": "error", "code": "engine", "message": f"识别引擎启动失败：{exc}"})
            return

        while not self.stop_event.is_set():
            try:
                kind, data = self.in_queue.get(timeout=0.2)
            except queue.Empty:
                continue

            if kind == "stop":
                break
            if kind == "config":
                new_mode = "accurate" if data != "fast" else "fast"
                if new_mode != self.mode:
                    self.mode = new_mode
                    self._emit({"type": "stage", "stage": "config", "mode": self.mode})
                continue
            if kind == "reset":
                self._reset_utterance()
                self._emit({"type": "reset", "utterance": self.ctx.utterance_id})
                continue
            if kind == "finish":
                self._finish()
                self._emit({"type": "drained"})
                continue
            if kind == "audio":
                try:
                    self._on_audio(data)
                except Exception as exc:
                    LOG.exception("识别音频失败")
                    self._emit({"type": "error", "code": "decode", "message": f"识别音频时出错：{exc}"})

    # -- 内部工具 -----------------------------------------------------------
    def _reset_utterance(self) -> None:
        with ENGINE.lock:
            self.ctx.stream = ENGINE.new_stream()
        self.ctx.samples = []
        self.ctx.duration = 0.0
        self.ctx.last_partial = ""
        self.ctx.utterance_id += 1

    def _on_audio(self, arr: np.ndarray) -> None:
        if arr.size == 0:
            return
        ctx = self.ctx
        ctx.samples.append(arr.copy())
        ctx.duration += len(arr) / SAMPLE_RATE

        with ENGINE.lock:
            text = normalize_text(ENGINE.decode_stream(ctx.stream, arr))
            endpoint = ENGINE.is_endpoint(ctx.stream)

        now = time.monotonic()
        if text and text != ctx.last_partial:
            # 限制增量发送频率（约 60ms），避免极短片段刷屏
            if (now - ctx.last_emit_at) >= 0.055 or endpoint:
                ctx.last_partial = text
                ctx.last_emit_at = now
                ctx.partial_emits += 1
                self._emit({
                    "type": "partial",
                    "utterance": ctx.utterance_id,
                    "text": text,
                    "t": time.time(),
                })

        # 超长不换气时也强制收句，避免显存/内存无限增长
        if ctx.duration >= MAX_UTTERANCE_SECONDS and not endpoint:
            endpoint = True

        if endpoint:
            self._finalize_current(text)

    def _finalize_current(self, stream_text: str) -> None:
        ctx = self.ctx
        raw_text = normalize_text(stream_text)
        if not raw_text:
            self._reset_utterance()
            return

        audio = np.concatenate(ctx.samples) if ctx.samples else np.empty(0, dtype=np.float32)
        # 去掉过长的头尾空白以加速精修（识别本身不受影响）
        refined = ""
        engine_used = "streaming"
        refine_ms = 0
        if self.mode == "accurate" and ENGINE.can_refine and len(audio) >= int(SAMPLE_RATE * 0.25):
            t0 = time.perf_counter()
            try:
                with ENGINE.lock:
                    refined = normalize_text(ENGINE.refine(audio))
                refine_ms = int((time.perf_counter() - t0) * 1000)
            except Exception as exc:
                LOG.warning("精修失败，回退流式结果：%s", exc)
                refined = ""
        if refined and is_reasonable_refinement(refined, raw_text):
            final_text = refined
            engine_used = "sensevoice"
        else:
            final_text = raw_text

        ctx.finals += 1
        self._emit({
            "type": "final",
            "utterance": ctx.utterance_id,
            "text": final_text,
            "rawText": raw_text,
            "engine": engine_used,
            "refineMs": refine_ms,
            "t": time.time(),
        })
        self._reset_utterance()

    def _finish(self) -> None:
        """收尾：把当前未结束的句子补静音并输出最终结果。"""
        ctx = self.ctx
        if not ctx.stream:
            return
        tail = np.zeros(int(SAMPLE_RATE * 0.6), dtype=np.float32)
        try:
            ctx.samples.append(tail)
            ctx.duration += len(tail) / SAMPLE_RATE
            with ENGINE.lock:
                text = normalize_text(ENGINE.decode_stream(ctx.stream, tail))
                endpoint = ENGINE.is_endpoint(ctx.stream)
            if text:
                if text != ctx.last_partial:
                    self._emit({"type": "partial", "utterance": ctx.utterance_id, "text": text, "t": time.time()})
                self._finalize_current(text)
            elif endpoint and ctx.last_partial:
                self._finalize_current(ctx.last_partial)
            else:
                self._reset_utterance()
        except Exception as exc:
            LOG.warning("收尾识别失败：%s", exc)
            self._emit({"type": "error", "code": "finish", "message": f"收尾识别失败：{exc}"})


# ---------------------------------------------------------------------------
# WebSocket 连接管理
# ---------------------------------------------------------------------------
class ConnectionHub:
    """同一时刻只保留一个活动识别会话，新会话会礼貌地替换旧会话。"""

    def __init__(self) -> None:
        self.active: "ClientConnection | None" = None

    async def attach(self, conn: "ClientConnection") -> None:
        old = self.active
        self.active = conn
        if old is not None and old is not conn:
            await old.replace()

    def detach(self, conn: "ClientConnection") -> None:
        if self.active is conn:
            self.active = None


class ClientConnection:
    def __init__(self, ws: web.WebSocketResponse, mode: str):
        self.ws = ws
        self.mode = "accurate" if mode != "fast" else "fast"
        self.loop = asyncio.get_running_loop()
        self.out: asyncio.Queue = asyncio.Queue(maxsize=512)
        self.worker = RecognitionWorker(self.loop, self.out, self.mode)
        self.sender_task: asyncio.Task | None = None
        self.closed = False

    async def start(self) -> None:
        self.worker.start()
        self.sender_task = asyncio.create_task(self._sender())

    async def replace(self) -> None:
        try:
            await self.ws.send_json({"type": "replaced", "message": "另一个提词窗口开始了新的语音会话，本窗口的语音跟随已停止。"})
        except Exception:
            pass
        await self.close()
        try:
            await self.ws.close(code=4001, message=b"replaced")
        except Exception:
            pass

    async def _sender(self) -> None:
        try:
            while not self.closed:
                payload = await self.out.get()
                if payload is None:
                    break
                await self.ws.send_json(payload)
        except (ConnectionResetError, asyncio.CancelledError):
            pass
        except Exception as exc:
            LOG.debug("发送失败：%s", exc)

    async def on_text(self, data: dict) -> None:
        kind = data.get("type")
        if kind == "config":
            self.mode = "accurate" if data.get("mode") != "fast" else "fast"
            self.worker.submit("config", self.mode)
        elif kind == "reset":
            self.worker.submit("reset")
        elif kind == "finish":
            self.worker.submit("finish")
        elif kind == "ping":
            await self.ws.send_json({"type": "pong", "t": time.time()})

    def on_audio(self, raw: bytes) -> None:
        arr = float32_from_bytes(raw)
        if arr.size:
            self.worker.submit("audio", arr)

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        self.worker.stop()
        if self.sender_task:
            self.sender_task.cancel()
        try:
            await self.out.put(None)
        except Exception:
            pass


HUB = ConnectionHub()


# ---------------------------------------------------------------------------
# HTTP 处理
# ---------------------------------------------------------------------------
def is_local_origin(origin: str | None) -> bool:
    if not origin:
        return True
    try:
        parsed = urlparse(origin)
    except Exception:
        return False
    return parsed.scheme in ("http", "https") and parsed.hostname in ("127.0.0.1", "localhost", "::1")


async def index_handler(request: web.Request) -> web.StreamResponse:
    return web.FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-cache"})


async def status_handler(request: web.Request) -> web.Response:
    return web.json_response(STATUS)


def decode_text_file(data: bytes) -> str:
    for encoding in ("utf-8-sig", "gb18030", "utf-16"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def extract_docx_text(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        xml = archive.read("word/document.xml")
    root = ElementTree.fromstring(xml)
    namespace = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    paragraphs = []
    for paragraph in root.iter(f"{namespace}p"):
        pieces = []
        for node in paragraph.iter():
            tag = node.tag.rsplit("}", 1)[-1]
            if tag == "t" and node.text:
                pieces.append(node.text)
            elif tag == "tab":
                pieces.append("\t")
            elif tag in ("br", "cr"):
                pieces.append("\n")
        line = "".join(pieces).strip()
        if line:
            paragraphs.append(line)
    return "\n\n".join(paragraphs)


async def import_script_handler(request: web.Request) -> web.Response:
    if not is_local_origin(request.headers.get("Origin")):
        raise web.HTTPForbidden(text="仅允许本机页面导入稿件")
    try:
        reader = await request.multipart()
        part = await reader.next()
        if part is None or not getattr(part, "filename", None):
            raise web.HTTPBadRequest(text="没有收到文件")
        filename = str(part.filename or "").strip()
        suffix = Path(filename).suffix.lower()
        if suffix not in (".txt", ".md", ".markdown", ".docx"):
            raise web.HTTPBadRequest(text="暂只支持 .txt、.md、.markdown、.docx 文件")
        data = await part.read(decode=False)
        if len(data) > 10 * 1024 * 1024:
            raise web.HTTPRequestEntityTooLarge(max_size=10 * 1024 * 1024, actual_size=len(data))
        if suffix == ".docx":
            try:
                text = extract_docx_text(data)
            except (zipfile.BadZipFile, KeyError, ElementTree.ParseError) as exc:
                raise web.HTTPBadRequest(text=f"Word 文件读取失败：{exc}") from exc
        else:
            text = decode_text_file(data)
        text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
        if not text:
            raise web.HTTPBadRequest(text="文件里没有可导入的文字")
        return web.json_response({
            "ok": True,
            "title": Path(filename).stem.strip()[:60] or "导入文稿",
            "text": text,
        })
    except web.HTTPException:
        raise
    except Exception as exc:
        LOG.exception("导入稿件失败")
        raise web.HTTPBadRequest(text=f"导入失败：{exc}") from exc


async def asr_ws_handler(request: web.Request) -> web.WebSocketResponse:
    origin = request.headers.get("Origin")
    if not is_local_origin(origin):
        raise web.HTTPForbidden(text="仅允许来自本机页面的语音连接")

    if not STATUS["ready"]:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        await ws.send_json({
            "type": "error",
            "code": "not_ready" if STATUS["loading"] else "engine_unavailable",
            "message": "语音引擎尚未就绪" if STATUS["loading"] else (STATUS.get("error") or "语音引擎不可用"),
        })
        await ws.close()
        return ws

    mode = request.query.get("mode", "accurate")
    ws = web.WebSocketResponse(heartbeat=20.0, max_msg_size=2 * 1024 * 1024)
    await ws.prepare(request)
    conn = ClientConnection(ws, mode)
    await HUB.attach(conn)
    await conn.start()
    await ws.send_json({
        "type": "ready",
        "engine": {
            "streaming": STATUS["streaming"]["name"],
            "refine": STATUS["refine"]["name"] if STATUS["refine"].get("loaded") else None,
            "sampleRate": SAMPLE_RATE,
            "threads": STREAM_THREADS,
            "version": STATUS.get("version"),
        },
        "mode": conn.mode,
    })
    LOG.info("语音会话开始（模式：%s）", conn.mode)

    try:
        async for msg in ws:
            if msg.type == WSMsgType.BINARY:
                conn.on_audio(msg.data)
            elif msg.type == WSMsgType.TEXT:
                try:
                    data = json.loads(msg.data)
                except json.JSONDecodeError:
                    continue
                if isinstance(data, dict):
                    await conn.on_text(data)
            elif msg.type == WSMsgType.ERROR:
                LOG.warning("WebSocket 错误：%s", ws.exception())
                break
    finally:
        await conn.close()
        HUB.detach(conn)
        LOG.info("语音会话结束")

    return ws


# ---------------------------------------------------------------------------
# 静态资源安全响应头
# ---------------------------------------------------------------------------
@web.middleware
async def security_middleware(request: web.Request, handler):
    response = await handler(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if not request.path.startswith("/ws/"):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; "
            "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
            "font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; "
            "connect-src 'self' ws: wss:; frame-src 'self'",
        )
    return response


def build_app() -> web.Application:
    app = web.Application(middlewares=[security_middleware], client_max_size=12 * 1024 * 1024)
    app.router.add_get("/", index_handler)
    app.router.add_get("/api/status", status_handler)
    app.router.add_post("/api/import_script", import_script_handler)
    app.router.add_get("/ws/asr", asr_ws_handler)
    app.router.add_static("/static/", WEB_DIR / "static", show_index=False, append_version=True)
    return app


# ---------------------------------------------------------------------------
# 启动逻辑
# ---------------------------------------------------------------------------
def load_engine_background() -> None:
    def _load() -> None:
        try:
            ENGINE.load()
        except Exception as exc:
            LOG.error("语音引擎加载失败：%s", exc)
            STATUS["loading"] = False
            STATUS["ready"] = False
            STATUS["error"] = str(exc)

    threading.Thread(target=_load, daemon=True, name="engine-loader").start()


def _local_url(host: str, port: int) -> str:
    display_host = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    return f"http://{display_host}:{port}/"


async def probe_existing_service(host: str, port: int) -> bool:
    """检查端口上是否已经运行着星愿提词服务，避免重复启动或误报端口占用。"""
    probe_host = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    try:
        timeout = aiohttp.ClientTimeout(total=0.45)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(f"http://{probe_host}:{port}/api/status") as response:
                if response.status != 200:
                    return False
                data = await response.json(content_type=None)
                return isinstance(data, dict) and data.get("ok") is True and data.get("engine") == "sherpa-onnx"
    except Exception:
        return False


def open_browser_later(url: str, enabled: bool) -> None:
    if not enabled:
        return
    try:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    except Exception as exc:
        LOG.warning("无法自动打开浏览器：%s（请手动访问 %s）", exc, url)


async def run_server(args: argparse.Namespace) -> None:
    should_open = bool(args.open and not args.no_open)
    LOG.info("Python 运行时：%s（%s）", sys.executable, platform.python_version())

    app = build_app()
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()

    bound_port = None
    last_error: Exception | None = None
    for candidate in range(args.port, min(args.port + 20, 65536)):
        site = web.TCPSite(runner, args.host, candidate)
        try:
            await site.start()
            bound_port = candidate
            break
        except OSError as exc:
            last_error = exc
            # 端口被占用时，先确认是不是已经有一套星愿提词在运行（重复双击启动的情况）
            if await probe_existing_service(args.host, candidate):
                await runner.cleanup()
                url = _local_url(args.host, candidate)
                LOG.info("检测到已有星愿提词服务正在运行：%s（直接复用，不会重复加载模型）", url)
                open_browser_later(url, should_open)
                return
            if candidate == args.port:
                LOG.warning("端口 %s 被其它程序占用，自动尝试后续端口…", candidate)
    if bound_port is None:
        LOG.error("无法监听 %s:%s 起的 20 个端口：%s", args.host, args.port, last_error)
        await runner.cleanup()
        raise SystemExit(1)

    url = _local_url(args.host, bound_port)
    LOG.info("星愿提词已启动：%s", url)
    LOG.info("所有语音识别都在本机完成，音频不会离开这台电脑。")
    LOG.info("使用期间请保持本窗口开启；按 Ctrl+C 或关闭窗口即可停止。")
    load_engine_background()
    open_browser_later(url, should_open)

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except (NotImplementedError, RuntimeError):
            pass

    try:
        await stop_event.wait()
    except asyncio.CancelledError:
        pass
    finally:
        LOG.info("正在关闭…")
        await runner.cleanup()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="星愿提词 · 本地语音服务")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认仅本机 127.0.0.1）")
    parser.add_argument("--port", type=int, default=8765, help="首选端口（默认 8765；被占用时自动尝试后续端口）")
    parser.add_argument("--open", action="store_true", help="启动后用默认浏览器打开页面")
    parser.add_argument("--no-open", action="store_true", help="即使传入 --open 也不打开浏览器（测试用）")
    return parser.parse_args()


def main() -> None:
    setup_logging()
    args = parse_args()
    try:
        asyncio.run(run_server(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

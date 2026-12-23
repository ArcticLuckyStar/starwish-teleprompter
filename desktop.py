#!/usr/bin/env python3
"""
星愿提词 · 桌面版入口
-----------------------
用原生窗口（Microsoft Edge WebView2，经 pywebview）承载提词界面；
本地语音服务（aiohttp + sherpa-onnx）运行在同一进程的后台线程里。
没有命令行窗口，不打开浏览器。Python 运行时、模型与依赖随应用分发；
WebView2 使用系统安装的运行时，首次启动会检测，缺失时给出官方下载入口。

开发运行：  python desktop.py
打包运行：  PyInstaller --windowed --onedir 产物（星愿提词.exe）
"""
from __future__ import annotations

import ctypes
import json
import logging
import os
import sys
import threading
import time
import webbrowser
from logging.handlers import RotatingFileHandler
from pathlib import Path
from urllib.parse import urlparse

from tray import TrayIcon

APP_NAME = "星愿提词"
APP_EN_NAME = "Starwish Teleprompter"
APP_VERSION = "V3.5 Release"
APP_BUILD = "Build 18"
APP_AUTHOR = "北极幸运星 Arctic Lucky Star"
APP_BILIBILI = "https://space.bilibili.com/362493716"
APP_MODEL = "DeepSeek V4.1 Flash 1017+1214"
APP_ID = "Xingyuan.StarwishTeleprompter.Desktop.3"
MUTEX_NAME = os.environ.get("XINGYUAN_MUTEX_NAME") or "Local\\XingyuanTeleprompterDesktop_v3"
DEFAULT_W, DEFAULT_H = 1360, 880
MIN_W, MIN_H = 1120, 720
PREFERRED_PORT = 8765
WEBVIEW2_DOWNLOAD_URL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
WEBVIEW2_CLIENT_KEYS = (
    "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",  # WebView2 Runtime
    "{2CD8A007-E189-409D-A2C8-9AF4EF3C72AA}",  # Beta
    "{0D50BFEC-CD6A-4F9A-964C-C7416E3ACB10}",  # Developer
    "{65C35B14-6C1D-4122-AC46-7148CC9D6497}",  # Canary
)

# Win32 常量
SW_SHOW = 5
SW_MINIMIZE = 6
SW_RESTORE = 9
SW_MAXIMIZE = 3
VK_LBUTTON = 0x01
SWP_NOSIZE = 0x0001
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
CREATE_NO_WINDOW = 0x08000000
ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002


def app_root() -> Path:
    """资源根目录：开发时是项目根，PyInstaller 冻结后是 _internal（sys._MEIPASS）。"""
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent)).resolve()
    return Path(__file__).resolve().parent


APP_ROOT = app_root()
os.environ["XINGYUAN_APP_ROOT"] = str(APP_ROOT)
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))


def _base_dir(env_name: str) -> Path:
    raw = os.environ.get(env_name)
    if raw:
        return Path(raw)
    if env_name == "APPDATA":
        return Path.home() / "AppData" / "Roaming"
    return Path.home() / "AppData" / "Local"


CONFIG_DIR = _base_dir("APPDATA") / "Xingyuan"
LOCAL_DIR = _base_dir("LOCALAPPDATA") / "Xingyuan"
LOG_DIR = LOCAL_DIR / "logs"
WEBVIEW_DIR = LOCAL_DIR / "WebView2"
GEOMETRY_FILE = CONFIG_DIR / "window.json"
USERDATA_FILE = CONFIG_DIR / "userdata.json"
PREFERENCES_FILE = CONFIG_DIR / "preferences.json"

log = logging.getLogger("xingyuan.desktop")
_icon_handles: list[int] = []
_icon_applied = False
_mutex_handle = None
_file_write_lock = threading.RLock()


def atomic_write_text(path: Path, text: str) -> None:
    """原子写入 UTF-8 文本，避免多个设置同步同时使用同一个 .tmp 文件。"""
    with _file_write_lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        try:
            tmp.write_text(text, encoding="utf-8")
            last_error = None
            for _ in range(8):
                try:
                    tmp.replace(path)
                    return
                except PermissionError as exc:
                    last_error = exc
                    time.sleep(0.04)
            if last_error is not None:
                raise last_error
        finally:
            try:
                tmp.unlink(missing_ok=True)
            except Exception:
                pass


# ---------------------------------------------------------------------------
# 日志
# ---------------------------------------------------------------------------
def setup_logging() -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s  %(levelname)-7s %(name)s: %(message)s", "%Y-%m-%d %H:%M:%S")
    handler = RotatingFileHandler(LOG_DIR / "app.log", maxBytes=1_000_000, backupCount=2, encoding="utf-8")
    handler.setFormatter(fmt)
    root.addHandler(handler)
    # 仅开发模式（有控制台）时同步输出
    if sys.stderr is not None and not getattr(sys, "frozen", False):
        stream = logging.StreamHandler()
        stream.setFormatter(fmt)
        root.addHandler(stream)
    logging.getLogger("pywebview").setLevel(logging.WARNING)


# ---------------------------------------------------------------------------
# Win32 辅助
# ---------------------------------------------------------------------------
class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


class RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long), ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)

user32.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
user32.FindWindowW.restype = ctypes.c_void_p
user32.ShowWindow.argtypes = [ctypes.c_void_p, ctypes.c_int]
user32.IsIconic.argtypes = [ctypes.c_void_p]
user32.IsIconic.restype = ctypes.c_bool
user32.IsZoomed.argtypes = [ctypes.c_void_p]
user32.IsZoomed.restype = ctypes.c_bool
user32.SetForegroundWindow.argtypes = [ctypes.c_void_p]
user32.MessageBoxW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint]
user32.LoadImageW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
user32.LoadImageW.restype = ctypes.c_void_p
user32.SendMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t]
user32.SendMessageW.restype = ctypes.c_ssize_t
user32.GetSystemMetrics.argtypes = [ctypes.c_int]
user32.GetSystemMetrics.restype = ctypes.c_int
user32.GetWindowRect.argtypes = [ctypes.c_void_p, ctypes.POINTER(RECT)]
user32.GetWindowRect.restype = ctypes.c_bool
user32.GetCursorPos.argtypes = [ctypes.POINTER(POINT)]
user32.GetCursorPos.restype = ctypes.c_bool
user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
user32.GetAsyncKeyState.restype = ctypes.c_short
user32.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
user32.SetWindowPos.restype = ctypes.c_bool
kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
kernel32.CreateMutexW.restype = ctypes.c_void_p
kernel32.SetThreadExecutionState.argtypes = [ctypes.c_uint]
kernel32.SetThreadExecutionState.restype = ctypes.c_uint


def get_dpi_scale(hwnd) -> float:
    try:
        get_dpi = getattr(user32, "GetDpiForWindow", None)
        if get_dpi is not None:
            get_dpi.argtypes = [ctypes.c_void_p]
            get_dpi.restype = ctypes.c_uint
            dpi = get_dpi(hwnd)
            if dpi:
                return dpi / 96.0
    except Exception:
        pass
    return 1.0


def message_box(text: str, title: str = APP_NAME, flags: int = 0x40) -> None:
    """无终端环境下的错误提示（MB_ICONINFORMATION 默认，0x10 为错误图标）。"""
    try:
        user32.MessageBoxW(None, text, title, flags)
    except Exception:
        pass


def _version_tuple(value: str) -> tuple[int, ...] | None:
    try:
        parts = [int(part) for part in str(value or "").strip().split(".")]
        return tuple(parts) if parts else None
    except Exception:
        return None


def detect_system_webview2() -> tuple[str, str] | None:
    """检测系统安装的 Edge WebView2 Runtime，返回 (版本, 来源)；未检测到返回 None。"""
    try:
        import winreg
    except Exception:
        return None

    minimum = (86, 0, 622, 0)
    for key_type in ("HKEY_CURRENT_USER", "HKEY_LOCAL_MACHINE"):
        for client_key in WEBVIEW2_CLIENT_KEYS:
            for path in (
                rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{client_key}",
                rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{client_key}",
            ):
                try:
                    with winreg.OpenKey(getattr(winreg, key_type), path) as key:
                        version, _ = winreg.QueryValueEx(key, "pv")
                    version = str(version or "").strip()
                    parsed = _version_tuple(version)
                    if parsed and parsed >= minimum:
                        return version, f"{key_type}:{path}"
                except Exception:
                    continue
    return None


def show_webview2_missing_dialog() -> bool:
    """提示缺少 WebView2，并给出打开微软官方通用下载链接的选择。"""
    content = (
        "星愿提词需要 Microsoft Edge WebView2 才能显示软件界面。\n\n"
        "这台电脑没有检测到 WebView2 运行环境。\n\n"
        "点击「是」：打开微软官方通用下载链接（Evergreen Bootstrapper，\n"
        "会自动选择适合本机的版本）。安装完成后，请重新启动星愿提词。\n\n"
        "点击「否」：退出星愿提词。\n\n"
        "如果电脑处于公司网络，无法访问微软下载，请联系管理员安装\n"
        "Microsoft Edge WebView2 Runtime。\n\n"
        f"官方下载链接：{WEBVIEW2_DOWNLOAD_URL}"
    )
    try:
        chosen = user32.MessageBoxW(
            None,
            content,
            APP_NAME,
            0x00000004 | 0x00000030 | 0x00010000,  # MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND
        )
    except Exception:
        log.exception("显示 WebView2 缺失提示失败")
        chosen = 7
    if chosen == 6:  # IDYES
        try:
            webbrowser.open(WEBVIEW2_DOWNLOAD_URL)
            log.info("已打开 WebView2 官方下载链接：%s", WEBVIEW2_DOWNLOAD_URL)
        except Exception:
            log.exception("打开 WebView2 下载链接失败")
        return True
    return False


def acquire_single_instance() -> bool:
    """返回 True 表示本进程是唯一实例；False 表示已有实例在运行（并尝试激活它）。"""
    global _mutex_handle
    kernel32.SetLastError(0)
    handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    already = ctypes.get_last_error() == 183  # ERROR_ALREADY_EXISTS
    _mutex_handle = handle
    if not already:
        return True

    hwnd = user32.FindWindowW(None, APP_NAME)
    if hwnd:
        try:
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, SW_RESTORE)
            else:
                user32.ShowWindow(hwnd, SW_SHOW)
            user32.SetForegroundWindow(hwnd)
        except Exception:
            pass
    else:
        message_box("星愿提词已经在运行中啦。\n请稍等片刻，或切换到任务栏里已经打开的窗口。", APP_NAME, 0x40)
    return False


def set_app_user_model_id() -> None:
    try:
        shell32.SetCurrentProcessExplicitAppUserModelID.argtypes = [ctypes.c_wchar_p]
        shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
    except Exception:
        pass


def apply_window_icon() -> None:
    global _icon_applied
    if _icon_applied:
        return
    ico = APP_ROOT / "assets" / "app.ico"
    if not ico.exists():
        return
    try:
        hwnd = user32.FindWindowW(None, APP_NAME)
        if not hwnd:
            return
        IMAGE_ICON, LR_LOADFROMFILE, LR_DEFAULTSIZE = 1, 0x10, 0x40
        hicon = user32.LoadImageW(None, str(ico), IMAGE_ICON, 0, 0, LR_LOADFROMFILE | LR_DEFAULTSIZE)
        if hicon:
            _icon_handles.append(hicon)
            user32.SendMessageW(hwnd, 0x0080, 0, hicon)  # WM_SETICON, ICON_SMALL
            user32.SendMessageW(hwnd, 0x0080, 1, hicon)  # WM_SETICON, ICON_BIG
            _icon_applied = True
            log.info("已设置窗口图标")
    except Exception:
        log.exception("设置窗口图标失败")


# ---------------------------------------------------------------------------
# 首选项与窗口位置 / 尺寸记忆
# ---------------------------------------------------------------------------
def load_preferences() -> dict:
    try:
        data = json.loads(PREFERENCES_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_preferences(data: dict) -> bool:
    try:
        with _file_write_lock:
            current = load_preferences()
            if isinstance(data, dict):
                current.update(data)
            atomic_write_text(PREFERENCES_FILE, json.dumps(current, ensure_ascii=False))
        return True
    except Exception:
        log.exception("保存首选项失败")
        return False


def load_geometry() -> dict | None:
    try:
        data = json.loads(GEOMETRY_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and all(isinstance(data.get(k), int) for k in ("x", "y", "width", "height")):
            return data
    except Exception:
        pass
    return None


def choose_geometry() -> tuple[int, int, int, int]:
    sw = user32.GetSystemMetrics(0) or 1920
    sh = user32.GetSystemMetrics(1) or 1080
    vx, vy = user32.GetSystemMetrics(76), user32.GetSystemMetrics(77)
    vw, vh = user32.GetSystemMetrics(78) or sw, user32.GetSystemMetrics(79) or sh
    max_w = max(MIN_W, sw - 40)
    max_h = max(MIN_H, sh - 70)
    saved = load_geometry()
    if saved:
        w = min(max(saved["width"], MIN_W), max_w)
        h = min(max(saved["height"], MIN_H), max_h)
        x, y = saved["x"], saved["y"]
        visible_x = min(x + w, vx + vw) - max(x, vx)
        visible_y = min(y + h, vy + vh) - max(y, vy)
        sane = visible_x >= 240 and visible_y >= 120 and abs(x) < 20000 and abs(y) < 20000
        if sane and not (w >= sw - 10 and h >= sh - 10):
            return w, h, x, y
    w = min(DEFAULT_W, max_w)
    h = min(DEFAULT_H, max_h)
    x = max(0, (sw - w) // 2)
    y = max(0, (sh - h) // 2 - 18)
    return w, h, x, y


def save_geometry(window, blocked: bool = False) -> None:
    try:
        if window is None or blocked:
            return
        # 直接读取 Win32 窗口矩形并换算为逻辑像素，避免无边框窗口在 pywebview
        # 内部尺寸与客户区尺寸之间的偏差导致每次启动窗口都缩小一圈。
        hwnd = user32.FindWindowW(None, APP_NAME)
        if hwnd:
            rect = RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            scale = get_dpi_scale(hwnd) or 1.0
            w = int(round((rect.right - rect.left) / scale))
            h = int(round((rect.bottom - rect.top) / scale))
            x = int(round(rect.left / scale))
            y = int(round(rect.top / scale))
        else:
            w, h = int(window.width), int(window.height)
            x, y = int(window.x), int(window.y)
        if w < MIN_W - 80 or h < MIN_H - 80:
            return  # 最小化时的异常尺寸
        atomic_write_text(
            GEOMETRY_FILE,
            json.dumps({"width": w, "height": h, "x": x, "y": y}, ensure_ascii=False),
        )
    except Exception:
        log.exception("保存窗口位置失败")


def apply_exact_geometry(hwnd, width: int, height: int, x: int, y: int) -> bool:
    """在无边框窗口显示后按目标逻辑尺寸精确设置物理矩形。

    pywebview 先按带边框窗口设置 Size，再切换为 FormBorderStyle.None，
    这会让无边框窗口实际尺寸比请求值小一圈（100% DPI 下约 13x35px）。
    这里用 SetWindowPos 校正，保证记住的窗口大小原样恢复。
    """
    try:
        scale = get_dpi_scale(hwnd) or 1.0
        ok = user32.SetWindowPos(
            hwnd, None,
            int(round(x * scale)), int(round(y * scale)),
            int(round(width * scale)), int(round(height * scale)),
            SWP_NOZORDER | SWP_NOACTIVATE,
        )
        return bool(ok)
    except Exception:
        log.exception("校正窗口几何失败")
        return False


class KeepAwakeManager:
    """在软件运行期间阻止 Windows 熄屏、进入睡眠或启动屏保。

    SetThreadExecutionState 的 ES_CONTINUOUS 状态绑定在线程上，因此用一个
    常驻后台线程设置并保持该状态；关闭软件或用户关闭选项时恢复正常策略。
    """

    WAKE_FLAGS = ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED

    def __init__(self) -> None:
        self._enabled = False
        self._applied = False
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, name="xingyuan-keep-awake", daemon=True)
        self._thread.start()

    def set_enabled(self, enabled: bool) -> None:
        self._enabled = bool(enabled)
        self._wake.set()

    def is_enabled(self) -> bool:
        return self._enabled

    def _run(self) -> None:
        try:
            while not self._stop.is_set():
                if self._enabled != self._applied:
                    if self._enabled:
                        result = kernel32.SetThreadExecutionState(self.WAKE_FLAGS)
                        self._applied = True
                        log.info("已阻止系统熄屏 / 休眠 / 屏保（SetThreadExecutionState=%s）", result)
                    else:
                        kernel32.SetThreadExecutionState(ES_CONTINUOUS)
                        self._applied = False
                        log.info("已恢复系统电源与屏保策略")
                self._wake.wait(20)
                self._wake.clear()
        except Exception:
            log.exception("保持系统唤醒失败")
        finally:
            try:
                kernel32.SetThreadExecutionState(ES_CONTINUOUS)
            except Exception:
                pass

    def shutdown(self) -> None:
        self._enabled = False
        self._stop.set()
        self._wake.set()
        thread = self._thread
        if thread and thread.is_alive():
            thread.join(timeout=2.0)
        self._thread = None


# ---------------------------------------------------------------------------
# 本地服务（后台线程）
# ---------------------------------------------------------------------------
class EmbeddedBackend(threading.Thread):
    """在后台线程里运行 aiohttp 服务，端口从 8765 起自动寻找空闲端口。"""

    def __init__(self, preferred_port: int = PREFERRED_PORT):
        super().__init__(daemon=True, name="xingyuan-backend")
        self.preferred_port = preferred_port
        self.port: int | None = None
        self.error: str | None = None
        self.ready = threading.Event()
        self.loop = None
        self.stop_event = None
        self.runner = None

    def run(self) -> None:
        import asyncio

        loop = asyncio.new_event_loop()
        self.loop = loop
        asyncio.set_event_loop(loop)
        try:
            loop.run_until_complete(self._serve())
        except Exception as exc:
            self.error = str(exc)
            log.exception("本地服务运行失败")
            self.ready.set()
        finally:
            try:
                loop.close()
            except Exception:
                pass

    async def _serve(self) -> None:
        import asyncio

        import server as backend
        from aiohttp import web

        app = backend.build_app()
        self.runner = web.AppRunner(app, access_log=None, handle_signals=False)
        await self.runner.setup()
        bound = None
        last_error = None
        for port in range(self.preferred_port, min(self.preferred_port + 40, 65536)):
            site = web.TCPSite(self.runner, "127.0.0.1", port, reuse_address=False)
            try:
                await site.start()
                bound = port
                break
            except OSError as exc:
                last_error = exc
                continue
        if bound is None:
            raise RuntimeError(f"无法找到可用端口：{last_error}")
        self.port = bound
        log.info("本地服务已绑定：http://127.0.0.1:%s/（资源目录 %s）", bound, backend.ROOT)
        self.ready.set()
        backend.load_engine_background()
        self.stop_event = asyncio.Event()
        await self.stop_event.wait()
        log.info("本地服务正在停止…")
        await self.runner.cleanup()

    def stop(self) -> None:
        try:
            if self.loop is not None and self.stop_event is not None and self.loop.is_running():
                self.loop.call_soon_threadsafe(self.stop_event.set)
        except Exception:
            pass


# ---------------------------------------------------------------------------
# 暴露给页面的原生能力
# ---------------------------------------------------------------------------
class DesktopApi:
    """js_api 暴露给页面的方法。注意：所有窗口引用必须使用下划线私有属性，
    否则 pywebview 会递归序列化窗口的 .NET 对象图，产生大量日志并拖慢启动。"""

    def __init__(self) -> None:
        self._window = None
        self._fullscreen = False
        self._remember_window = True
        self._keep_awake = True
        self._keep_awake_manager: KeepAwakeManager | None = None
        self._close_action = "tray"
        self._tray: TrayIcon | None = None
        self._quitting = False

    def _hwnd(self):
        try:
            return user32.FindWindowW(None, APP_NAME)
        except Exception:
            return None

    def set_fullscreen(self, value) -> bool:
        want = bool(value)
        if self._window is None:
            return False
        try:
            if want != self._fullscreen:
                self._window.toggle_fullscreen()
                self._fullscreen = want
            return self._fullscreen
        except Exception:
            log.exception("切换全屏失败")
            return self._fullscreen

    def is_fullscreen(self) -> bool:
        return self._fullscreen

    def is_maximized(self) -> bool:
        hwnd = self._hwnd()
        return bool(hwnd and user32.IsZoomed(hwnd))

    def toggle_maximize(self) -> bool:
        hwnd = self._hwnd()
        if not hwnd:
            return False
        try:
            if user32.IsZoomed(hwnd):
                user32.ShowWindow(hwnd, SW_RESTORE)
            else:
                user32.ShowWindow(hwnd, SW_MAXIMIZE)
            time.sleep(0.06)
            return bool(user32.IsZoomed(hwnd))
        except Exception:
            log.exception("切换最大化失败")
            return self.is_maximized()

    def minimize(self) -> bool:
        hwnd = self._hwnd()
        try:
            if hwnd:
                user32.ShowWindow(hwnd, SW_MINIMIZE)
                return True
            if self._window is not None:
                self._window.minimize()
                return True
        except Exception:
            log.exception("最小化失败")
        return False

    def close(self) -> bool:
        """真正退出应用（关闭按钮是否缩到通知栏由前端调用 hide_to_tray 决定）。"""
        try:
            self._quitting = True
            if self._window is not None:
                self._window.destroy()
                return True
        except Exception:
            log.exception("关闭窗口失败")
        return False

    def request_exit(self) -> bool:
        return self.close()

    def hide_to_tray(self) -> bool:
        """按设置把窗口缩到通知栏；没有托盘时退化为真正退出。"""
        if self._close_action != "tray" or self._tray is None or not self._tray.available:
            return self.close()
        try:
            self._quitting = False
            save_geometry(
                self._window,
                self.is_fullscreen() or self.is_maximized() or not self.remember_window(),
            )
            self._window.hide()
            try:
                self._tray.notify_hidden()
            except Exception:
                pass
            return True
        except Exception:
            log.exception("缩到通知栏失败，改为退出")
            return self.close()

    def set_close_action(self, value) -> str:
        action = "exit" if str(value).lower() == "exit" else "tray"
        self._close_action = action
        prefs = load_preferences()
        prefs["close_action"] = action
        save_preferences(prefs)
        return action

    def close_action(self) -> str:
        return self._close_action

    def begin_move(self) -> bool:
        """自绘标题栏拖动窗口；若窗口处于最大化，先还原再跟随鼠标移动。"""
        hwnd = self._hwnd()
        if not hwnd:
            return False
        try:
            pt = POINT()
            user32.GetCursorPos(ctypes.byref(pt))
            start_x, start_y = pt.x, pt.y
            rect = RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            was_max = bool(user32.IsZoomed(hwnd))
            restored = not was_max
            scale = get_dpi_scale(hwnd)
            while user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000:
                user32.GetCursorPos(ctypes.byref(pt))
                dx, dy = pt.x - start_x, pt.y - start_y
                if was_max and not restored:
                    if abs(dx) + abs(dy) < 5:
                        time.sleep(0.008)
                        continue
                    user32.ShowWindow(hwnd, SW_RESTORE)
                    time.sleep(0.045)
                    user32.GetWindowRect(hwnd, ctypes.byref(rect))
                    w = rect.right - rect.left
                    new_left = pt.x - w // 2
                    new_top = pt.y - int(28 * scale)
                    user32.SetWindowPos(hwnd, None, int(new_left), int(new_top), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
                    user32.GetWindowRect(hwnd, ctypes.byref(rect))
                    start_x, start_y = pt.x, pt.y
                    restored = True
                    continue
                if not restored:
                    time.sleep(0.008)
                    continue
                user32.SetWindowPos(hwnd, None, int(rect.left + dx), int(rect.top + dy), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
                time.sleep(0.006)
            return True
        except Exception:
            log.exception("拖动窗口失败")
            return False

    def begin_resize(self, edge="se") -> bool:
        """自绘窗口边缘缩放（n/s/e/w/ne/nw/se/sw）。"""
        hwnd = self._hwnd()
        if not hwnd or user32.IsZoomed(hwnd):
            return False
        try:
            edge = str(edge or "se").lower()
            rect = RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            l0, t0, r0, b0 = rect.left, rect.top, rect.right, rect.bottom
            pt = POINT()
            user32.GetCursorPos(ctypes.byref(pt))
            sx, sy = pt.x, pt.y
            scale = get_dpi_scale(hwnd)
            min_w, min_h = int(MIN_W * scale), int(MIN_H * scale)
            while user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000:
                user32.GetCursorPos(ctypes.byref(pt))
                dx, dy = pt.x - sx, pt.y - sy
                left, top, right, bottom = l0, t0, r0, b0
                if "e" in edge:
                    right = r0 + dx
                if "w" in edge:
                    left = l0 + dx
                if "s" in edge:
                    bottom = b0 + dy
                if "n" in edge:
                    top = t0 + dy
                if right - left < min_w:
                    if "w" in edge:
                        left = right - min_w
                    else:
                        right = left + min_w
                if bottom - top < min_h:
                    if "n" in edge:
                        top = bottom - min_h
                    else:
                        bottom = top + min_h
                user32.SetWindowPos(hwnd, None, int(left), int(top), int(right - left), int(bottom - top), SWP_NOZORDER | SWP_NOACTIVATE)
                time.sleep(0.006)
            return True
        except Exception:
            log.exception("缩放窗口失败")
            return False

    def set_remember_window(self, value) -> bool:
        want = bool(value)
        self._remember_window = want
        prefs = load_preferences()
        prefs["remember_window"] = want
        save_preferences(prefs)
        if not want:
            try:
                GEOMETRY_FILE.unlink(missing_ok=True)
            except Exception:
                pass
        return want

    def remember_window(self) -> bool:
        return bool(self._remember_window)

    def set_keep_awake(self, value) -> bool:
        want = bool(value)
        self._keep_awake = want
        prefs = load_preferences()
        prefs["keep_awake"] = want
        save_preferences(prefs)
        if self._keep_awake_manager is not None:
            self._keep_awake_manager.set_enabled(want)
        return want

    def keep_awake(self) -> bool:
        return bool(self._keep_awake)

    def open_folder(self, kind="data") -> bool:
        try:
            target = LOG_DIR if str(kind).lower() == "logs" else CONFIG_DIR
            target.mkdir(parents=True, exist_ok=True)
            os.startfile(str(target))
            return True
        except Exception:
            log.exception("打开文件夹失败")
            return False

    def save_text_file(self, default_name, content, file_types=None) -> bool:
        """弹出系统保存对话框并写入 UTF-8 文本（导出稿件 / 本地备份）。"""
        try:
            import webview
            if self._window is None:
                return False
            types = file_types if isinstance(file_types, (list, tuple)) and file_types else ("文本文件 (*.txt)",)
            selected = self._window.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename=str(default_name or "星愿提词导出.txt")[:120],
                file_types=tuple(str(item) for item in types),
            )
            if not selected:
                return False
            path = Path(selected[0] if isinstance(selected, (list, tuple)) else selected)
            atomic_write_text(path, str(content or ""))
            return True
        except Exception:
            log.exception("保存导出文件失败")
            return False

    def app_info(self) -> dict:
        return {
            "name": APP_NAME,
            "englishName": APP_EN_NAME,
            "version": APP_VERSION,
            "build": APP_BUILD,
            "mode": "desktop",
            "author": APP_AUTHOR,
            "bilibili": APP_BILIBILI,
            "model": APP_MODEL,
            "language": "Python 3.14 · JavaScript / HTML / CSS",
        }

    def open_external(self, url) -> bool:
        """在系统默认浏览器中打开作者主页等外部链接（仅允许 https 的哔哩哔哩域名）。"""
        try:
            parsed = urlparse(str(url or "").strip())
            if parsed.scheme == "https" and (parsed.hostname or "").lower() in ("space.bilibili.com", "www.bilibili.com", "bilibili.com"):
                webbrowser.open(parsed.geturl())
                return True
        except Exception:
            log.exception("打开外部链接失败")
        return False

    def load_userdata(self) -> dict:
        """读取与端口 / 浏览器源无关的用户数据（脚本库、草稿、设置）。"""
        try:
            data = json.loads(USERDATA_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except FileNotFoundError:
            return {}
        except Exception:
            log.exception("读取桌面用户数据失败")
            return {}

    def save_userdata(self, payload) -> bool:
        """把页面里的脚本库 / 草稿 / 设置镜像到本机应用数据目录。"""
        try:
            if not isinstance(payload, dict):
                return False
            data = {
                "settings": payload.get("settings"),
                "draft": payload.get("draft"),
                "library": payload.get("library") if isinstance(payload.get("library"), list) else [],
            }
            raw = json.dumps(data, ensure_ascii=False)
            if len(raw) > 8_000_000:
                log.warning("用户数据超过 8 MB，已忽略本次同步")
                return False
            atomic_write_text(USERDATA_FILE, raw)
            return True
        except Exception:
            log.exception("保存桌面用户数据失败")
            return False


# ---------------------------------------------------------------------------
# WebView2 集成（麦克风权限）
# ---------------------------------------------------------------------------
def install_webview_hooks() -> None:
    """让本机页面使用麦克风时自动允许，不弹出浏览器式授权条；仍只允许 127.0.0.1 / localhost。"""
    try:
        import webview.platforms.edgechromium as ec
        from Microsoft.Web.WebView2.Core import CoreWebView2PermissionKind, CoreWebView2PermissionState
    except Exception:
        log.exception("加载 WebView2 模块失败，麦克风权限可能无法自动允许")
        return

    original = ec.EdgeChrome.on_webview_ready
    if getattr(original, "_xingyuan_patched", False):
        return

    def patched(self, sender, args):
        original(self, sender, args)
        try:
            if getattr(args, "IsSuccess", False) and sender is not None:
                def on_permission(_sender, request):
                    try:
                        uri = str(request.Uri or "")
                        if (uri.startswith("http://127.0.0.1:") or uri.startswith("http://localhost:")) and request.PermissionKind == CoreWebView2PermissionKind.Microphone:
                            request.State = CoreWebView2PermissionState.Allow
                            request.Handled = True
                            log.info("已允许本机页面使用麦克风：%s", uri)
                    except Exception:
                        log.exception("处理麦克风权限请求失败")

                sender.CoreWebView2.PermissionRequested += on_permission
                log.info("WebView2 麦克风权限处理器已挂载")
        except Exception:
            log.exception("挂载 WebView2 权限处理器失败")

    patched._xingyuan_patched = True
    ec.EdgeChrome.on_webview_ready = patched


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def main() -> int:
    setup_logging()
    log.info("=" * 60)
    log.info("启动 %s 桌面版 %s | frozen=%s | root=%s | exe=%s", APP_NAME, APP_VERSION, getattr(sys, "frozen", False), APP_ROOT, sys.executable)

    if not acquire_single_instance():
        log.info("已有实例在运行，本次启动退出")
        return 0
    set_app_user_model_id()

    webview2 = detect_system_webview2()
    if not webview2:
        log.warning("未检测到系统 Microsoft Edge WebView2 Runtime")
        prompted = show_webview2_missing_dialog()
        log.info("WebView2 缺失提示已显示；用户%s打开下载链接", "已" if prompted else "未")
        return 1
    log.info("检测到系统 WebView2 Runtime：%s（来源：%s）", webview2[0], webview2[1])

    try:
        import server as backend  # noqa: F401  确认本地服务模块可用
    except Exception as exc:
        log.exception("加载本地服务失败")
        message_box(f"本地语音服务加载失败：\n{exc}\n\n请重新解压完整安装包后再试。\n日志：{LOG_DIR / 'app.log'}", APP_NAME, 0x10)
        return 1

    backend_thread = EmbeddedBackend(PREFERRED_PORT)
    backend_thread.start()
    if not backend_thread.ready.wait(12) or backend_thread.error or not backend_thread.port:
        err = backend_thread.error or "启动超时"
        log.error("本地服务启动失败：%s", err)
        message_box(f"本地语音服务启动失败：\n{err}\n\n请确认 8765 附近端口没有被安全软件拦截，或查看日志：\n{LOG_DIR / 'app.log'}", APP_NAME, 0x10)
        backend_thread.stop()
        return 1

    page_url = f"http://127.0.0.1:{backend_thread.port}/?app=1"

    try:
        import webview
    except Exception as exc:
        log.exception("加载 pywebview 失败")
        message_box(f"无法加载桌面窗口组件：\n{exc}\n\n日志：{LOG_DIR / 'app.log'}", APP_NAME, 0x10)
        backend_thread.stop()
        return 1

    install_webview_hooks()

    prefs = load_preferences()
    api = DesktopApi()
    api._remember_window = bool(prefs.get("remember_window", True))
    api._close_action = "exit" if str(prefs.get("close_action", "tray")).lower() == "exit" else "tray"
    keep_awake_manager = KeepAwakeManager()
    api._keep_awake_manager = keep_awake_manager
    api._keep_awake = bool(prefs.get("keep_awake", True))
    keep_awake_manager.start()
    keep_awake_manager.set_enabled(api._keep_awake)
    width, height, x, y = choose_geometry()
    try:
        window = webview.create_window(
            APP_NAME,
            page_url,
            js_api=api,
            width=width,
            height=height,
            x=x,
            y=y,
            min_size=(MIN_W, MIN_H),
            resizable=True,
            frameless=True,
            easy_drag=False,
            shadow=True,
            fullscreen=False,
            background_color="#E9E4D8",
            text_select=True,
            confirm_close=False,
        )
    except Exception as exc:
        log.exception("创建应用窗口失败")
        message_box(f"无法创建应用窗口：\n{exc}\n\n日志：{LOG_DIR / 'app.log'}", APP_NAME, 0x10)
        backend_thread.stop()
        return 1

    api._window = window
    tray_icon = None
    try:
        tray_icon = TrayIcon(APP_ROOT / "assets" / "app.ico", "星愿提词 · 语音提词器")
        api._tray = tray_icon

        def tray_open() -> None:
            try:
                window.show()
                hwnd = api._hwnd()
                if hwnd:
                    user32.ShowWindow(hwnd, SW_SHOW)
                    user32.SetForegroundWindow(hwnd)
            except Exception:
                log.exception("从通知栏打开窗口失败")

        tray_icon.on_open = tray_open
        tray_icon.on_exit = api.request_exit
        if not tray_icon.start():
            api._tray = None
            tray_icon = None
            log.warning("通知栏图标不可用，关闭设置将退化为直接退出")
    except Exception:
        log.exception("初始化通知栏图标失败")
        api._tray = None
        tray_icon = None

    geometry_timer = {"timer": None}
    shown_at = {"t": time.time()}

    def geometry_blocked() -> bool:
        return bool(api.is_fullscreen() or api.is_maximized() or not api.remember_window())

    def schedule_geometry_save(*_args) -> None:
        if time.time() - shown_at["t"] < 0.8:
            return
        old = geometry_timer["timer"]
        if old is not None:
            old.cancel()
        timer = threading.Timer(0.45, lambda: save_geometry(window, geometry_blocked()))
        timer.daemon = True
        timer.start()
        geometry_timer["timer"] = timer

    def on_shown(*_args) -> None:
        shown_at["t"] = time.time()
        try:
            hwnd = api._hwnd()
            if hwnd and not api.is_fullscreen() and not api.is_maximized():
                if apply_exact_geometry(hwnd, width, height, x, y):
                    log.info("窗口几何已校正：%sx%s @ %s,%s", width, height, x, y)
        except Exception:
            log.exception("窗口显示后校正几何失败")
        for delay in (0.25, 1.2, 2.6):
            threading.Timer(delay, apply_window_icon).start()

    def on_closing(window=None, *_args):
        # closing 在窗口销毁前触发，此时还能安全读取位置与尺寸
        timer = geometry_timer["timer"]
        if timer is not None:
            timer.cancel()
        save_geometry(window, geometry_blocked())
        if not api._quitting and api._close_action == "tray" and api._tray is not None and api._tray.available:
            try:
                if window is not None:
                    window.hide()
                api._tray.notify_hidden()
                log.info("窗口已缩到通知栏")
                return False
            except Exception:
                log.exception("缩到通知栏失败，继续关闭")
        return None

    def on_closed(window=None, *_args) -> None:
        timer = geometry_timer["timer"]
        if timer is not None:
            timer.cancel()
        log.info("窗口已关闭，准备退出")
        if tray_icon is not None:
            tray_icon.stop()
        keep_awake_manager.shutdown()
        backend_thread.stop()

    window.events.shown += on_shown
    window.events.resized += schedule_geometry_save
    window.events.moved += schedule_geometry_save
    window.events.closing += on_closing
    window.events.closed += on_closed

    log.info("创建窗口：%s URL=%s（自绘标题栏，无边框）", f"{width}x{height} @ {x},{y}", page_url)
    try:
        WEBVIEW_DIR.mkdir(parents=True, exist_ok=True)
        webview.start(gui="edgechromium", debug=False, private_mode=False, storage_path=str(WEBVIEW_DIR))
    except Exception as exc:
        log.exception("WebView2 窗口启动失败")
        message_box(
            "无法启动应用窗口。\n\n"
            "请确认电脑已经安装 Microsoft Edge WebView2 Runtime，并且没有被安全软件拦截。\n"
            f"官方通用下载链接：{WEBVIEW2_DOWNLOAD_URL}\n"
            "安装完成后重新启动星愿提词。\n\n"
            f"技术信息：{exc}\n日志：{LOG_DIR / 'app.log'}",
            APP_NAME,
            0x10,
        )
        backend_thread.stop()
        return 1
    finally:
        if tray_icon is not None:
            tray_icon.stop()
        keep_awake_manager.shutdown()
        backend_thread.stop()
        backend_thread.join(timeout=3.0)
        log.info("已退出")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception as exc:  # 兜底：窗口模式下没有终端，至少把错误写进日志并弹窗
        try:
            log.exception("未捕获的启动错误")
        except Exception:
            pass
        message_box(f"星愿提词启动失败：\n{exc}\n\n日志：{LOG_DIR / 'app.log'}", APP_NAME, 0x10)
        raise SystemExit(1)

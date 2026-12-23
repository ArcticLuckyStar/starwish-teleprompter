@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title 星愿提词 · 本地语音服务

set "PY="
set "PYARGS="
set "PYFROM="

rem 1) 优先使用自带的独立 Python 运行时（目标电脑无需安装 Python）
if exist "runtime\python.exe" (
  "runtime\python.exe" -c "import sherpa_onnx, numpy, aiohttp" >nul 2>nul
  if not errorlevel 1 (
    set "PY=runtime\python.exe"
    set "PYFROM=内置独立运行时 runtime\python.exe"
  )
)

rem 2) 兼容旧版解压目录里的 .venv（如果存在且可用）
if not defined PY if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -c "import sherpa_onnx, numpy, aiohttp" >nul 2>nul
  if not errorlevel 1 (
    set "PY=.venv\Scripts\python.exe"
    set "PYFROM=本地虚拟环境 .venv"
  )
)

rem 3) 自动寻找系统里的 py 启动器
if not defined PY (
  where py >nul 2>nul
  if not errorlevel 1 (
    py -3 -c "import sherpa_onnx, numpy, aiohttp" >nul 2>nul
    if not errorlevel 1 (
      set "PY=py"
      set "PYARGS=-3"
      set "PYFROM=系统 Python（py -3）"
    )
  )
)

rem 4) 自动寻找 PATH 里的 python
if not defined PY (
  where python >nul 2>nul
  if not errorlevel 1 (
    python -c "import sherpa_onnx, numpy, aiohttp" >nul 2>nul
    if not errorlevel 1 (
      set "PY=python"
      set "PYFROM=系统 Python（python）"
    )
  )
)

if not defined PY (
  echo.
  echo [错误] 没有找到可用的 Python 运行环境。
  echo.
  echo 正常情况下压缩包自带 runtime\python.exe，不需要电脑上安装 Python。
  echo 请重新完整解压压缩包后再运行，不要只复制部分文件。
  echo 如果 runtime 文件夹被安全软件隔离，请恢复它；或在本机安装 Python 3.10 以上版本后执行：
  echo     python -m pip install -r requirements.txt
  echo.
  pause
  exit /b 1
)

if not exist "models\streaming-zh\encoder.int8.onnx" goto need_models
if not exist "models\sensevoice\model.int8.onnx" goto need_models
goto run

:need_models
echo.
echo [提示] 缺少本地语音模型，正在尝试下载（约 380 MB，仅首次需要联网）...
"%PY%" %PYARGS% download_models.py
if errorlevel 1 (
  echo.
  echo 模型下载失败，请检查网络后重新运行本脚本。
  pause
  exit /b 1
)

:run
echo.
echo   星愿提词 · 本地语音提词器
echo   ------------------------------------------
echo   运行环境： %PYFROM%
echo   页面地址： 启动后自动用默认浏览器打开
echo              默认 http://127.0.0.1:8765，被占用时自动换下一个端口
echo   语音引擎： 完全在本机运行，音频不上传
echo   使用期间请不要关闭这个窗口；关闭即停止服务
echo   ------------------------------------------
echo.

"%PY%" %PYARGS% server.py --open %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo 服务未能正常启动（退出码 %RC%），请查看上面的错误信息。
  pause
)
endlocal

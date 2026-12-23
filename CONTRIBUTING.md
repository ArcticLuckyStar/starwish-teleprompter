# 参与贡献

感谢你关注星愿提词。提交 Issue 或 Pull Request 前，请先确认问题可以在本地复现，并尽量附上：

- Windows 版本、应用版本 / Build；
- 复现步骤、预期结果和实际结果；
- 相关日志：`%LOCALAPPDATA%\Xingyuan\logs\app.log`；
- 如涉及界面问题，可附截图（请先移除稿件中的隐私内容）。

## 开发

```bat
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe download_models.py
.venv\Scripts\python.exe tools\build_web.py
.venv\Scripts\python.exe desktop.py
```

提交代码时请保持现有代码风格，前端源码修改后运行 `tools/build_web.py` 重新生成 `web/index.html`。请勿提交模型权重、运行产物、个人数据和日志。

## 许可

提交贡献即表示同意按本项目的 MIT License 授权。

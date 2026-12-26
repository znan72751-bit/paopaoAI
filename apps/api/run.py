"""paopaoAI 便捷启动脚本。

用法：
    python run.py

设置 PAOPAO_OPEN_BROWSER=1 时，会在服务真正就绪后自动打开浏览器
（双击 启动paopaoAI.cmd 走的就是这条路）。
"""

from __future__ import annotations

import os
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.config import get_settings  # noqa: E402
from app.main import main  # noqa: E402

TRUTHY = {"1", "true", "yes", "on"}


def _wait_until_ready(host: str, port: int, timeout: float = 45.0) -> bool:
    """用裸 socket 探测端口，避免被系统代理劫持 localhost 请求。"""
    deadline = time.time() + timeout
    probe_host = "127.0.0.1" if host in {"0.0.0.0", "::"} else host
    while time.time() < deadline:
        try:
            with socket.create_connection((probe_host, port), timeout=1.0):
                return True
        except OSError:
            time.sleep(0.3)
    return False


def _open_browser_when_ready(host: str, port: int) -> None:
    if _wait_until_ready(host, port):
        webbrowser.open(f"http://{probe_host_for(host)}:{port}/")


def probe_host_for(host: str) -> str:
    return "127.0.0.1" if host in {"0.0.0.0", "::"} else host


if __name__ == "__main__":
    settings = get_settings()
    if os.getenv("PAOPAO_OPEN_BROWSER", "").strip().lower() in TRUTHY:
        threading.Thread(
            target=_open_browser_when_ready,
            args=(settings.host, settings.port),
            daemon=True,
        ).start()
    main()

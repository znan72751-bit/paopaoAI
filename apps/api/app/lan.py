"""局域网访问的门槛。

问题：这个后端本来是给本机桌面应用用的，绑定在 127.0.0.1，没有任何鉴权 ——
本机上这就是对的，多一道密码只是麻烦。但手机要连过来，就必须监听局域网，
而局域网是**共享的**：同一 WiFi 下的任何人都能访问。

一旦裸着暴露出去，别人可以：
  - 用你的 API Key 发消息（花你的钱）
  - 读你全部聊天记录
  - 读你资料库里的文件
  - 删掉你的数据

所以规则是：

    来自本机（127.0.0.1 / ::1）的请求 —— 不要令牌，保持原来的便利
    来自局域网的请求           —— 必须带令牌，否则一律 401

令牌是首次启动时随机生成的 32 位十六进制串，存在数据库旁边。
手机通过桌面端显示的二维码拿到它，之后一直带着。

为什么不做用户名密码：这是单用户的自用工具，没有账号概念。
一个足够长的随机令牌在这个场景下就是合适的强度 —— 它是「配对凭据」，
不是「账户密码」。
"""

from __future__ import annotations

import hmac
import os
import re
import secrets
import socket
import subprocess
from pathlib import Path

TOKEN_FILE = "lan-token.txt"
TOKEN_HEADER = "x-paopao-token"
TOKEN_QUERY = "token"
# 浏览器第一次带着 ?token= 打开页面后，服务端下发的 cookie。
#
# 为什么非要有它：网址上的查询参数**只作用于那一次导航请求**。
# 页面里的 CSS、JS、图片都是**独立的请求**，不会自动带上它 ——
# 结果是 HTML 骨架能出来，但样式和脚本全部 401，
# 页面看起来就是「一个没有样式、卡在正在连接的空壳」。
# （这个坑真实踩过，而且极难从表面看出来。）
TOKEN_COOKIE = "paopao_token"

# 本机地址。这些来源不校验令牌 —— 桌面应用和开发者自己在用。
LOOPBACK = {"127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1"}


def token_path(database_path: Path | str) -> Path:
    """令牌文件放在数据库旁边，跟着数据一起走，也一起备份。"""
    return Path(database_path).parent / TOKEN_FILE


def load_or_create_token(database_path: Path | str) -> str:
    """读出令牌，没有就生成一个。

    用 0600 权限写 —— 虽然在同一台机器上意义有限，但这是好习惯：
    令牌泄露等于把整个后端交出去。
    """
    path = token_path(database_path)

    # 允许用环境变量指定，方便测试与自动化
    env = os.getenv("PAOPAO_LAN_TOKEN")
    if env:
        return env.strip()

    try:
        existing = path.read_text(encoding="utf-8").strip()
        if existing:
            return existing
    except FileNotFoundError:
        pass
    except OSError:
        # 读不了就临时生成一个，不阻断启动
        return secrets.token_hex(16)

    token = secrets.token_hex(16)  # 32 个十六进制字符 = 128 位
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(token, encoding="utf-8")
        try:
            path.chmod(0o600)
        except OSError:
            pass
    except OSError:
        pass
    return token


def is_loopback(host: str | None) -> bool:
    if not host:
        return False
    return host in LOOPBACK


def token_ok(supplied: str | None, expected: str) -> bool:
    """定时比较，避免通过响应时间猜令牌。"""
    if not supplied or not expected:
        return False
    return hmac.compare_digest(supplied, expected)


def _from_ipconfig() -> list[str]:
    """Windows 下把所有网卡的 IPv4 都捞出来。

    为什么非要多这一步：UDP「连」8.8.8.8 的技巧只会选出**默认路由**那张网卡。
    实测在这台机器上它只返回了有线网的 192.0.2.10，而没有 WLAN 的
    198.51.100.20 —— 可手机在 WiFi 上，指向有线地址根本连不上。

    所以宁可多列几个让用户挑，也不要只给一个错的。
    """
    if os.name != "nt":
        return []
    try:
        out = subprocess.run(
            ["ipconfig"], capture_output=True, text=True, timeout=6, check=False
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return []

    found: list[str] = []
    section = ""
    skip_section = False
    for line in out.splitlines():
        stripped = line.strip()
        # ipconfig 用「xxx adapter 名字:」分段。记下当前段名，
        # 好把 VPN / 虚拟网卡的地址整体跳过 —— 那些地址手机连不通，
        # 列出来只会让人白试。
        if stripped.endswith(":") and ("adapter" in stripped.lower() or "适配器" in stripped):
            section = stripped
            skip_section = bool(re.search(r"vpn|tunnel|tun|tap|virtual|vmware|hyper-v|loopback", section, re.I))
            continue
        if skip_section:
            continue
        if not re.search(r"IPv4|IP Address|IP 地址", line):
            continue
        match = re.search(r"(\d{1,3}(?:\.\d{1,3}){3})", line)
        if match:
            found.append(match.group(1))
    return found


def lan_addresses() -> list[str]:
    """本机的局域网 IPv4 地址，尽量列全。

    会返回多个（有线 / 无线 / 虚拟网卡都可能算进来）。界面让用户自己挑
    能用的那个，而不是替他猜一个 —— 猜错了就是「怎么连不上」。
    """
    found: list[str] = []

    def add(addr: str) -> None:
        if not addr or addr.startswith("127.") or addr in found:
            return
        # 169.254.x.x 是「没拿到 DHCP」的自分配地址，连不通
        if addr.startswith("169.254."):
            return
        found.append(addr)

    # ipconfig 优先：它能按网卡分段，从而过滤掉 VPN / 虚拟网卡。
    #
    # 为什么不用 UDP 默认路由那条路打头：它只会选出「出网时走哪张网卡」，
    # 而装了 VPN 的机器上那正好是 VPN 的虚拟地址，
    # 手机根本连不通。所以它只作为 ipconfig 拿不到东西时的兜底。
    for addr in _from_ipconfig():
        add(addr)

    if not found:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                sock.connect(("8.8.8.8", 80))
                add(sock.getsockname()[0])
            finally:
                sock.close()
        except OSError:
            pass

        try:
            for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
                add(info[4][0])
        except OSError:
            pass

    return found

"""健康检查与记忆统计。"""

from __future__ import annotations

from __future__ import annotations

import io

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from ..config import config_hint
from ..lan import is_loopback, lan_addresses

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health", summary="服务健康状态")
async def health(request: Request) -> dict:
    return request.app.state.core.health()


@router.get("/memory/stats", summary="记忆（聊天记录）统计")
async def memory_stats(request: Request) -> dict:
    core = request.app.state.core
    return {
        "history_limit": core.history_limit,
        **core.store.stats(),
    }


@router.get("/lan", summary="手机配对信息（仅本机可读）")
async def lan_pairing(request: Request) -> dict:
    """给手机配对用的地址与令牌。

    **为什么必须只对本机开放**：这个响应里带着配对令牌。局域网客户端如果
    能读到它，就可以自己拿着令牌去访问 —— 门槛就白设了。
    所以这里显式挡掉非本机来源，而不是依赖别处的中间件「碰巧」没放行。
    """
    client = request.client.host if request.client else None
    if not is_loopback(client):
        raise HTTPException(
            status_code=403,
            detail="配对信息只在电脑本机上显示 —— 它包含配对口令，局域网能读到就等于没有门槛。",
        )

    port = request.url.port or 80
    addresses = lan_addresses()
    return {
        "token": request.app.state.lan_token,
        "port": port,
        # 可能有多个（有线/无线/VPN）。不替用户猜，全给出来让他挑能用的那个。
        "addresses": addresses,
        "urls": [f"http://{a}:{port}/?token={request.app.state.lan_token}" for a in addresses],
        "host": request.app.state.core.settings.host,
    }


@router.get("/lan/qr.svg", summary="手机配对二维码（仅本机可读）")
async def lan_qr(request: Request) -> Response:
    """把配对链接画成二维码，手机扫一下就配好了。

    为什么用现成的库（segno）而不是自己画：
    二维码的编码（Reed-Solomon 纠错、掩码选择、矩阵布局）很容易写出
    「看着像二维码但扫不出来」的东西，而那种错误光看是发现不了的。
    segno 是成熟实现，编码正确性由它负责；我们这边的集成则用
    **另一个独立的库（OpenCV）解码回原文**来验证 —— 见
    scripts/verify-qr.mjs。

    同样只对本机开放：二维码里就是配对令牌。
    """
    client = request.client.host if request.client else None
    if not is_loopback(client):
        raise HTTPException(
            status_code=403,
            detail="配对二维码只在电脑本机上显示 —— 它包含配对口令。",
        )

    port = request.url.port or 80
    addresses = lan_addresses()
    if not addresses:
        raise HTTPException(status_code=503, detail="没有找到可用的局域网地址。")

    url = f"http://{addresses[0]}:{port}/?token={request.app.state.lan_token}"

    try:
        import segno
    except ImportError:
        # 打包运行时如果漏装了 segno，不能让整页崩掉 ——
        # 文字链接仍然可用，只是扫不了码。
        raise HTTPException(
            status_code=503,
            detail="没有安装 segno，无法生成二维码。可以直接复制文字链接。",
        ) from None

    buffer = io.BytesIO()
    # error='m' 是二维码的标准纠错档：约 15% 破损仍可读，
    # 不至于让矩阵大到看不清，也不会一有反光就扫不出。
    segno.make(url, error="m").save(
        buffer, kind="svg", scale=6, border=2, dark="#1b3a6b", light=None
    )
    return Response(
        content=buffer.getvalue(),
        media_type="image/svg+xml",
        # 二维码里含令牌，别让中间层缓存它
        headers={"Cache-Control": "no-store"},
    )


@router.get("/usage", summary="token 用量与花费")
async def usage(request: Request) -> dict:
    """按模型汇总 token 用量。

    刻意**不在这里算钱** —— 定价放在前端（lib/pricing.js）算。
    原因：价格会变，而已经发生的用量不会变。把两边揉在一起的话，
    某天厂商调价会让历史账单跟着变，那是错的。
    """
    core = request.app.state.core
    return {
        **core.store.usage_stats(),
        "database": str(core.settings.database_path),
        "config_path": config_hint(),
        "default_model": core.router.preferred_model(),
    }


@router.get("/profile", summary="我的风格档案")
async def get_profile(request: Request) -> dict:
    """读出风格档案。它只存在本机 —— 这是通用 AI 给不了的东西。"""
    from .. import profile as profile_store
    core = request.app.state.core
    data = profile_store.load(core.settings.database_path)
    return {
        "profile": data,
        "fields": list(profile_store.FIELDS),
        "labels": profile_store.LABELS,
        "is_empty": profile_store.is_empty(data),
        "path": str(profile_store.profile_path(core.settings.database_path)),
    }


@router.put("/profile", summary="保存我的风格档案")
async def put_profile(request: Request, payload: dict) -> dict:
    from .. import profile as profile_store
    core = request.app.state.core
    saved = profile_store.save(core.settings.database_path, payload or {})
    return {"profile": saved, "is_empty": profile_store.is_empty(saved)}
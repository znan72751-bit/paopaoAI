"""设计稿快检的接口。

`/api/inspect/sketch` 接收一个 .sketch 文件并解析它。

**它不是「上传」。** 目标地址是用户自己机器上的后端（127.0.0.1 或他
自己的局域网地址），解析也在那里完成 —— 文件不会被送到 DeepSeek 或
任何外部服务。这一点在接口说明和界面上都要讲清楚，否则用户会以为
「拖个稿子进去就等于发出去了」，那种误解会让他不敢用这个功能。

**刻意不用 FastAPI 的 UploadFile。** 那需要 python-multipart，
而打包好的安装包里没有这个库 —— 加了它就得重新打包运行时。
更要命的是：缺这个库时 FastAPI 在**注册路由**阶段就抛异常，
整个后端起不来（不是这一个接口 404，是全站挂掉）。
改成直接收原始请求体，一个依赖都不用加。
"""

from __future__ import annotations

import urllib.parse

from fastapi import APIRouter, HTTPException, Request

from ..inspect_sketch import inspect

router = APIRouter(prefix="/api/inspect", tags=["inspect"])


@router.post("/sketch", summary="解析 .sketch（在本机解析，不对外发送）")
async def inspect_sketch(request: Request) -> dict:
    # 文件名放在请求头里。中文名要解 URL 编码 ——
    # HTTP 头不能直接放非 ASCII 字符。
    raw_name = request.headers.get("x-file-name", "")
    name = urllib.parse.unquote(raw_name) or "未命名.sketch"

    if not name.lower().endswith(".sketch"):
        raise HTTPException(status_code=400, detail="只支持 .sketch 文件。")

    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="文件是空的。")

    try:
        result = inspect(data)
    except ValueError as exc:
        # inspect 里抛的都是「用户能看懂、也能自己处理」的原因
        # （不是 zip、太大、没有 document.json），直接给用户看。
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    result["name"] = name
    result["size"] = len(data)
    result["local_only"] = True
    return result

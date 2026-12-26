"""模型目录接口：给前端的模型切换器用。"""

from __future__ import annotations

from fastapi import APIRouter, Request

router = APIRouter(prefix="/api", tags=["models"])


@router.get("/models", summary="列出所有模型及其可用状态")
async def list_models(request: Request) -> dict:
    core = request.app.state.core
    return {
        "default_model": core.router.preferred_model(),
        "models": core.router.catalog(),
    }


@router.get("/meta", summary="前端启动时需要的全部元信息")
async def meta(request: Request) -> dict:
    return request.app.state.core.catalog()

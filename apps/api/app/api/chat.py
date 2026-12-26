"""对话接口：流式（SSE）与非流式。"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from ..core import PaopaoAI
from .schemas import ChatRequest, ChatResponse

router = APIRouter(prefix="/api", tags=["chat"])

SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",  # 防止反向代理缓冲，保证逐字输出
}


def encode_event(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


@router.post("/chat/stream", summary="流式对话（SSE）")
async def chat_stream(payload: ChatRequest, request: Request) -> StreamingResponse:
    core: PaopaoAI = request.app.state.core

    async def event_source() -> AsyncIterator[str]:
        try:
            async for item in core.stream_reply(
                conversation_id=payload.conversation_id,
                message=payload.message,
                model=payload.model,
                mode=payload.mode,
                temperature=payload.temperature,
                thinking=payload.thinking,
                images=payload.images,
            ):
                yield encode_event(item)
        except Exception as exc:  # noqa: BLE001
            # 注意：CancelledError 继承自 BaseException，客户端断开不会走到这里，
            # 而是由 core 负责把已生成的部分落库。
            yield encode_event({"event": "error", "message": f"服务端异常：{exc}"})

    return StreamingResponse(
        event_source(), media_type="text/event-stream", headers=SSE_HEADERS
    )


@router.post("/chat", response_model=ChatResponse, summary="非流式对话（便于调试）")
async def chat_once(payload: ChatRequest, request: Request) -> ChatResponse:
    core: PaopaoAI = request.app.state.core
    result = await core.reply(
        conversation_id=payload.conversation_id,
        message=payload.message,
        model=payload.model,
        mode=payload.mode,
        temperature=payload.temperature,
        thinking=payload.thinking,
        images=payload.images,
    )
    return ChatResponse(**result)

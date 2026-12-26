"""会话管理接口：列表、详情、重命名、删除。"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..core import PaopaoAI
from .schemas import ConversationCreate, ConversationRename

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


def _core(request: Request) -> PaopaoAI:
    return request.app.state.core


@router.get("", summary="会话列表")
async def list_conversations(request: Request) -> dict:
    return {"conversations": _core(request).store.list_conversations()}


@router.post("", status_code=201, summary="新建会话")
async def create_conversation(payload: ConversationCreate, request: Request) -> dict:
    core = _core(request)
    model = payload.model or core.router.preferred_model()
    return core.store.create_conversation(title=payload.title, model=model)


@router.get("/{conversation_id}", summary="会话详情（含全部消息）")
async def get_conversation(conversation_id: str, request: Request) -> dict:
    conversation = _core(request).store.get_conversation(conversation_id)
    if conversation is None:
        raise HTTPException(status_code=404, detail="会话不存在")
    return conversation


@router.patch("/{conversation_id}", summary="重命名会话")
async def rename_conversation(
    conversation_id: str, payload: ConversationRename, request: Request
) -> dict:
    if not _core(request).store.rename_conversation(conversation_id, payload.title):
        raise HTTPException(status_code=404, detail="会话不存在")
    return {"ok": True, "id": conversation_id, "title": payload.title.strip()}


@router.delete("/{conversation_id}", summary="删除会话")
async def delete_conversation(conversation_id: str, request: Request) -> dict:
    if not _core(request).store.delete_conversation(conversation_id):
        raise HTTPException(status_code=404, detail="会话不存在")
    return {"ok": True, "id": conversation_id}

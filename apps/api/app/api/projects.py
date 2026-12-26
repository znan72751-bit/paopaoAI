"""项目空间：把会话按项目分组，每个项目带一段共享背景。

路由挂 /api/projects。
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from .schemas import ProjectCreate, ProjectUpdate

router = APIRouter(prefix="/api/projects", tags=["projects"])


def _store(request: Request):
    return request.app.state.core.store


@router.get("", summary="项目列表")
async def list_projects(request: Request) -> dict:
    return {"projects": _store(request).list_projects()}


@router.post("", summary="新建项目", status_code=201)
async def create_project(request: Request, payload: ProjectCreate) -> dict:
    name = (payload.name or "").strip()
    if not name:
        # 用中文报错的原因和别处一致：pydantic 的默认报错是一坨英文结构，
        # 用户看不懂。
        raise HTTPException(status_code=400, detail="项目名不能为空。")
    if len(name) > 60:
        raise HTTPException(status_code=400, detail="项目名太长了，60 个字以内。")
    return _store(request).add_project(name=name, brief=(payload.brief or "").strip())


@router.patch("/{project_id}", summary="改项目名或背景")
async def update_project(request: Request, project_id: str, payload: ProjectUpdate) -> dict:
    store = _store(request)
    if store.get_project(project_id) is None:
        raise HTTPException(status_code=404, detail="没有这个项目。")
    updated = store.update_project(project_id, name=payload.name, brief=payload.brief)
    if updated is None:
        raise HTTPException(status_code=404, detail="没有这个项目。")
    return updated


@router.delete("/{project_id}", summary="删除项目（会话会保留）")
async def delete_project(request: Request, project_id: str) -> dict:
    """只删项目，**不删它下面的会话**。

    那些聊天记录是用户的，不该因为整理了一下分组就消失。
    会话会变成「不属于任何项目」，功能完全不受影响。
    """
    if not _store(request).delete_project(project_id):
        raise HTTPException(status_code=404, detail="没有这个项目。")
    return {"ok": True, "note": "项目已删除，它下面的对话都保留着。"}


@router.put("/conversation/{conversation_id}", summary="把会话归到某个项目")
async def assign(request: Request, conversation_id: str, payload: dict) -> dict:
    store = _store(request)
    if store.get_conversation(conversation_id) is None:
        raise HTTPException(status_code=404, detail="没有这个会话。")

    project_id = (payload or {}).get("project_id") or None
    if project_id and store.get_project(project_id) is None:
        raise HTTPException(status_code=404, detail="没有这个项目。")

    store.set_conversation_project(conversation_id, project_id)
    return {
        "conversation_id": conversation_id,
        "project": store.get_project(project_id) if project_id else None,
    }


@router.get("/conversation/{conversation_id}", summary="查会话属于哪个项目")
async def project_of(request: Request, conversation_id: str) -> dict:
    return {"project": _store(request).project_for_conversation(conversation_id)}

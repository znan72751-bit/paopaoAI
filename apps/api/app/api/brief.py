"""每日灵感简报的接口。

只做一个动作：把「你是谁」+「你在做什么项目」拼成提示词，生成三条方向。
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from .. import brief as brief_builder
from .. import profile as profile_store
from ..services.llm import ChatMessage
from ..services.llm.base import LLMError

router = APIRouter(prefix="/api/brief", tags=["brief"])


@router.get("/preview", summary="看看简报会带上哪些上下文")
async def preview(request: Request) -> dict:
    """生成前先让前端能显示「这次会用到什么」。

    为什么要这一步：简报的价值全在上下文。如果用户没填风格档案、
    也没建项目，那生成出来的东西就退化成「通用 AI 的三个点子」——
    他应该在看之前就知道这一点，而不是疑惑「怎么这么泛」。
    """
    core = request.app.state.core
    profile = profile_store.load(core.settings.database_path)
    projects = [
        p for p in core.store.list_projects() if (p.get("name") or "").strip()
    ]
    has_profile = any(profile.values())
    return {
        "has_profile": has_profile,
        "profile": profile,
        "projects": [
            {"id": p["id"], "name": p["name"], "brief": p.get("brief") or ""}
            for p in projects
        ],
        "enough_context": has_profile or bool(projects),
        "hint": (
            ""
            if (has_profile or projects)
            else "还没填风格档案、也还没建项目 —— 简报会退化成泛泛的方向。"
            "先去「本机概览」填一下风格档案，或者在侧边栏建一个项目。"
        ),
    }


@router.post("", summary="生成今天的灵感简报")
async def generate(request: Request) -> dict:
    core = request.app.state.core
    profile = profile_store.load(core.settings.database_path)
    projects = [
        p for p in core.store.list_projects() if (p.get("name") or "").strip()
    ]

    user_message = brief_builder.build_user_message(profile, projects)

    try:
        provider, spec = core.router.resolve(None)
    except LLMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    parts: list[str] = []
    messages = [
        ChatMessage(role="system", content=brief_builder.SYSTEM),
        ChatMessage(role="user", content=user_message),
    ]
    try:
        async for chunk in provider.stream(messages, model=spec.id, temperature=0.85):
            if chunk.kind == "content":
                parts.append(chunk.text)
    except LLMError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    text = "".join(parts).strip()
    if not text:
        raise HTTPException(status_code=502, detail="模型没有返回任何内容，稍后再试。")

    return {
        "text": text,
        "model": spec.id,
        "used_profile": any(profile.values()),
        "used_projects": [p["name"] for p in projects],
    }

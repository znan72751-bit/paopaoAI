"""定时任务接口。"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..core import PaopaoAI
from ..scheduler import CHECK_INTERVAL_SECONDS, Scheduler
from .schemas import TaskCreate, TaskToggle

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

MIN_INTERVAL = 1
MAX_INTERVAL = 60 * 24 * 7  # 一周


def _core(request: Request) -> PaopaoAI:
    return request.app.state.core


def _scheduler(request: Request) -> Scheduler:
    return request.app.state.scheduler


def _store(request: Request):
    return _core(request).store


@router.get("", summary="任务列表 + 调度器状态")
async def list_tasks(request: Request) -> dict:
    sched = _scheduler(request)
    return {
        "tasks": _store(request).list_tasks(),
        "scheduler": {
            "running": sched.running,
            "check_interval_seconds": CHECK_INTERVAL_SECONDS,
            "ticks": sched.ticks,
        },
    }


@router.post("", status_code=201, summary="新建任务")
async def add_task(payload: TaskCreate, request: Request) -> dict:
    name = (payload.name or "").strip() or "未命名任务"
    prompt = (payload.prompt or "").strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="提示词不能为空。")
    if not MIN_INTERVAL <= payload.interval_minutes <= MAX_INTERVAL:
        raise HTTPException(
            status_code=400,
            detail=f"间隔要在 {MIN_INTERVAL} 到 {MAX_INTERVAL} 分钟之间。",
        )
    return _store(request).add_task(
        name=name, prompt=prompt, interval_minutes=payload.interval_minutes
    )


@router.patch("/{task_id}", summary="启用 / 停用")
async def toggle_task(task_id: str, payload: TaskToggle, request: Request) -> dict:
    if not _store(request).set_task_enabled(task_id, payload.enabled):
        raise HTTPException(status_code=404, detail="任务不存在")
    return _store(request).get_task(task_id)  # type: ignore[return-value]


@router.post("/{task_id}/run", summary="立即跑一次")
async def run_task(task_id: str, request: Request) -> dict:
    """手动触发。与调度器到点时走同一段逻辑，行为不会分叉。

    注意它会真实调用模型 —— 如果只配了真实厂商的 Key，这一步会消耗额度。
    """
    task = _store(request).get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return await _scheduler(request).run_task(task)


@router.delete("/{task_id}", summary="删除任务")
async def delete_task(task_id: str, request: Request) -> dict:
    if not _store(request).delete_task(task_id):
        raise HTTPException(status_code=404, detail="任务不存在")
    return {"deleted": True}

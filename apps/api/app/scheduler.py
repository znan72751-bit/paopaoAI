"""定时任务调度器。

**只在应用运行期间工作** —— 关掉应用就停。

这是刻意的边界，不是没做完：真正的系统级定时需要装一个常驻服务，
那会让「卸载干净」变得困难，也会在用户不知情时消耗 API 额度。
界面上会如实告诉用户这个限制，而不是假装它一直在跑。

另一个刻意的选择：定时任务**不建会话**。结果存在任务自己身上。
混进对话列表只会把用户真正的聊天记录冲掉。
"""

from __future__ import annotations

import asyncio
import contextlib
from typing import Any

from .core import PaopaoAI
from .services.llm import ChatMessage, LLMError

# 多久检查一次有没有到点的任务。任务粒度是分钟级，20 秒足够，
# 也避免空转太频繁。
CHECK_INTERVAL_SECONDS = 20

SYSTEM_PROMPT = (
    "你是一个定时任务执行器。用户为这个任务设定了固定的提示词，"
    "请直接给出结果，不要反问、不要寒暄、不要解释你在做什么。"
)


class Scheduler:
    def __init__(self, core: PaopaoAI) -> None:
        self.core = core
        self._task: asyncio.Task[None] | None = None
        self.ticks = 0
        self.last_tick_at: str | None = None

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop(), name="paopao-scheduler")

    async def stop(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._task
        self._task = None

    async def _loop(self) -> None:
        while True:
            await asyncio.sleep(CHECK_INTERVAL_SECONDS)
            self.ticks += 1
            # 单次失败不能让整个调度器停摆
            with contextlib.suppress(Exception):
                await self.tick()

    async def tick(self) -> list[dict[str, Any]]:
        """跑一轮：找出到点的任务逐个执行。返回这一轮的结果摘要。"""
        done = []
        for task in self.core.store.due_tasks():
            done.append(await self.run_task(task))
        return done

    async def run_task(self, task: dict[str, Any]) -> dict[str, Any]:
        """立即执行一个任务。

        调度器到点时用它，用户在界面上点「跑一次」也用它 ——
        两条路径共用同一段逻辑，行为不会分叉。
        """
        try:
            text = await self._generate(task["prompt"])
            self.core.store.record_task_run(task["id"], result=text)
            return {
                "id": task["id"],
                "name": task["name"],
                "ok": True,
                "result": text[:400],
            }
        except Exception as exc:  # noqa: BLE001 — 任何失败都要记下来并继续跑下一个
            message = str(exc)
            self.core.store.record_task_run(task["id"], error=message)
            return {"id": task["id"], "name": task["name"], "ok": False, "error": message}

    async def _generate(self, prompt: str) -> str:
        try:
            provider, spec = self.core.router.resolve(None)
        except LLMError as exc:
            raise RuntimeError(str(exc)) from exc

        parts: list[str] = []
        messages = [
            ChatMessage(role="system", content=SYSTEM_PROMPT),
            ChatMessage(role="user", content=prompt),
        ]
        async for chunk in provider.stream(messages, model=spec.id, temperature=0.7):
            if chunk.kind == "content":
                parts.append(chunk.text)

        text = "".join(parts).strip()
        if not text:
            raise RuntimeError("模型没有返回任何内容")
        return text

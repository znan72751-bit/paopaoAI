"""paopaoAI 核心对象。

``PaopaoAI`` 就是「产品系统」本身：它持有模型路由、记忆与工具，
对外的 API 层只跟它对话。DeepSeek 只是当前挂载的一个大脑——
换成 Qwen / GPT / 本地模型时，这个类完全不需要改动。
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, AsyncIterator

from . import __version__
from .agents import MODES
from .config import Settings, config_hint, get_settings
from .database import ConversationStore
from . import profile
from .memory import ConversationMemory
from .services.llm import LLMError, ModelRouter, build_router
from .tools import build_registry

# 裸 base64 补前缀时用的默认 MIME。
# 前端附件控件固定用 canvas 导出 image/jpeg（0.85 质量、最长边 1280），
# 所以这里写死 jpeg 是准确的，不是瞎猜。
GAME_IMAGE_PREFIX = "data:image/jpeg;base64,"


class PaopaoAI:
    #: 一次回复最多保留的历史消息条数（v0.2 会换成摘要式压缩）
    history_limit = 40

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.store = ConversationStore(self.settings.database_path)
        self.router: ModelRouter = build_router(self.settings)
        self.memory = ConversationMemory(
            self.store,
            history_limit=self.history_limit,
            # 传函数而不是字典：档案可以在界面里随时改，
            # 每次组装提示词都重新读一遍，改完立刻生效。
            profile_loader=lambda: profile.load(self.settings.database_path),
        )
        self.tools = build_registry()
        self.started_at = time.time()

    # ------------------------------------------------------------- 生命周期

    def bootstrap(self) -> None:
        self.store.init()

    def shutdown(self) -> None:
        self.store.close()

    # ------------------------------------------------------------- 元信息

    def health(self) -> dict[str, Any]:
        return {
            "status": "ok",
            "product": self.settings.project_name,
            "tagline": self.settings.tagline,
            "version": __version__,
            "uptime_seconds": round(time.time() - self.started_at, 1),
            "default_model": self.router.preferred_model(),
            "configured_models": self.router.configured_models(),
        }

    def catalog(self) -> dict[str, Any]:
        return {
            "models": self.router.catalog(),
            "modes": MODES,
            "tools": self.tools.catalog(),
            "default_model": self.router.preferred_model(),
            "settings": self.settings.public_view(),
            # 告诉前端该去哪里填 API Key。开发时是 apps/api/.env，
            # 打包后是 %APPDATA%/paopaoAI/.env —— 前端不该写死这个路径。
            "config_path": config_hint(),
        }

    # ------------------------------------------------------- 核心：流式回复

    async def stream_reply(
        self,
        *,
        conversation_id: str | None,
        message: str,
        model: str | None = None,
        mode: str = "chat",
        temperature: float = 0.7,
        thinking: bool = False,
        images: list[str] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """产出 SSE 事件字典：meta → (reasoning | delta)* → done | error。"""
        text = (message or "").strip()
        # 图片统一成完整的 data URL。
        #
        # 前端的附件控件产出的是**裸 base64**（canvas.toDataURL 之后切掉前缀），
        # 而 OpenAI vision 协议要的是 data:image/xxx;base64,... 完整形式。
        # 两边都容忍一下：有前缀就用原样，没有就按 JPEG 补上
        #（前端 canvas 固定导出 image/jpeg）。
        images = [GAME_IMAGE_PREFIX + s if not s.startswith("data:image/") else s
                  for s in (str(i).strip() for i in (images or [])) if s]
        if not text and not images:
            yield {"event": "error", "message": "消息内容不能为空。"}
            return

        # 先解析模型再落库：解析失败就不该留下一条永远没有回复的记录
        try:
            provider, spec = self.router.resolve(model)
        except LLMError as exc:
            yield {"event": "error", "message": str(exc)}
            return

        # **带图就必须是视觉模型。**
        # 不在这里挡住的话，图会被静默丢掉，用户只会觉得「它怎么没看见我的图」。
        # 这里放在落库之前，避免留下一条配了图却没人能读的记录。
        if images and not spec.vision:
            yield {
                "event": "error",
                "message": (
                    f"「{spec.label}」不支持看图。"
                    "请切到 DeepSeek Flash（支持图像理解）再发。"
                ),
            }
            return

        conversation = self.store.ensure_conversation(
            conversation_id, model=spec.id, first_message=text or "（图片）"
        )
        is_new = conversation.get("message_count", 0) == 0
        self.store.add_message(
            conversation["id"], role="user", content=text, images=images or None
        )

        yield {
            "event": "meta",
            "conversation_id": conversation["id"],
            "title": conversation["title"],
            "model": spec.id,
            "model_label": spec.label,
            "provider": provider.provider,
            "provider_label": provider.provider_label,
            "mode": mode,
            "is_new_conversation": is_new,
        }

        messages = self.memory.build(conversation["id"], mode=mode)
        collected: list[str] = []
        thinking: list[str] = []
        usage: dict[str, int] = {}

        try:
            async for chunk in provider.stream(
                messages, model=spec.id, temperature=temperature, thinking=thinking
            ):
                if chunk.kind == "usage":
                    # 用量不计入正文，只用来统计花费。
                    # 早先没有这个分支时，它会被下面的 else 当成正文吞掉。
                    if chunk.usage:
                        usage = chunk.usage
                    continue
                if chunk.is_reasoning:                    # 推理模型的思考过程单独成一种事件，前端折叠展示。
                    # 不写进聊天记录（与主流产品一致：思考过程是过程性信息，
                    # 不参与后续轮次的上下文）。
                    thinking.append(chunk.text)
                    yield {"event": "reasoning", "text": chunk.text}
                else:
                    collected.append(chunk.text)
                    yield {"event": "delta", "text": chunk.text}
        except asyncio.CancelledError:
            # 用户关掉页面 / 点了停止：把已经生成的部分存下来，别丢
            self._persist_partial(conversation["id"], collected, spec.id)
            raise
        except LLMError as exc:
            self._persist_partial(conversation["id"], collected, spec.id)
            yield {
                "event": "error",
                "message": str(exc),
                "partial": "".join(collected),
                "conversation_id": conversation["id"],
            }
            return
        except Exception as exc:  # noqa: BLE001 - 兜底，避免流中断得莫名其妙
            self._persist_partial(conversation["id"], collected, spec.id)
            yield {
                "event": "error",
                "message": f"生成回复时发生未预期错误：{exc}",
                "partial": "".join(collected),
                "conversation_id": conversation["id"],
            }
            return

        content = "".join(collected)
        stored = self.store.add_message(
            conversation["id"], role="assistant", content=content,
            model=spec.id, usage=usage,
        )
        yield {
            "event": "done",
            "conversation_id": conversation["id"],
            "message_id": stored["id"],
            "content": content,
            "model": spec.id,
            "usage": usage,
            "reasoning": "".join(thinking),
            "had_reasoning": bool(thinking),
        }

    async def reply(self, **kwargs: Any) -> dict[str, Any]:
        """非流式版本，方便在 /docs 里直接测。"""
        conversation_id = None
        collected: list[str] = []
        async for item in self.stream_reply(**kwargs):
            event = item.get("event")
            if event == "delta":
                collected.append(item["text"])
            elif event == "meta":
                conversation_id = item["conversation_id"]
            elif event == "error":
                return {
                    "ok": False,
                    "error": item["message"],
                    "partial": item.get("partial", ""),
                    "conversation_id": item.get("conversation_id") or conversation_id,
                }
        return {
            "ok": True,
            "answer": "".join(collected),
            "conversation_id": conversation_id,
        }

    # ------------------------------------------------------------- 内部

    def _persist_partial(self, conversation_id: str, collected: list[str], model: str) -> None:
        content = "".join(collected).strip()
        if not content:
            return
        try:
            self.store.add_message(
                conversation_id,
                role="assistant",
                content=f"{content}\n\n> ⚠️ 该回复因中断/报错而未完成。",
                model=model,
            )
        except Exception:  # noqa: BLE001 - 落库失败不能掩盖原始错误
            pass

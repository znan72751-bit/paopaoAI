"""模型路由：把「模型 id」映射到「某个供应商实例」。

这是 paopaoAI 不被任何单一厂商绑定的地方：

    paopaoAI Core → ModelRouter → DeepSeek / Qwen / GPT / Local Model

以后某家涨价、限流，或者用户想跑本地模型，只需要在这里注册一个新的
``BaseLLM`` 实现，上层（core / api / 前端）完全不用改。
"""

from __future__ import annotations

from typing import Any, AsyncIterator, Iterable, Sequence

from ...config import config_hint
from .base import (
    BaseLLM,
    ChatMessage,
    ModelSpec,
    ProviderNotConfigured,
    StreamChunk,
    UnknownModelError,
)


class ModelRouter:
    def __init__(
        self,
        providers: Iterable[BaseLLM],
        *,
        default_model: str = "",
    ) -> None:
        self.providers: dict[str, BaseLLM] = {p.provider: p for p in providers}
        self.default_model = default_model
        self._index: dict[str, tuple[BaseLLM, ModelSpec]] = {}
        for provider in self.providers.values():
            for spec in provider.models():
                self._index[spec.id] = (provider, spec)

    # ------------------------------------------------------------- 目录查询

    def catalog(self) -> list[dict[str, Any]]:
        """给前端的模型切换器用（含「是否已配置」）。"""
        items: list[dict[str, Any]] = []
        for provider in self.providers.values():
            for spec in provider.models():
                items.append(
                    spec.as_dict(
                        provider_label=provider.provider_label,
                        configured=provider.configured,
                    )
                )
        return items

    def configured_models(self) -> list[str]:
        return [
            model_id
            for model_id, (provider, _) in self._index.items()
            if provider.configured
        ]

    def preferred_model(self) -> str:
        """挑一个「现在就能用」的默认模型。

        优先尊重配置里的默认值，但它不可用时退回到任意一个可用模型
        （例如首次克隆、还没填任何 Key 时退回到离线自检模型）。
        """
        if self.default_model:
            entry = self._index.get(self.default_model)
            if entry and entry[0].configured:
                return self.default_model
        available = self.configured_models()
        if available:
            # 让离线自检模型排到最后，真实模型优先
            available.sort(key=lambda mid: mid.startswith("paopao-mock"))
            return available[0]
        return self.default_model

    def get_spec(self, model_id: str) -> ModelSpec | None:
        entry = self._index.get(model_id)
        return entry[1] if entry else None

    # ------------------------------------------------------------- 解析

    def resolve(self, model_id: str | None) -> tuple[BaseLLM, ModelSpec]:
        target = (model_id or "").strip() or self.preferred_model()
        entry = self._index.get(target)
        if entry is None:
            known = ", ".join(sorted(self._index)) or "（无）"
            raise UnknownModelError(f"未知模型 {target!r}。当前可用：{known}")
        provider, spec = entry
        if not provider.configured:
            alternatives = self.configured_models()
            hint = (
                "可改用：" + "、".join(alternatives)
                if alternatives
                else f"请先在 {config_hint()} 里填写对应供应商的 API Key。"
            )
            raise ProviderNotConfigured(
                f"{spec.label} 所属的 {provider.provider_label} 尚未配置密钥。{hint}"
            )
        return provider, spec

    def stream(
        self,
        model_id: str | None,
        messages: Sequence[ChatMessage],
        *,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AsyncIterator[StreamChunk]:
        provider, spec = self.resolve(model_id)

        async def generator() -> AsyncIterator[StreamChunk]:
            async for chunk in provider.stream(
                messages, model=spec.id, temperature=temperature, max_tokens=max_tokens
            ):
                yield chunk

        return generator()

    async def complete(
        self,
        model_id: str | None,
        messages: Sequence[ChatMessage],
        *,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> str:
        provider, spec = self.resolve(model_id)
        return await provider.complete(
            messages, model=spec.id, temperature=temperature, max_tokens=max_tokens
        )


__all__ = ["ModelRouter"]

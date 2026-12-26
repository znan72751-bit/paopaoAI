"""模型供应商层。

对上层只暴露 ``build_router`` 和 ``ModelRouter``，因此 core 与 API 层
不依赖任何具体厂商。
"""

from __future__ import annotations

from ...config import Settings
from .base import (
    BaseLLM,
    ChatMessage,
    LLMError,
    ModelSpec,
    OpenAICompatibleLLM,
    ProviderNotConfigured,
    StreamChunk,
    UnknownModelError,
    normalise,
)
from .deepseek import DeepSeekLLM
from .mock import MockLLM
from .qwen import QwenLLM
from .router import ModelRouter


def build_router(settings: Settings) -> ModelRouter:
    """按当前配置装配供应商集合。"""
    providers: list[BaseLLM] = [
        DeepSeekLLM(
            api_key=settings.deepseek_api_key,
            base_url=settings.deepseek_base_url,
            timeout=settings.request_timeout,
        ),
        QwenLLM(
            api_key=settings.qwen_api_key,
            base_url=settings.qwen_base_url,
            timeout=settings.request_timeout,
        ),
    ]
    if settings.expose_mock:
        providers.append(MockLLM(timeout=settings.request_timeout))
    return ModelRouter(providers, default_model=settings.default_model)


__all__ = [
    "BaseLLM",
    "ChatMessage",
    "LLMError",
    "ModelRouter",
    "ModelSpec",
    "OpenAICompatibleLLM",
    "ProviderNotConfigured",
    "StreamChunk",
    "UnknownModelError",
    "build_router",
    "normalise",
    "DeepSeekLLM",
    "QwenLLM",
    "MockLLM",
]

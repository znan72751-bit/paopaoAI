"""Qwen（阿里云百炼 / DashScope）供应商实现。

使用 DashScope 的 OpenAI 兼容模式，因此复用同一套流式实现。
只要填了 QWEN_API_KEY（或 DASHSCOPE_API_KEY），前端模型切换器里 Qwen 就会自动可用。
配置写在哪由 config.config_hint() 给出：开发时是 apps/api/.env，
打包后是用户目录下的 .env。
"""

from __future__ import annotations

from typing import Sequence

from .base import ModelSpec, OpenAICompatibleLLM


class QwenLLM(OpenAICompatibleLLM):
    provider = "qwen"
    provider_label = "Qwen"

    def models(self) -> Sequence[ModelSpec]:
        return (
            ModelSpec(
                id="qwen-plus",
                label="Qwen Plus",
                provider=self.provider,
                description="均衡型，日常对话与长文本处理",
                context_window=131_072,
            ),
            ModelSpec(
                id="qwen-max",
                label="Qwen Max",
                provider=self.provider,
                description="通义千问旗舰版，复杂任务质量更高",
                context_window=32_768,
            ),
        )

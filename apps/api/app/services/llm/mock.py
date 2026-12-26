"""离线自检供应商。

存在的意义：让「前端 → 后端 → 流式 → 落库」这条链路可以在**没有任何 API Key**
的情况下被真实验证，也方便贡献者在离线环境下开发 UI。

它同时会先吐一小段 reasoning 再吐正文，这样「思考过程」的界面
在没有 DeepSeek Reasoner 额度时也能被验证到。
"""

from __future__ import annotations

import asyncio
from typing import AsyncIterator, Sequence

from ...config import config_hint
from .base import BaseLLM, ChatMessage, ModelSpec, StreamChunk


def _slices(text: str, size: int = 4) -> list[str]:
    """按固定长度切分。

    不能用 \\S+\\s* 那种按空格切词的办法：中文没有空格，整段会被
    当成一个分片，打字机效果就没了。
    """
    return [text[i : i + size] for i in range(0, len(text), size)]


class MockLLM(BaseLLM):
    provider = "mock"
    provider_label = "本地自检"

    @property
    def configured(self) -> bool:  # 永远可用
        return True

    def models(self) -> Sequence[ModelSpec]:
        return (
            ModelSpec(
                id="paopao-mock",
                label="paopao 自检模型",
                provider=self.provider,
                description="无需密钥、不联网、不扣费，用于验证界面与流式链路",
                context_window=8_000,
            ),
        )

    async def stream(
        self,
        messages: Sequence[ChatMessage],
        *,
        model: str,
        temperature: float = 0.7,
        max_tokens: int | None = None,
        thinking: bool = False,
        reasoning_effort: str = "low",
    ) -> AsyncIterator[StreamChunk]:
        last_user = next(
            (m.content for m in reversed(list(messages)) if m.role == "user"), ""
        )
        preview = last_user.strip().replace("\n", " ")[:60]

        # 先来一小段「思考过程」，用来验证推理模型的展示效果
        thinking = (
            "（自检模式的模拟思考）我需要先确认这是一次离线自检，"
            "不联网、不消耗任何额度，然后把流式链路完整跑通，"
            "顺便确认思考过程与正文能分别渲染、分别折叠。"
        )
        for piece in _slices(thinking, 6):
            await asyncio.sleep(0.03)
            yield StreamChunk("reasoning", piece)

        reply = (
            f"这是 paopaoAI 的离线自检回复。我已收到你的消息：{preview}。\n\n"
            "当前使用的是本地自检模型，它**不联网、不消耗任何 API 额度**，"
            "只用于确认流式输出、Markdown 渲染和会话落库是否正常。\n\n"
            f"在 `{config_hint()}` 里填好 `DEEPSEEK_API_KEY` 并重启，"
            "模型切换器里就会出现真实的 DeepSeek 模型。"
        )
        for piece in _slices(reply, 4):
            await asyncio.sleep(0.022)
            yield StreamChunk("content", piece)

        # 最后补一个用量 chunk。
        #
        # 真实的厂商在 stream_options.include_usage 下会推这个，但自检模型
        # 不联网。如果这里不补，「用量统计 → 落库 → 界面显示」这条链路
        # 就只能靠花钱调真实模型才验证得到。
        #
        # 数字按字符数粗略折算（中文约 1 字 1 token，英文约 4 字符 1 token），
        # 只是为了让界面上的数字动起来，**不代表真实计费**。
        prompt_chars = sum(len(m.content) for m in messages)
        yield StreamChunk(
            "usage",
            usage={
                "prompt_tokens": max(1, prompt_chars // 2),
                "completion_tokens": max(1, (len(thinking) + len(reply)) // 2),
                "total_tokens": max(1, (prompt_chars + len(thinking) + len(reply)) // 2),
                "mock": 1,
            },
        )

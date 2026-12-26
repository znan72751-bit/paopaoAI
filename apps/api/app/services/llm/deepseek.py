"""DeepSeek 供应商实现（paopaoAI 的默认大脑）。

DeepSeek 提供 OpenAI 兼容接口，所以这里只声明模型目录。

**模型名会变**。2026-10 实测 `deepseek-chat` 与 `deepseek-reasoner` 已经
下线，官方 `/models` 只返回 `deepseek-flash` 和 `deepseek-v4-pro`。
要确认当前有哪些，用这个免费的接口（不消耗 token）：

    curl https://api.deepseek.com/models -H "Authorization: Bearer $DEEPSEEK_API_KEY"

（这个坑很隐蔽：界面只检查「有没有配 Key」，不检查模型是否存在，
所以模型下线后仍然显示「N 个模型可用」，直到真正发消息才报错。）
"""

from __future__ import annotations

from typing import Sequence

from .base import ModelSpec, OpenAICompatibleLLM


class DeepSeekLLM(OpenAICompatibleLLM):
    provider = "deepseek"
    provider_label = "DeepSeek"

    # 旧的两个模型里 deepseek-reasoner 不接受 temperature，传了会 400。
    # 现在这两个模型都支持思考/非思考两种模式（用参数切换，不是两个模型），
    # 所以不再需要按模型名排除 temperature。
    no_temperature_markers = ()

    def models(self) -> Sequence[ModelSpec]:
        return (
            ModelSpec(
                id="deepseek-flash",
                label="DeepSeek Flash",
                provider=self.provider,
                # 版本号写进描述：模型名一直叫 deepseek-flash，但背后的版本会变
                # （2026-10-17 实测已升级到 V4.1）。不写出来的话，
                # 用户没法知道自己用的到底是哪一版。
                description=(
                    "DeepSeek-V4.1-Flash-1017 · 支持看图 · 1M 上下文 · 输出上限 384K"
                ),
                context_window=1_000_000,
                max_output=393_216,   # 384K
                vision=True,
            ),
            ModelSpec(
                id="deepseek-v4-pro",
                label="DeepSeek V4 Pro",
                provider=self.provider,
                description=(
                    "DeepSeek-V4-Pro-0813 · 更强的推理与复杂任务 · 1M 上下文 · 输出上限 384K · 不支持看图"
                ),
                context_window=1_000_000,
                max_output=393_216,
                vision=False,
            ),
        )

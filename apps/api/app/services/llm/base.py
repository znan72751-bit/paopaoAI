"""模型供应商抽象层。

paopaoAI 的核心竞争力不是「比 DeepSeek 更聪明」，而是把不同的大脑接进同一套
产品系统（记忆 / Agent / 工具 / 体验）。所以这一层的唯一职责是：

    把「某家的某个模型」抽象成统一的可流式调用接口。

新增一家供应商 = 新增一个 ``BaseLLM`` 子类 + 在 router 里注册，不动其他代码。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, AsyncIterator, Iterable, Literal, Sequence

from ...config import config_hint

Role = Literal["system", "user", "assistant"]
ChunkKind = Literal["content", "reasoning", "usage"]


# --------------------------------------------------------------------- 错误


class LLMError(RuntimeError):
    """供应商调用失败（网络、限流、额度、参数等）。"""


class ProviderNotConfigured(LLMError):
    """该供应商还没有配置密钥。"""


class UnknownModelError(LLMError):
    """请求了一个模型目录里不存在的模型。"""


# --------------------------------------------------------------------- 数据


@dataclass(frozen=True)
class ChatMessage:
    role: Role
    content: str
    # 图片的 data URL 列表（data:image/png;base64,...）。
    #
    # 为什么用 data URL 而不是链接：这是一台本机应用，图片是用户自己的，
    # 走公网 URL 反而会把内容暴露给第三方存储。
    # 代价是消息体变大 —— 前端上传前会先压到 1280px、JPEG 0.85，
    # 一张图约 100~300KB，base64 后约 150~400KB。
    images: tuple[str, ...] = ()

    def as_dict(self) -> dict[str, Any]:
        if not self.images:
            return {"role": self.role, "content": self.content}
        # 有图片时 content 必须变成数组（OpenAI vision 格式），
        # 这是协议要求，不是可选项 —— 传字符串图片会被忽略。
        parts: list[dict[str, Any]] = []
        if self.content:
            parts.append({"type": "text", "text": self.content})
        for url in self.images:
            parts.append({"type": "image_url", "image_url": {"url": url}})
        return {"role": self.role, "content": parts}

    @classmethod
    def coerce(cls, raw: Any) -> "ChatMessage":
        if isinstance(raw, ChatMessage):
            return raw
        if isinstance(raw, dict):
            role = str(raw.get("role", "user"))
            content = str(raw.get("content", ""))
            if role not in ("system", "user", "assistant"):
                role = "user"
            images = raw.get("images") or ()
            if isinstance(images, str):
                images = (images,)
            return cls(role=role, content=content, images=tuple(images))  # type: ignore[arg-type]
        raise TypeError(f"无法解析为 ChatMessage: {raw!r}")


@dataclass(frozen=True)
class ModelSpec:
    """模型目录里的一项。前端模型切换器直接消费这个结构。"""

    id: str
    label: str
    provider: str
    description: str = ""
    context_window: int | None = None
    max_output: int | None = None
    # 能不能读图片。前端据此决定「附图片」按钮是否可用，
    # 以及在用户给不支持的模型附图时给出明确提示 ——
    # 而不是发出去之后由服务端报一个看不懂的错。
    vision: bool = False

    def as_dict(self, *, provider_label: str, configured: bool) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "provider": self.provider,
            "provider_label": provider_label,
            "description": self.description,
            "context_window": self.context_window,
            "max_output": self.max_output,
            "vision": self.vision,
            "configured": configured,
        }


@dataclass(frozen=True)
class StreamChunk:
    """流式增量。

    区分两种内容：推理模型（如 deepseek-reasoner）会先输出一大段
    「思考过程」，再输出真正的回答。如果不把它们分开，用户会看到
    十几秒毫无反应，以为程序卡死了。
    """

    kind: ChunkKind
    text: str = ""
    # 只有 kind == "usage" 时才有值。用 dict 而不是两个 int 字段，
    # 因为不同厂商给的计量口径不一样（有的给 cached_tokens，
    # 有的给 reasoning_tokens），硬编码字段会丢信息。
    usage: dict[str, int] | None = None

    @property
    def is_content(self) -> bool:
        return self.kind == "content"

    @property
    def is_reasoning(self) -> bool:
        return self.kind == "reasoning"


# --------------------------------------------------------------------- 基类


class BaseLLM(ABC):
    """所有模型供应商的父类。"""

    provider: str = "base"
    provider_label: str = "Base"

    def __init__(
        self,
        *,
        api_key: str = "",
        base_url: str = "",
        timeout: float = 120.0,
    ) -> None:
        self.api_key = (api_key or "").strip()
        self.base_url = (base_url or "").rstrip("/")
        self.timeout = timeout

    @property
    def configured(self) -> bool:
        """是否具备调用条件（通常是「有没有密钥」）。"""
        return bool(self.api_key)

    @abstractmethod
    def models(self) -> Sequence[ModelSpec]:
        """本供应商对外暴露的模型列表。"""

    @abstractmethod
    def stream(
        self,
        messages: Sequence[ChatMessage],
        *,
        model: str,
        temperature: float = 0.7,
        max_tokens: int | None = None,
        thinking: bool = False,
        reasoning_effort: str = "low",
    ) -> AsyncIterator[StreamChunk]:
        """流式产出增量。

        thinking=True 时先给一段 reasoning（思考过程），再给 content。
        默认 False：思考按输出 token 计费，且厂商默认是开的、档位还是
        最高的 high —— 不显式关掉的话每句话都在为「想一遍」付钱。
        """

    async def complete(
        self,
        messages: Sequence[ChatMessage],
        *,
        model: str,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> str:
        """非流式便捷方法：只拼接正文，忽略思考过程。"""
        parts: list[str] = []
        async for chunk in self.stream(
            messages, model=model, temperature=temperature, max_tokens=max_tokens
        ):
            if chunk.is_content:
                parts.append(chunk.text)
        return "".join(parts)

    # 便于在日志里定位是哪家出的问题
    def __repr__(self) -> str:  # pragma: no cover - 调试用
        return f"<{type(self).__name__} provider={self.provider} configured={self.configured}>"


# ------------------------------------------------------- OpenAI 兼容实现基类


class OpenAICompatibleLLM(BaseLLM):
    """给 OpenAI 兼容端点用的共享流式实现。

    DeepSeek、Qwen(DashScope 兼容模式)、以及未来的 GPT / 本地 vLLM 都可以
    直接继承它，只覆盖 ``models()`` 和错误文案。
    """

    #: 这些模型不接受 temperature 参数（例如推理模型），传了会报错
    no_temperature_markers: tuple[str, ...] = ()

    def _client(self):
        """惰性构造客户端，这样没装 openai 也能跑 mock 供应商。"""
        if not self.configured:
            raise ProviderNotConfigured(
                f"{self.provider_label} 未配置密钥，请在 {config_hint()} 里填写后重启。"
            )
        try:
            from openai import AsyncOpenAI
        except ImportError as exc:  # pragma: no cover
            raise LLMError(
                "缺少 openai 依赖，请先执行 pip install -r apps/api/requirements.txt"
            ) from exc
        return AsyncOpenAI(api_key=self.api_key, base_url=self.base_url, timeout=self.timeout)

    def _accepts_temperature(self, model: str) -> bool:
        lowered = model.lower()
        return not any(marker in lowered for marker in self.no_temperature_markers)

    def _explain(self, exc: Exception) -> LLMError:
        status = getattr(exc, "status_code", None)
        if status == 401:
            return LLMError(f"{self.provider_label} 鉴权失败（401）：API Key 无效或已撤销。")
        if status == 402:
            return LLMError(f"{self.provider_label} 账户余额不足（402）。")
        if status == 429:
            return LLMError(f"{self.provider_label} 触发限流（429），请稍后重试。")
        if status is not None and status >= 500:
            return LLMError(f"{self.provider_label} 服务端错误（{status}），请稍后重试。")
        return LLMError(f"{self.provider_label} 调用失败：{exc}")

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
        client = self._client()
        kwargs: dict[str, Any] = {
            "model": model,
            "messages": [m.as_dict() for m in messages],
            "stream": True,
            # 思考模式**默认是开启的，而且默认 effort 是 high**
            # （DeepSeek 官方文档）。思考过程按输出 token 计费，
            # 所以不显式关掉的话，每句话都在为「想一遍」付钱。
            # 这里默认关，由界面上的「深度思考」开关显式打开。
            "extra_body": {"thinking": {"type": "enabled" if thinking else "disabled"}},
        }
        if thinking:
            kwargs["reasoning_effort"] = reasoning_effort
        if self._accepts_temperature(model) and not thinking:
            # 思考模式不支持 temperature（传了不报错但无效），
            # 所以开启思考时干脆不传，避免让人以为它生效了。
            kwargs["temperature"] = temperature
        if max_tokens:
            kwargs["max_tokens"] = max_tokens
        # 让厂商在流末尾多推一个只带 usage 的 chunk。
        # 不加这个的话流式请求拿不到 token 数，界面上就没法显示用量。
        kwargs["stream_options"] = {"include_usage": True}
        try:
            stream = await client.chat.completions.create(**kwargs)
            async for chunk in stream:
                # 带 include_usage 时，最后一个 chunk 的 choices 是空数组、
                # 只带 usage —— 早先这里直接 continue 把它跳过了，用量就丢了。
                usage = getattr(chunk, "usage", None)
                if usage is not None:
                    yield StreamChunk("usage", usage=_usage_dict(usage))

                choices = getattr(chunk, "choices", None)
                if not choices:
                    continue
                delta = choices[0].delta

                # 推理模型（deepseek-reasoner 等）会先把思考过程放在
                # reasoning_content 里流式吐出来，再输出正文 content。
                reasoning = getattr(delta, "reasoning_content", None)
                if reasoning:
                    yield StreamChunk("reasoning", reasoning)

                text = getattr(delta, "content", None)
                if text:
                    yield StreamChunk("content", text)
        except LLMError:
            raise
        except Exception as exc:  # noqa: BLE001 - 统一翻译成 LLMError
            raise self._explain(exc) from exc


def _usage_dict(usage: Any) -> dict[str, int]:
    """把厂商返回的 usage 对象摊平成字典，只留下数字字段。

    各家字段名不完全一致（prompt_tokens / input_tokens 等），
    所以不写死键名，有什么留什么。
    """
    out: dict[str, int] = {}
    for key in (
        "prompt_tokens", "completion_tokens", "total_tokens",
        "input_tokens", "output_tokens",
        "prompt_tokens_details", "completion_tokens_details",
    ):
        value = getattr(usage, key, None)
        if value is None:
            continue
        if isinstance(value, int):
            out[key] = value
        else:
            # 形如 prompt_tokens_details.cached_tokens 的嵌套结构
            for sub in ("cached_tokens", "reasoning_tokens"):
                inner = getattr(value, sub, None)
                if isinstance(inner, int):
                    out[f"{key}.{sub}"] = inner
    return out


def normalise(messages: Iterable[Any]) -> list[ChatMessage]:
    return [ChatMessage.coerce(item) for item in messages]

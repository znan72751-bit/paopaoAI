"""请求 / 响应模型。"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Mode = Literal["chat", "agent", "critique"]


class ChatRequest(BaseModel):
    # 允许空字符串：**只发图片不写字是合法的**（截图后直接问「这是什么」）。
    # 「文字和图片不能同时为空」这个校验放在 core.stream_reply 里做，
    # 因为那里才知道有没有图 —— 放在这里会因为 min_length=1 把纯图片消息挡掉。
    message: str = Field(default="", description="用户这一轮说的话；可以只发图片")
    conversation_id: str | None = Field(
        default=None, description="续聊时带上；为空则新建会话"
    )
    model: str | None = Field(default=None, description="留空则用服务端默认模型")
    mode: Mode = Field(default="chat", description="chat=对话模式，agent=Agent 模式，critique=审美直评模式")
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    thinking: bool = Field(
        default=False,
        description=(
            "是否开启思考模式。**默认关闭**：厂商默认是开的、档位还是最高的 high，"
            "而思考过程按输出 token 计费 —— 不显式关掉的话每句话都在为「想一遍」付钱。"
        ),
    )
    # 图片 data URL 列表。只有视觉模型（deepseek-flash）能用；
    # 选了不支持的模型时后端会返回明确错误，而不是把图默默丢掉。
    # 上限 6 张：再多就超出实际用途，而且 base64 后请求体会非常大。
    images: list[str] = Field(
        default_factory=list, max_length=6, description="图片 data URL 列表"
    )


class ChatResponse(BaseModel):
    ok: bool
    answer: str = ""
    error: str | None = None
    partial: str = ""
    conversation_id: str | None = None


class ConversationCreate(BaseModel):
    title: str = Field(default="新对话", max_length=120)
    model: str | None = None


class ConversationRename(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)


class LibraryFileCreate(BaseModel):
    """存入资料库的文本文件。

    content 上限在接口层校验（见 api/library.py 的 MAX_BYTES）——
    放这里当 max_length 的话，超限报的是 pydantic 的通用错误信息，
    不如自己抛一个说清楚「多大、上限多少」的中文提示。
    """

    name: str = Field(default="未命名.txt", max_length=200)
    content: str = Field(default="")


class TaskCreate(BaseModel):
    """新建定时任务。

    interval_minutes **刻意不加 ge/le** —— 加了的话越界会在 pydantic 层
    被拦下，返回一坨 [{"type":"greater_than_equal",...}] 的英文结构，
    用户看不懂。范围校验放在接口层（见 api/tasks.py），才能给出中文提示。
    与 LibraryFileCreate 的 MAX_BYTES 是同一个取舍。
    """

    name: str = Field(default="未命名任务", max_length=120)
    prompt: str = Field(..., min_length=1, max_length=4000, description="每次跑什么")
    interval_minutes: int = Field(..., description="间隔多少分钟，范围在接口层校验")


class TaskToggle(BaseModel):
    enabled: bool

class ProjectCreate(BaseModel):
    """新建项目。name 不用 Field(min_length=1)：
    那样空名字会返回一坨英文校验错误，而用户只是忘了填。
    空值检查放到接口里，才能给出中文提示。"""

    name: str = ""
    brief: str = ""


class ProjectUpdate(BaseModel):
    name: str | None = None
    brief: str | None = None
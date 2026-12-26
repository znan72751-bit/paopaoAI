"""每日灵感简报。

**它和「让通用 AI 想三个点子」的区别在哪：**

普适的 AI 只能给你泛泛的「结合传统文化」「注重年轻化」这种谁都能说的话。
而 paopaoAI 知道你**手上正在做什么项目**、**你的人设和忌讳是什么** ——
所以它能说的是「你那个端午文创，昨天定的调性是国潮不土，
那这三个方向里第二个和它冲突，先说清楚」。

这就是本地应用能给、云端通用助手给不了的东西：**上下文在你手里**。

简报的输入刻意只有两样：
  1. 风格档案（你是谁、什么审美、不想要什么）
  2. 正在进行的项目（名字 + 背景）

不塞聊天记录 —— 那会让提示词爆炸，而且大部分历史消息和「今天该做什么」
没有关系。
"""

from __future__ import annotations

from typing import Any

SYSTEM = """你是 paopaoAI，正在给使用者写一份**每日灵感简报**。

这不是一篇通用文章，是给**这一个具体的人**今天开工前看的东西。
所以：

- 每一条都必须能看出「为什么是这个方向」，理由要具体到
  他的领域、他手上正在做的项目、或者当下能观察到的现象。
- **不要写那种换个人也成立的话。** 「结合传统文化、注重年轻化」
  这类放在任何一份简报里都通顺的句子，等于没写。
- 三个方向要**真的不同**，不要是同一个想法的三种说法。
- 如果他手上的某个项目已经有明确调性，**不要给出和它冲突的方向**；
  拿不准就明说「这条和你 X 项目的调性可能冲突」。
- 每条给一个**可执行的下一步**（今天就能动手做的那种），
  不要停在「可以考虑…」。

输出格式：

## 今天可以做的三件事

### 1. 标题
**为什么**：一句具体的理由。
**今天就能做**：一个动作。

### 2. …
### 3. …

最后不要写总结、不要写鼓励的话。写完就停。
"""


def build_user_message(profile: dict[str, str], projects: list[dict[str, Any]]) -> str:
    """把「你是谁」和「你在做什么」拼成简报的输入。"""
    lines: list[str] = []

    if any(profile.values()):
        lines.append("## 关于我")
        for key, label in (
            ("identity", "我是谁"),
            ("style", "我的风格"),
            ("palette", "配色偏好"),
            ("avoid", "别这么干"),
            ("extra", "其它"),
        ):
            value = (profile.get(key) or "").strip()
            if value:
                lines.append(f"- {label}：{value}")
    else:
        lines.append("## 关于我\n（还没填风格档案）")

    lines.append("")
    lines.append("## 我手上正在做的项目")
    active = [p for p in projects if (p.get("name") or "").strip()]
    if active:
        for project in active:
            brief = (project.get("brief") or "").strip() or "（还没写背景）"
            lines.append(f"- **{project['name']}**：{brief}")
    else:
        lines.append("（还没有建项目）")

    lines.append("")
    lines.append(
        "给我一份今天的灵感简报，三条方向。"
        "如果我手上有项目，**优先围绕它们**；没有的话就给三个和我领域相关的新方向。"
    )
    return "\n".join(lines)

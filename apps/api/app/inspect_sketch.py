"""解析 .sketch 文件，提取尺寸、字体清单、色板。

**这仍然是「本地」的**：文件发到你自己的电脑上的后端（127.0.0.1 或你自己的
局域网地址），解析也在这里完成。它不会被送到 DeepSeek 或任何外部服务。

为什么不在前端做：.sketch 是个 ZIP，浏览器里解压要额外的库（而现在的前端
是零依赖的）。而后端本来就是 Python，zipfile 是标准库。
"""

from __future__ import annotations

import io
import json
import zipfile
from typing import Any

MAX_BYTES = 64 * 1024 * 1024  # 设计文件可能很大，但 64MB 以上就不正常了


def _rgb(color: dict[str, Any] | None) -> str | None:
    """Sketch 的颜色是 0..1 的浮点，转成 #RRGGBB。"""
    if not isinstance(color, dict):
        return None
    try:
        r = round(float(color.get("red", 0)) * 255)
        g = round(float(color.get("green", 0)) * 255)
        b = round(float(color.get("blue", 0)) * 255)
    except (TypeError, ValueError):
        return None
    return f"#{r:02X}{g:02X}{b:02X}"


def _walk(node: Any, visit) -> None:
    """深度遍历图层树。"""
    if isinstance(node, dict):
        visit(node)
        for child in node.get("layers") or []:
            _walk(child, visit)
    elif isinstance(node, list):
        for item in node:
            _walk(item, visit)


def _fonts_of(layer: dict[str, Any]) -> list[str]:
    """从文本图层里抠出字体名。

    Sketch 把字体放在 attributedString 里，而且**按字符分段** ——
    一段文字里可能有多种字体。所以要遍历所有 attributes，
    不能只看第一个。
    """
    found: list[str] = []
    attributed = layer.get("attributedString")
    if not isinstance(attributed, dict):
        return found
    for run in attributed.get("attributes") or []:
        attrs = (run or {}).get("attributes") or {}
        font = attrs.get("MSAttributedStringFontAttribute") or {}
        name = (font.get("attributes") or {}).get("name")
        if name:
            found.append(str(name))
    return found


def inspect(data: bytes) -> dict[str, Any]:
    """解析一个 .sketch 文件。"""
    if len(data) > MAX_BYTES:
        raise ValueError(f"文件太大了（{len(data) // 1048576} MB），设计文件一般没这么大")

    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ValueError("这不是一个有效的 .sketch 文件（它应该是个 zip 包）") from exc

    names = archive.namelist()
    if "document.json" not in names:
        raise ValueError("这个 zip 里没有 document.json，不像是 Sketch 文件")

    colors: dict[str, int] = {}
    fonts: dict[str, int] = {}
    artboards: list[dict[str, Any]] = []
    layer_count = 0
    text_layers = 0

    def visit(layer: dict[str, Any]) -> None:
        nonlocal layer_count, text_layers
        layer_count += 1

        cls = layer.get("_class")
        frame = layer.get("frame") or {}


        # 颜色：所有 fills 都算
        style = layer.get("style") or {}
        for fill in style.get("fills") or []:
            hexv = _rgb((fill or {}).get("color"))
            if hexv:
                colors[hexv] = colors.get(hexv, 0) + 1

        # 字体：只从文本图层取
        if cls == "text":
            text_layers += 1
            for name in _fonts_of(layer):
                fonts[name] = fonts.get(name, 0) + 1

    for name in names:
        if name == "document.json" or name.startswith("pages/"):
            try:
                payload = json.loads(archive.read(name).decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue

            # **画板 = 页面的直接子层**，而不是「_class == artboard 的层」。
            #
            # 这个判断方式是被真实文件纠正过来的：用户那份设计稿里，
            # 画板的 _class 根本不是 artboard（是 group），按类名找的话
            # 会得出「0 个画板」—— 而实际上里面有 4 个手机屏和 1 个桌面稿。
            #
            # 这个坑我踩过两次：第一次是探测脚本只认 artboard 类名，
            # 得出「没有手机设计稿」的错误结论。
            if isinstance(payload, dict) and isinstance(payload.get("layers"), list):
                for child in payload["layers"]:
                    if not isinstance(child, dict):
                        continue
                    frame = child.get("frame") or {}
                    w = round(frame.get("width") or 0)
                    h = round(frame.get("height") or 0)
                    if w > 8 and h > 8:
                        artboards.append({"name": child.get("name") or "（未命名）",
                                          "width": w, "height": h})

            _walk(payload, visit)

    # 只列出真正是文字的字体名，把 Sketch 内部的占位去掉
    real_fonts = [
        {"name": n, "count": c}
        for n, c in sorted(fonts.items(), key=lambda kv: -kv[1])
        if "SF" not in n or "Sketch" not in n
    ]

    return {
        "artboards": sorted(artboards, key=lambda a: -(a["width"] * a["height"]))[:20],
        "artboard_count": len(artboards),
        "fonts": real_fonts[:20],
        "font_count": len(real_fonts),
        "colors": [
            {"hex": h, "count": c}
            for h, c in sorted(colors.items(), key=lambda kv: -kv[1])[:12]
        ],
        "color_count": len(colors),
        "layer_count": layer_count,
        "text_layer_count": text_layers,
        "page_count": len([n for n in names if n.startswith("pages/")]),
    }

"""生成安卓应用图标 —— 和电脑端保持一致。

安卓的图标体系比桌面复杂，这套做法是官方的「自适应图标」：

  background  纯色或图案，会被系统裁成各种形状（圆、方、水滴…）
  foreground  前景图案，**必须画在中间 66dp 的安全区内**
              因为系统可能把四周裁掉，画到边上就会被切

所以前景图不能直接把整张图拉满 —— 那是新手最常犯的错：
图标在圆角裁切下缺一块。这里把吉祥物缩到画布的 58%，居中。

另外还要给老系统（安卓 7 及以下）准备两份位图图标：
  ic_launcher.png        方形
  ic_launcher_round.png  圆形（需要自己挖成圆的）

用法：python make-android-icons.py
"""

import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "android", "app", "src", "main", "res")
ASSETS = os.path.join(HERE, "apps", "web", "assets")

# 应用的底色，和 design token 里的 --lavender 一致
BACKGROUND = (234, 240, 251, 255)  # #eaf0fb

# 各密度的像素尺寸
LEGACY = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
# 自适应图标的前景/背景是 108dp
ADAPTIVE = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def load_foreground():
    """带透明通道的吉祥物。用它而不是 app-icon.png —— 后者自带底色，
    叠在背景层上会出现一个方形的色块边缘。"""
    path = os.path.join(ASSETS, "app-icon-transparent.png")
    image = Image.open(path).convert("RGBA")
    # 裁掉四周透明边，好让缩放比例可预期
    bbox = image.getbbox()
    return image.crop(bbox) if bbox else image


def fit(image, box, ratio):
    """等比缩放到 box*ratio，并在 box 里居中"""
    target = int(box * ratio)
    w, h = image.size
    scale = target / max(w, h)
    resized = image.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    canvas = Image.new("RGBA", (box, box), (0, 0, 0, 0))
    canvas.paste(resized, ((box - resized.width) // 2, (box - resized.height) // 2), resized)
    return canvas


def make_round(image):
    """挖成圆形。ic_launcher_round 是给老系统的，它不会帮你裁。"""
    size = image.size[0]
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(image, (0, 0), mask)
    return out


def main():
    fg = load_foreground()
    print(f"  前景源图: {fg.size}")

    for density, size in ADAPTIVE.items():
        folder = os.path.join(RES, f"mipmap-{density}")
        os.makedirs(folder, exist_ok=True)

        # 前景层：缩到 58%，留足安全区（系统最多裁到中间 66dp）
        foreground = fit(fg, size, 0.58)
        foreground.save(os.path.join(folder, "ic_launcher_foreground.png"))

        # 背景层：铺满，纯色
        background = Image.new("RGBA", (size, size), BACKGROUND)
        background.save(os.path.join(folder, "ic_launcher_background.png"))
        print(f"  {density}: 前景/背景 {size}px")

    for density, size in LEGACY.items():
        folder = os.path.join(RES, f"mipmap-{density}")
        os.makedirs(folder, exist_ok=True)

        # 老系统的图标是「整张图」，所以底色要自己带上
        base = Image.new("RGBA", (size, size), BACKGROUND)
        # 这里可以放宽一些（不需要安全区），但要留一点边距
        logo = fit(fg, size, 0.74)
        base.paste(logo, (0, 0), logo)
        base.save(os.path.join(folder, "ic_launcher.png"))

        make_round(base).save(os.path.join(folder, "ic_launcher_round.png"))
        print(f"  {density}: 方形/圆形 {size}px")

    # 背景色资源（自适应图标引用它）
    values = os.path.join(RES, "values")
    os.makedirs(values, exist_ok=True)
    with open(os.path.join(values, "ic_launcher_background.xml"), "w", encoding="utf-8") as handle:
        handle.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<!-- 由 make-android-icons.py 生成；改颜色请改那个脚本的 BACKGROUND -->\n"
            "<resources>\n"
            "    <color name=\"ic_launcher_background\">#EAF0FB</color>\n"
            "</resources>\n"
        )
    print("  背景色资源已写入")

    # 已经存在的前景矢量图（drawable-v24/ic_launcher_foreground.xml）会和
    # 我们生成的 PNG 冲突，删掉它，让自适应图标只用位图前景
    conflict = os.path.join(RES, "drawable-v24", "ic_launcher_foreground.xml")
    if os.path.exists(conflict):
        os.remove(conflict)
        print("  已移除会冲突的矢量前景图")


if __name__ == "__main__":
    main()
    print("完成")

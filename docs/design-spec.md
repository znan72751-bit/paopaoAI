# Sketch 设计规格（自动提取，勿手改）

来源：paopaoAI 设计文件（Sketch 2025.1.3）
提取工具：`tools/parse-sketch.mjs`、`tools/sketch-to-svg.mjs`

## 两个页面

| 页面 | 内容 |
| --- | --- |
| `app` | 4 个移动端屏幕（430×932，iPhone 15 Pro Max）+ iOS 键盘组件 |
| `网页` | 1 个桌面画布 2468×1388（当前实现目标） |

## 字体

| 字体 | 用途 |
| --- | --- |
| `Alimama FangYuanTi VF-Bold-Square` | 大标题「Hi，想了解些什么呢？」等圆润粗体 |
| `Alimama FangYuanTi VF-SemiBold` | 次级标题 |
| `Noto Sans-Regular` | 西文正文 |
| `Noto Sans Arabic ExtraCondensed-Black` | PAOPAO 字标（超窄黑体） |
| `PingFang SC` | 网页页中文正文 |

## 颜色（按使用频次）

| 色值 | 次数 | 用途推断 |
| --- | --- | --- |
| `#86A7D7` | 98 | 主导蓝：导航文字、图标 |
| `#FFFFFF` | 100 | 卡片底 |
| `#C9DAF0` | 29 | 浅蓝：激活胶囊底、描边 |
| `#CBF4FF` | 8 | 高光冰蓝 |
| `#697FA2` | 9 | 深色文字 |
| `#7692BB` | 7 | 图标蓝 |
| `#E7EEF7` / `#F8FDFF` | 2 / 1 | 浅底 |

强调色（少量）：`#8848F9`（紫）`#4E98F9`（蓝）`#F9455B`（红）`#0A59F7`（深蓝）

## 桌面布局关键尺寸（画布 2468×1388）

| 元素 | 位置 / 尺寸 |
| --- | --- |
| 主卡片 | 2402×1329 @(33,31)，圆角 |
| 侧边栏 | 519×1329 @(33,31) |
| 搜索框 | 495×68 @(46,143) |
| 激活胶囊 | 479×58 @(53,238) |
| 导航项 y | 321 / 402 / 489 / 575 |
| 吉祥物 | 368×396 @(1234,266) |
| 大标题 | 990×227 @(985,638) |
| 输入胶囊 | 1494×115 @(733,1113)，全圆角 r=57 |
| 「+」圆钮 | 93×91 @(766,1124) |
| 语音圆钮 | 102×100 @(2101,1115) |
| PAOPAO 字标 | 221×45 @(99,1277)，6 个独立字形 |

## 与当前实现的差异

导航是 **5 项**：`主页` / `定时任务` / `skill-连接器` / `资料库` / `生成图片/视频`，
底部是 `PAOPAO` 字标 + 齿轮设置。当前 paopaoAI 是 `对话/Agent/记忆/设置`，需重做 IA。

设计里还包含截图之外的内容：加号菜单（`相机`/`图片`/`文件`/`插件`）、`深度思考` 开关，
以及商业分层（`普通paopao` / `PaoPao Pro` / `Super PaoPao Pro` / 企业版）。

## 已知提取限制

### 图标（部分手绘）

`Filled/home`、`Filled/folder`、`Filled/album`、`Filled/setting`、`Filled/search`
等图标是带布尔运算（Union / Subtract）的 shapeGroup。

**关键事实：Sketch 只存运算类型（`booleanOperation` 字段），不存解算后的几何**，
运算数就是子形状。所以导出器只能拿到「两个矩形 + 一个并集标记」，拿不到并集的结果。

早先的导出器把布尔组的整棵子树 `join(' ')` 成一条 `<path>` 并统一用
`fill-rule="nonzero"`，重叠区域按环绕方向互相抵消——房子只剩一个屋顶三角形，
文件夹变成方块。（这里曾经把原因写成「缠绕方向无法映射到 fill-rule」，是错的；
真正的原因是那个合并逻辑，已在 `tools/sketch-to-svg.mjs` 修掉。）

改成每个子形状单独成一条 `<path>`（画家算法等价于并集）之后：

| 图标 | 结果 |
| --- | --- |
| `Filled/bell-ring_on`、`组合 18` 的链环 | ✅ 正确导出，已在 `icons.js` 里使用 |
| `Filled/home` | 🟡 有轮廓，屋顶仍不完整 |
| `Filled/folder`、`Filled/search` | ❌ 仍不对（后者还会因 `fillOf` 返回 none 而落到兜底黑色） |

**仍手绘的**：`home` / `folder` / `media` / `search` / `gear`。
要完全还原需要实现布尔计算几何（并/差/交），属于独立工程。

### 吉祥物与字标

已成功导出到 `apps/web/assets/brand/`。吉祥物另外走了一条路：
`bubble-robot-editable.ai` 是「裁剪 + 轴向渐变着色」的 PDF，
直接解析着色字典转成了真 SVG（5.7 KB），见 `assets/fonts/README.md` 同级的说明。

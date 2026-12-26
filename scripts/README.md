# 自检脚本

改完代码跑一遍，比手点快，也比手点可靠。

| 脚本 | 依赖 | 作用 |
| --- | --- | --- |
| `check-module-graph.mjs` | **零依赖**（只要 Node） | 复刻浏览器规则遍历 ES Module 依赖树，校验每个模块的 MIME 与路径 |
| `verify-api.mjs` | **零依赖** | 后端端到端：SSE 流式、错误路径、落库、多轮上下文、删除 |
| `verify-e2e.mjs` | 需要 `jsdom` | 前端端到端：外壳渲染、真实发送、思考过程、落库、深链接、深度思考、加号菜单、新建对话、资料库 |
| `verify-library.mjs` | **零依赖** | 资料库接口：增删查、上限拒绝、列表不含正文 |

## 用法

先启动后端（**别用生产数据库**，会被写入测试会话）：

```powershell
cd apps\api
$env:PAOPAO_DATABASE = "$PWD\..\..\..\test.db"   # 隔离数据库
$env:PAOPAO_DEFAULT_MODEL = "paopao-mock"        # 不消耗真实额度
.venv\Scripts\python.exe -m uvicorn app.main:app --port 8001
```

然后另开一个终端：

```powershell
node scripts/check-module-graph.mjs http://127.0.0.1:8001
node scripts/verify-api.mjs        http://127.0.0.1:8001
```

`verify-e2e.mjs` 还需要 jsdom（项目本体零依赖，所以它放在桌面外壳的依赖里）：

```powershell
cd desktop
pnpm add -D jsdom
cd ..
node scripts/verify-e2e.mjs http://127.0.0.1:8001
```

## 为什么需要 verify-e2e

`check-module-graph.mjs` 只能证明「模块能加载」。它证明不了**加载之后行为对不对**——
流式有没有逐块渲染、思考过程会不会折叠、消息有没有落库。这些只有把真实 DOM 跑起来才测得到。

之前三个只在真实环境暴露的缺陷（Windows 的 .js MIME、`[hidden]` 被覆盖、停止按钮不消失），
前两个是模块图检查抓到的，第三个是肉眼看到的——**jsdom 测不到 CSS**，这点要记住。

## 退出码

三个脚本都用 `process.exitCode`，成功 `0`、失败 `1`，可以直接当 CI 门禁。

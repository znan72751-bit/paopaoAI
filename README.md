<img src="apps/web/assets/app-icon.png" alt="paopaoAI" width="108">

# paopaoAI · 泡泡

Windows 桌面上的创作助手。可以边做设计边向桌宠提问，贴一张设计稿讨论配色和排版，或让泡泡在工作模式下观察画面变化。

**[桌面端](desktop/) · [工作模式](docs/工作模式.md) · [图片识别](docs/图片识别.md) · [本地生图](docs/本地生图.md) · [模型与许可](models/NOTICE.txt)**

## 从源码运行

在 Windows x64 上准备 Python 3.12、Node.js 24 和 npm。进入项目根目录执行以下 PowerShell 命令。

```powershell
python -m venv apps/api/.venv
.\apps\api\.venv\Scripts\python.exe -m pip install -r apps/api/requirements.txt
npm --prefix desktop install
npm --prefix desktop start
```

首次启动可用 `paopao-mock` 检查对话流程。需要云端对话时，将根目录的 `.env.example` 复制为 `.env`，自行填写 DeepSeek 或通义千问密钥，重启应用。云端提供方会收到对应请求。云端模型权重和密钥不在项目中。

也可以单独运行 `.\apps\api\.venv\Scripts\python.exe apps/api/run.py`，在浏览器打开 http://127.0.0.1:8000 。桌宠、自动看屏和本地生图依赖桌面端。

## 本地模型

| 用途 | 文件来源 | 许可与体积 |
| --- | --- | --- |
| 图片问答、工作模式、提示词转换 | [Qwen3.5 4B · Ollama GGUF](https://ollama.com/library/qwen3.5:4b)，含视觉投影 | [Apache 2.0](models/Qwen-LICENSE.txt)，约 3.32 GB |
| 文生图、参考图重绘 | [Anima Base v1.0](https://huggingface.co/circlestone-labs/Anima)，配套 Qwen 0.6B 文本编码器与图像 VAE | [CircleStone Labs 非商业许可](models/Anima-LICENSE.md)，约 5.63 GB |

**Anima 仅供许可允许的非商业、非生产用途。** 使用前阅读 [NOTICE](models/NOTICE.txt) 与完整协议。相关权利由 CircleStone Labs LLC 直接授予，项目的 MIT 许可不覆盖第三方模型。仅使用 Qwen 时省略 `--anima`。

运行下列命令之一。默认从上游下载，逐个核对大小和 SHA-256。离线还原时把分包放在同一个文件夹，保留文件名，无需手动解压。安装目录已有其他版本时脚本会停止，请使用新的空目录，或在备份后处理。

```powershell
# 仅安装本地看图模型
python models/install.py

# 同时安装看图和生图权重
python models/install.py --anima

# 或从 GitHub Releases 的 models-1 下载分包后，指定本地目录恢复
python models/install.py --offline D:\paopao-parts --anima

# 只校验已经安装的模型与配置
python models/install.py --check --anima
```

### 运行器

1. 从 [Ollama 的官方发布页](https://github.com/ollama/ollama/releases) 获取支持 Qwen3.5 的 Windows x64 便携版（模型要求至少 0.30.0）。把 `ollama.exe` 和配套的 `lib` 放到 `local-ai/` 下。泡泡会按需启动本地服务，端口为 11435。
2. 如需 Anima，准备 Git、Python 3.12 和兼容的 GPU 驱动。下列命令使用独立的虚拟环境。先按 [PyTorch](https://pytorch.org/get-started/locally/) 的指引在该环境中装好与显卡匹配的 torch 和 torchvision。

```powershell
git clone --depth 1 --branch v0.41.0 https://github.com/Comfy-Org/ComfyUI.git local-ai/comfy/comfyui
python -m venv local-ai/comfy/venv
# 请用下方同一个 python 安装对应的 GPU 版 PyTorch，再继续
.\local-ai\comfy\venv\Scripts\python.exe -m pip install -r local-ai/comfy/comfyui/requirements.txt
```

3. 重启桌面端。生图进程按需监听本机 8191 端口。若将运行器另存，在启动前设置 `$env:PAOPAO_LOCAL_AI_DIR` 并向模型脚本传入同一路径的 `--root`。运行器、依赖和模型都不会打进应用安装包。
4. 连续语音识别使用 Windows 语音组件，请检查对应语言包、麦克风权限和扬声器。工作模式会读取屏幕，请先关闭敏感窗口，在需要时启用，完成后停止。

## 开发与测试

- `apps/web` 为原生前端和桌宠界面，`apps/api` 为 FastAPI、SQLite 与模型路由，`desktop` 为 Electron 主进程。
- `android` 包含 Capacitor 客户端源码。先在项目根目录运行 `npm ci` 和 `npx cap sync android`。用 Gradle 8.2.1 重新生成 wrapper 或用 Android Studio 配置构建环境。没有附带签名密钥和 APK。
- 单独启动后端后，使用测试数据库运行 `node scripts/check-module-graph.mjs` 与 `node scripts/verify-api.mjs`。工作模式测试可单独运行 `node scripts/verify-work-mode.cjs`。
- Windows 打包见 [桌面说明](desktop/README.md)。部分设计文档保留历史方案，以当前代码和模型清单为准。

## 隐私与许可

对话、个人档案、资料库、配对信息和密钥由使用者自行管理。分享前排除 `.env`、用户目录、数据文件、浏览器缓存和日志。默认只在本机运行，勿直接向公网开放后端。屏幕、麦克风和本地资料可能包含敏感内容，请在获得授权的环境中使用。

原创代码按 [MIT](LICENSE) 发布。依赖、第三方模型按各自许可使用。原设计中的阿里妈妈方圆体未随仓库分发，界面会回退到本机字体。
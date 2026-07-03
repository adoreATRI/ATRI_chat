# ATRI Chat

[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38BDF8?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-GPL--3.0-green.svg)](LICENSE)

ATRI Chat 是一个本地部署的视觉小说式 AI 角色聊天页面。主机负责保存密钥、数据库、素材和语音服务，手机或平板只需要在局域网打开浏览器访问。

本项目基于 [QiuSui1145/GWC](https://github.com/QiuSui1145/GWC) 二次开发，README 结构参考 [huoshen80/ReinaManager](https://github.com/huoshen80/ReinaManager)，本地语音推理基于 [fishaudio/Bert-VITS2](https://github.com/fishaudio/Bert-VITS2) v2.3。

## Stacks

- React 18
- Vite 8
- Tailwind CSS 4
- Node.js 22.12+
- SQLite via `node:sqlite`
- OpenAI-compatible API proxy
- Bert-VITS2 local TTS

## Features

- 视觉小说式对话、会话、截图存档、手动存档、快存和长期记忆。
- 存档支持改名、删除、锁定和收藏，标题页 Load 会进入只读读取视图；每个存档携带独立日记。
- 记忆与日记可放入游戏快捷栏；日记按每天一篇整理，持续融合当天对话，重点记录重要内容，轻描或忽略普通寒暄。
- 主机代理 DeepSeek / OpenAI 兼容接口，浏览器端不暴露 API Key。
- 背景图、BGM、标题图、Live2D 模型和默认界面设置可随仓库分发。
- 流式中文回复，并提前切句生成日语朗读稿，降低语音等待时间。
- Bert-VITS2 本地 TTS 与 Live2D 口型同步。
- `Data/` 支持资料包导入导出，方便跨机器部署。

## Start

### Linux / macOS

```bash
git clone https://github.com/adoreATRI/ATRI_chat.git
cd ATRI_chat
npm install
cp Data/config/secret.env.example Data/config/secret.env
```

编辑 `Data/config/secret.env`：

```dotenv
AI_BASE_URL=https://api.deepseek.com
AI_API_KEY=YOUR_API_KEY
```

启动：

```bash
npm start
```

### Windows

先安装 Node.js 22.12+。如需本地语音，还需要 Python 3.10 和可用的 ATRI 音色权重。

```powershell
git clone https://github.com/adoreATRI/ATRI_chat.git
cd ATRI_chat
.\scripts\windows-setup.ps1
.\scripts\windows-start.ps1
```

也可以双击：

```text
scripts/windows-setup.bat
scripts/windows-start.bat
```

启用 Bert-VITS2 时，先放入音色文件：

```text
Data/tts/bert-vits2/ATRI/
  config.json
  G_25000.pth
```

然后执行：

```powershell
.\scripts\windows-setup.ps1 -SetupTts -Device cuda
```

无 NVIDIA 显卡时使用 `-Device cpu`。

访问地址：

```text
http://127.0.0.1:8620
http://<主机局域网 IP>:8620
```

端口和监听地址在 `Data/config/app.json` 中调整。

## Data

仓库会提交当前可公开分发的背景、BGM、标题图、Live2D 模型和默认设置：

```text
Data/assets/
Data/bootstrap/assets.json
Data/config/app.json
Data/config/*.example
```

不会提交：

```text
Data/config/secret.env
Data/database/
Data/tts/
Data/backups/
services/Bert-VITS2/
```

其中 `secret.env` 存放大模型 API，`database/` 存放聊天记录和存档，`tts/` 存放语音权重。新机器首次启动会读取 `Data/bootstrap/assets.json`，自动注册仓库内置素材。

## Data Package

导出资料包：

```bash
npm run data:export -- --output ./exports/ATRI_Data.zip
```

默认排除 API Key。私人离线备份才使用：

```bash
npm run data:export -- --output ./exports/ATRI_Data_private.zip --include-secret
```

导入资料包：

```bash
npm run data:import -- ./exports/ATRI_Data.zip
```

一键部署完整资料包：

```bash
npm run deploy -- --data ./ATRI_Data.zip --device cuda
```

仅部署网页和公开素材时可加 `--without-tts`，之后再单独放入音色并运行 `npm run setup:tts`。

## Scripts

- `npm run dev`：启动 Vite 开发服务。
- `npm run build`：构建前端页面。
- `npm run lint`：执行 ESLint 检查。
- `npm run serve`：仅启动网页和 API 主机。
- `npm start`：构建页面并启动网页、API 与 TTS 协调服务。
- `npm run setup:tts`：部署 Bert-VITS2 运行环境。
- `npm run data:export` / `npm run data:import`：导出或恢复 `Data/`。
- `npm run changelog`：按 Conventional Commits 刷新 `CHANGELOG.md` 的 Unreleased 区段。
- `scripts/windows-setup.ps1`：Windows 安装依赖并创建本机密钥配置。
- `scripts/windows-start.ps1`：Windows 启动项目。

## License

GPL-3.0. 参考项目、Live2D 资源、音乐素材与第三方语音模型请遵循各自许可证。

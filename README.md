<p align="center">
  <img src="public/assets/gifmaker-icon/web/icon-192.png" width="96" height="96" alt="GifHop">
</p>

<h1 align="center">GifHop</h1>

<p align="center">一句话或一张图，变成会动的表情包。</p>

<p align="center">
  <a href="https://github.com/Bavoch/GifHop/releases">下载</a> ·
  <a href="docs/positioning.md">定位</a> ·
  <a href="docs/desktop.md">架构</a> ·
  <a href="LICENSE">MIT</a>
</p>

## 演示

<https://github.com/user-attachments/assets/bea53415-0909-4843-bac5-612a61056faa>

## 它做什么

输入一句提示词，或丢一张参考图，得到一段 24 帧循环动图。导出 GIF、WebP 或视频，尺寸 40–480 px，专为聊天窗口、表情包场景设计——**一眼能看懂、够怪、值得转**，而不是专业动效。

## 怎么工作的

GifHop 不让模型逐帧出图，而是**一次生成一张 24 格的精灵图**，再检测接缝切成 24 帧。单张图内的排版一致性远高于 24 次独立调用，这是能做出连贯循环的关键，也是必须走 Codex CLI 而不是官方 API 的原因。

出图交给 Codex CLI 内置的图像生成能力，所以不需要 API Key、不需要充值余额，直接用你已有的 ChatGPT 订阅额度。

## 功能

- **参考图**：非方图可拖动裁剪，生成的动画保持原图身份与构图；也可只是上传图片让 AI 自己编动作。
- **提示词润色**：一句话写不清就让 AI 改写，只回填输入框，不自动开始生成。
- **后处理特效**：贴纸（自动抠背景 + 白描边）、像素、彩虹、抖动、颗粒。导出前套用，不重新生成。
- **自动保存**：参考图、提示词与当前结果自动存入本地草稿，重开应用可恢复。

## 安装

前往 [Releases](https://github.com/Bavoch/GifHop/releases) 下载 macOS（arm64 / x64）或 Windows x64 安装包。未做代码签名，首次打开可能遇到 Gatekeeper / SmartScreen 提示，请按系统提示放行。

运行前需具备：

- [Codex CLI](https://github.com/openai/codex) 0.164.0 及以上：`npm install -g @openai/codex`
- 已登录的 ChatGPT 账号，且订阅 Plus 及以上（生图能力所需）。应用内提供了引导安装与登录的入口。

```sh
codex login
```

## 从源码运行

需要 Node.js 22.22 及以上。

```sh
npm install
npm run dev     # 开发模式（Vite + Electron）
npm run build   # 构建前端
npm run dist    # 打包桌面安装包
npm test        # 单元与导出回归
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/positioning.md](docs/positioning.md) | 产品定位与取舍判据 |
| [docs/desktop.md](docs/desktop.md) | 桌面端架构、信任边界、失败处理 |
| [docs/releasing.md](docs/releasing.md) | 发布与校验流程 |

## 许可

[MIT](LICENSE)

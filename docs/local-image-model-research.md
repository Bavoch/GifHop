# 本地图像模型替代 Codex 生图：可行性调研

调研日期 2026-12-01 · 目标机 Apple M1 Max / 32 GB 统一内存 / macOS
对标基线：现有 Codex 链路一次生成 24 帧 6×4 精灵图约 **52–62 秒**（docs/desktop.md 记录的单次观测）

---

## 结论先行

1. **画质不是问题，时序一致性才是。** 2026 年 11 月的开源模型在单图观感上已经追平甚至超过 GPT Image 2.x（AA 开源榜前三是 H3-Image / Qwen-Image-2.1 / FLUX 3 Klein，Elo 1041–1066），但没有一个能在一次推理里稳住 24 格同一角色的连续姿态。社区一致经验是**单次请求 4–8 格就接近上限**，24 格必崩。
2. **本地唯一能拿到真实时序一致性的路线是图生视频再抽帧**，不是图像模型。M1 Max 32GB 实测口径：3–8 分钟出一条 2–4 秒循环，抽 24 帧正好够 6×4。
3. **单张 1MP 在 M1 Max 上就是 1–3 分钟**。逐帧生成 24 张 = 40–70 分钟，交互式产品直接出局。
4. **性价比最高的改造不是换生图模型**，而是把「标题命名」和「提示词润色」这两个小任务本地化（VLM 秒级出结果），生图继续走云端。这两项占用了 Codex 三次往返，其中命名还卡在导出路径上。

---

## 1. 开源模型版图（AA-Image-T2I v2.1 开源榜，2026-11）

| 模型 | 规模 | Elo | 许可 | 本机可行性 | 备注 |
|---|---|---|---|---|---|
| MiniMax H3-Image | — | 1066 | H3 Community（排除美/欧/英/韩） | ✗ | 权重 135 GB，16MP 直出 |
| Qwen-Image-2.1 | 7B DiT + Qwen3-VL 8B | 1045 | Qwen Research（**禁商用**） | △ MPS ~3.5 min/张，20–30 GB | 中文与版式最强；GGUF 三件套需手动配 |
| FLUX 3 Image Klein | 5.6B + Qwen3-VL-4B | 1041 | FLUX Kommunity v1.0 | ✓ 最优 | 文生图 / 指令编辑 / 10 参考图 / bbox 布局控制 |
| Fibo 2.0 | 8B | 1039 | CC BY-NC 4.0 | ✗ 许可 | JSON 结构化提示词 |
| Ming-Image-0.2-Design | 6B | — | MIT | ✗ | 官方最低 80 GiB 显存；原生 RGBA 透明输出 |
| HiDream-O1-Image | 8B | 978 | MIT | △ | 无 VAE |
| **Z-Image Turbo** | 6B | 936 | **Apache 2.0** | ✓ 最快 | 8 步出图，中英文字渲染，量化生态最全 |
| FLUX.2 [klein] 4B | 4B | 840 | **Apache 2.0** | ✓ | 唯一「可商用 + 能跑」交集，画质低一档 |
| MOSS-Image | — | — | Apache 2.0 | ✓ | 长文本排版 |

图片编辑子榜（GifHop 的参考图模式更相关）：FLUX 3 Image 1123 → Qwen-Image-2.1 1081 → FLUX 3 Klein **1072** → HunyuanImage 3.0 Instruct 1064。Klein 是「开源第一梯队 + 能在 Mac 上跑」的唯一交集。

---

## 2. 本机实测口径（M1 Max 32 GB）

| 引擎 / 模型 | 配置 | 1MP 出图 | 峰值内存 | 来源 |
|---|---|---|---|---|
| **flux3-mlx** 6-bit + `--low-memory` | README 标注面向 16 GB Mac | ~90–130 s（M4 Pro 20 核为 114 s） | 9.6 GB | 仓库 README |
| flux3-mlx 8-bit（M4 Max 40 核） | 16 步 | 77 s | 20.2 GB | 第三方实测 |
| 同上 · 2048² / 4K | — | 530 s / 2117 s | 26.7 / 35.0 GB | 同上 |
| 同上 · 单参考图编辑 | 1024² | 175 s | 20.2 GB | 同上 |
| 同上 · 双 / 三参考图 | — | 486 / 740 s | 20.2 GB | 同上 |
| Z-Image Turbo（mflux 4-bit） | 8 步 1024² | **102 s**（M1 Max 64 GB） | 26.1 GB | mflux PR #820 |
| Qwen-Image-2.1（PyTorch MPS） | 20 步 | ~210 s（M5 Max） | 20–30 GB | 第三方 |
| LTX-2.3 22B Q4（ltx-2-mlx） | 4 s @1344×768 | 8 min（含 Stage2 上采样） | ~18–20 GB，`--low-ram` 后 swap 归零 | M1 Max 32 GB 实测 |

记忆点：**耗时随像素超线性增长**（1MP→4MP 是 6.9×，1MP→8.3MP 是 27.4×）。所以本地路线一律把分辨率压在 1MP 附近，别想 2K。

---

## 3. 四条候选路线

| 路线 | 原理 | 24 帧耗时 | 一致性 | 改造量 |
|---|---|---|---|---|
| A. 直接出 6×4 网格 | 一次推理画整张精灵表 | 1–3 min | **差**（>8 格崩） | 小，仅换后端 |
| B. 首帧 + 逐帧 img2img/ControlNet | 固定 seed，denoise 0.4–0.6 | 40–70 min | 中 | 大，需骨架/姿态控制 |
| C. **参考图 → 图生视频 → 抽 24 帧** | 视频模型自带时序连贯 | 3–8 min | **好** | 中，需新增视频引擎 + 抽帧拼图 |
| D. 只本地化文本任务 | 命名 / 润色走本地 VLM+LLM | 2–5 s | — | 极小 |

路线 C 的可用引擎（均已在 Apple Silicon 跑通）：

- `ltx-2-mlx`（LTX-2.3 / 2.5，Q4/int8，22B 音画联合 DiT；`--low-ram` 是关键，swap 从 5 GB 降到 0）
- `mlx-video`（Wan 2.1 4-bit，16 GB 可跑）/ Wan 2.2 TI2V 5B Q8（13.5 GB 下载）
- Draw Things 原生 App（同时支持 FLUX / Wan 2.2 / LTX-2.3，自带本地 HTTP API）

代价：视频模型只能出 2–4 秒，且 768×512 档位画质明显低于 GPT Image；`--no-audio` 必开。

---

## 4. 许可陷阱（对 MIT 开源分发的 GifHop 尤其重要）

| 许可 | 模型 | 对 GifHop 的含义 |
|---|---|---|
| Apache 2.0 | Z-Image Turbo / FLUX.2 klein 4B / MOSS-Image / HiDream-O1 | 可自由分发、可商用，最安全 |
| FLUX Kommunity v1.0 | FLUX 3 Klein | 非商用免费；商用限年营收 <$5M。开源分发本身是灰色地带，用户自行下载更稳 |
| Qwen Research | Qwen-Image-2.1 | **仅非商业**，任何其他用途需单独授权 |
| CC BY-NC 4.0 | Fibo 2.0 / Ideogram 4 | 不可用 |
| 区域限制 | H3-Image / HunyuanImage | 排除美/欧/英/韩等地，不适合国际化分发 |

结论：真要内置默认权重，只有 **Z-Image Turbo（Apache 2.0，快）** 或 **FLUX 3 Klein（画质好但要用户自己下权重）** 两个候选。

---

## 5. 集成面（不改现有架构就能接）

| 接口 | 形态 | 与现有 `spawn` 架构的契合度 |
|---|---|---|
| `flux3-mlx` / `mflux` CLI | 命令行 + JSON 输出 | **最高**，和 `resolveCodex()` 一样是「找二进制 → 传参 → 读产物」 |
| ComfyUI HTTP API（:8188） | REST + 轮询 | 中，需管理用户自装实例 |
| Draw Things | 原生 App，本地 API | 中，可当作「用户自备引擎」 |
| 打包 Python/MLX 进 Electron | — | **不建议**：体积、公证签名、Metal 版本漂移三重负担 |

建议抽一个 `ImageBackend` 接口，把 `codex.mjs` 里写死的两处收缩进去：
- 模型白名单 `['gpt-6-luna','gpt-5.6-luna']`（`codex.mjs:215`）
- 出图产物获取（`item.result` → `saved_path` → `generated_images/<threadId>` 三段兜底）

本地后端的产物获取反而简单：CLI 直接吐 PNG 路径，不需要扫目录猜。

---

## 6. 分阶段建议

**P0（半天，收益最大）** 命名与润色本地化
Qwen3-VL-4B / 4B 级 VLM 做标题总结（读图 → JSON），小 LLM 做提示词润色。2–5 秒，且把导出路径上的云端依赖摘掉。云端生图失败时，导出文件名不再连带失败。

**P1（实验分支）** 本地动画模式
路线 C：FLUX 3 Klein 出首帧（或用户上传）→ LTX/Wan 出循环短片 → 抽 24 帧 → 复用现有 `sheet-layout` 与导出器。加一个「本地引擎」检测（有 Draw Things / ComfyUI / flux3-mlx 才显示），失败静默回退云端。

**P2** 后端抽象
`codex | openai-compatible | local-mlx` 三实现，权重下载与许可提示交给用户，不在仓库里分发非 Apache 权重。

---

## 7. 数据来源

- HF 官方博客：FLUX.3 Image Klein in Diffusers — https://huggingface.co/blog/flux-3
- 本地模型横评（显存/速度/许可）：https://gpuwerk.com/blog/local-image-generation-models/
- 开源榜（T2I / 编辑）：https://theopenweights.com/leaderboards/text-to-image
- flux3-mlx（Apple Silicon 唯一跑通路径）：GitHub `felix-ab/flux3-mlx`
- M1 Max 32 GB 跑 LTX-2.3 Q4 的实测记录 + `--low-ram` 说明
- Z-Image Turbo Mac 口径：https://modelfit.io/image/z-image-turbo/
- 许可对比（Qwen-Image-2.1 vs Z-Image Turbo）：https://www.orcarouter.ai/zh-CN/blog/qwen-image-2-1-vs-z-image-turbo

> 以上均为第三方公开实测，**未在本机跑过任何模型**。M1 Max 32 GB 在 flux3-mlx 上的真实数字仍需本地验证。

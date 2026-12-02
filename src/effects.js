// 逐帧风格后处理。纯函数、只吃 RGBA 像素，不碰 DOM，便于在 node 里回归测试。
//
// 判据见 docs/positioning.md：这是表情包工具，标准是「看得出来」而不是「经得起细看」。
// 效果一律做成一眼可辨的强处理，不做细腻质感。管线顺序：几何 → 抠背 → 描边 → 调色 → 扰动。

const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v);
const clampIndex = (v, max) => (v < 0 ? 0 : v > max ? max : v);

// 4×4 有序抖动矩阵。必须与屏幕空间对齐：一旦让它随帧漂移，整段动画会闪烁。
const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

// 帧间稳定伪随机：同一 (seed, frame) 必须永远给出同一结果，
// 否则预览与导出不一致，导出结果也没法复现。
function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function frameSeed(seed, frameIndex) {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (frameIndex + 0x85ebca6b), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

// ---------- 几何 ----------

// 最近邻重采样。越界按边缘像素钳制：表情包素材基本不透明，
// 留透明边反而会在抖动时露出方框。
function resample(data, size, scale, dx, dy) {
  const out = new Uint8ClampedArray(data.length);
  const center = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    const sy = clampIndex(Math.round((y - center) / scale + center - dy), size - 1);
    const row = sy * size;
    for (let x = 0; x < size; x++) {
      const sx = clampIndex(Math.round((x - center) / scale + center - dx), size - 1);
      const o = (row + sx) * 4;
      const d = (y * size + x) * 4;
      out[d] = data[o]; out[d + 1] = data[o + 1]; out[d + 2] = data[o + 2]; out[d + 3] = data[o + 3];
    }
  }
  data.set(out);
}

function shake(data, size, amplitude, seed, frameIndex) {
  if (!(amplitude > 0)) return;
  const random = mulberry32(frameSeed(seed, frameIndex));
  const dx = Math.round((random() - 0.5) * 2 * amplitude);
  const dy = Math.round((random() - 0.5) * 2 * amplitude);
  if (dx || dy) resample(data, size, 1, dx, dy);
}

function pixelate(data, size, block) {
  if (block < 2) return;
  for (let by = 0; by < size; by += block) {
    for (let bx = 0; bx < size; bx += block) {
      const w = Math.min(block, size - bx);
      const h = Math.min(block, size - by);
      // RGB 按 alpha 加权：直接平均会把透明像素当成黑色,带透明背景的动画边缘会发灰。
      let r = 0, g = 0, b = 0, a = 0, weight = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = ((by + y) * size + bx + x) * 4;
          const alpha = data[o + 3];
          r += data[o] * alpha; g += data[o + 1] * alpha; b += data[o + 2] * alpha;
          a += alpha; weight += alpha;
        }
      }
      if (weight === 0) continue;
      const n = w * h;
      r = Math.round(r / weight); g = Math.round(g / weight); b = Math.round(b / weight);
      a = Math.round(a / n);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = ((by + y) * size + bx + x) * 4;
          data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
        }
      }
    }
  }
}

// ---------- 抠背 ----------

// 从四边泛洪，只清除与边框连通的背景色。
// 用连通性而不是全图颜色匹配：主体内部同色区域必须留下，否则脸上会开洞。
function keyBackground(data, size, tolerance) {
  // 必须用 !(x > 0) 而不是 x <= 0：调用方常只传关心的几个字段，
  // undefined <= 0 为 false 会带着 NaN 容差一路刷成全透明。
  if (!(tolerance > 0)) return;
  const corners = [0, size - 1, (size - 1) * size, size * size - 1];
  const bg = [0, 1, 2].map(c =>
    Math.round(corners.reduce((sum, i) => sum + data[i * 4 + c], 0) / corners.length));
  const limit = tolerance * tolerance * 3;
  const seen = new Uint8Array(size * size);
  const stack = [];
  for (let i = 0; i < size; i++) stack.push(i, (size - 1) * size + i, i * size, i * size + size - 1);
  while (stack.length) {
    const i = stack.pop();
    if (seen[i]) continue;
    seen[i] = 1;
    const o = i * 4;
    const dr = data[o] - bg[0], dg = data[o + 1] - bg[1], db = data[o + 2] - bg[2];
    if (dr * dr + dg * dg + db * db > limit) continue;
    data[o + 3] = 0;
    const x = i % size, y = (i - x) / size;
    if (x > 0) stack.push(i - 1);
    if (x < size - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - size);
    if (y < size - 1) stack.push(i + size);
  }
}

// 抠背后背景常残留零散小岛（纹理、阴影、压缩噪点），白描边会把它们描成一圈碎块。
function despeckle(data, size, minArea) {
  const seen = new Uint8Array(size * size);
  const stack = [];
  for (let start = 0; start < size * size; start++) {
    if (seen[start] || data[start * 4 + 3] === 0) continue;
    const component = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      component.push(i);
      const x = i % size, y = (i - x) / size;
      const push = (j) => {
        if (!seen[j] && data[j * 4 + 3] !== 0) { seen[j] = 1; stack.push(j); }
      };
      if (x > 0) push(i - 1);
      if (x < size - 1) push(i + 1);
      if (y > 0) push(i - size);
      if (y < size - 1) push(i + size);
    }
    if (component.length < minArea) for (const i of component) data[i * 4 + 3] = 0;
  }
}

// ---------- 轮廓 ----------

// 分离式最大值滤波：先横后纵，等价于方形膨胀，但代价是 O(n·r) 而不是 O(n·r²)。
function dilateAlpha(alpha, size, radius) {
  const tmp = new Uint8Array(size * size);
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let best = 0;
      const from = Math.max(0, x - radius);
      const to = Math.min(size - 1, x + radius);
      for (let k = from; k <= to; k++) if (alpha[row + k] > best) best = alpha[row + k];
      tmp[row + x] = best;
    }
  }
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      let best = 0;
      const from = Math.max(0, y - radius);
      const to = Math.min(size - 1, y + radius);
      for (let k = from; k <= to; k++) if (tmp[k * size + x] > best) best = tmp[k * size + x];
      out[y * size + x] = best;
    }
  }
  return out;
}

// 描边基于 alpha 膨胀而不是模糊：GIF 只有 1 bit α，软边会在小尺寸下碎成一圈灰噪点。
function outline(data, size, color, width) {
  if (width < 1) return;
  const alpha = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) alpha[i] = data[i * 4 + 3];
  const grown = dilateAlpha(alpha, size, Math.round(width));
  for (let i = 0; i < size * size; i++) {
    if (alpha[i] !== 0 || grown[i] === 0) continue;
    const o = i * 4;
    data[o] = color[0]; data[o + 1] = color[1]; data[o + 2] = color[2]; data[o + 3] = 255;
  }
}

// ---------- 调色 ----------

// 有序抖动 + 色阶压缩：既做风格，也顺手把色数压下来，GIF 体积随之下降。
function posterize(data, size, levels, dither) {
  const steps = Math.max(2, Math.min(64, levels)) - 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      if (data[o + 3] === 0) continue;
      const bias = dither ? (BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * (255 / steps) : 0;
      for (let c = 0; c < 3; c++) {
        const value = (data[o + c] + bias) / 255;
        data[o + c] = Math.round(Math.round(value * steps) / steps * 255);
      }
    }
  }
}

// 色相旋转走 HSL 而不是矩阵近似：常用的 hue-rotate 线性矩阵不保能量，
// 纯红转 90° 会变成暗绿 (0,113,0)，彩虹效果会发闷。这里慢一点但颜色是真的亮。
function hueChannel(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hueRotate(data, size, degrees) {
  const angle = ((degrees % 360) + 360) % 360;
  if (angle === 0) return;
  const shift = angle / 360;
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    if (data[o + 3] === 0) continue;
    const r = data[o] / 255, g = data[o + 1] / 255, b = data[o + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max === min) continue; // 灰阶没有色相可转
    const l = (max + min) / 2;
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    h = (h + shift) % 1;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    data[o] = Math.round(hueChannel(p, q, h + 1 / 3) * 255);
    data[o + 1] = Math.round(hueChannel(p, q, h) * 255);
    data[o + 2] = Math.round(hueChannel(p, q, h - 1 / 3) * 255);
  }
}

// 颗粒只作用在已有像素上，且按帧号派生种子：可复现，才不会在循环接缝处跳。
function grain(data, size, amount, seed) {
  if (!(amount > 0)) return;
  const random = mulberry32(seed);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    if (data[o + 3] === 0) { random(); continue; }
    const delta = (random() - 0.5) * 2 * amount;
    data[o] = clamp(data[o] + delta);
    data[o + 1] = clamp(data[o + 1] + delta);
    data[o + 2] = clamp(data[o + 2] + delta);
  }
}

export const DEFAULT_EFFECTS = Object.freeze({
  keyBackground: 0,   // 容差,0 = 不抠
  outline: null,      // { color: [r,g,b], width: px }
  pixelate: 0,        // 块大小 px
  posterize: null,    // { levels: 2..64, dither: boolean }
  hue: 0,             // 整段循环转完的总角度
  hueStart: 0,        // 首帧的起始相位，避免第 0 帧看起来「没变化」
  shake: 0,           // 逐帧随机位移幅度 px
  grain: 0,           // 颗粒强度 0..64
});

// 特效参数按尺寸成比例换算：描边和像素化的像素值在 40px 与 480px 下含义完全不同。
export function scaleEffects(effects, ratio) {
  const scaled = { ...effects };
  if (effects.outline) scaled.outline = { ...effects.outline, width: Math.max(1, Math.round(effects.outline.width * ratio)) };
  if (effects.pixelate > 0) scaled.pixelate = Math.max(2, Math.round(effects.pixelate * ratio));
  if (effects.shake > 0) scaled.shake = Math.max(1, Math.round(effects.shake * ratio));
  return scaled;
}

export function applyEffects(data, size, effects = DEFAULT_EFFECTS, { frameIndex = 0, frameCount = 24, seed = 0 } = {}) {
  // 调用方只传被改动的那几个字段，这里补齐默认值；
  // 否则缺字段会以 undefined 进入各函数，触发 NaN 比较。
  const fx = effects === DEFAULT_EFFECTS ? effects : { ...DEFAULT_EFFECTS, ...effects };
  if (fx.keyBackground) {
    keyBackground(data, size, fx.keyBackground);
    // 阈值按面积比例：小尺寸导出时同样的斑点占比更大，固定值会误删细节。
    despeckle(data, size, Math.max(8, Math.round(size * size * 0.0015)));
  }
  shake(data, size, fx.shake, seed, frameIndex);
  if (fx.pixelate > 0) pixelate(data, size, fx.pixelate);
  if (fx.outline) outline(data, size, fx.outline.color, fx.outline.width);
  // 色相按帧均分整段角度：转满一圈才能让最后一帧接回第一帧。
  // hueStart 是常数相位，不破坏循环，但能让首帧也有明显色偏。
  if (fx.hue) hueRotate(data, size, fx.hueStart + fx.hue * frameIndex / frameCount);
  if (fx.posterize) posterize(data, size, fx.posterize.levels, fx.posterize.dither !== false);
  if (fx.grain > 0) grain(data, size, fx.grain, frameSeed(seed, frameIndex));
  return data;
}

// 预设按「一眼能不能认出来」挑，不按技术含量挑。sticker 是核心：
// AI 精灵图默认不透明，不抠背就没法当贴纸用，所以抠背是硬需求不是附加项。
//
// 色阶压缩刻意不进任何预设：实测在真实成片上，等间距量化会把渐变变成
// 色块与网格（深色衣服上冒出孤立蓝点），看起来像破图而不是风格。保留函数供手动作体积优化。
export const EFFECT_PRESETS = Object.freeze({
  none: DEFAULT_EFFECTS,
  sticker: {
    ...DEFAULT_EFFECTS,
    keyBackground: 30,
    outline: { color: [255, 255, 255], width: 4 },
  },
  pixel: { ...DEFAULT_EFFECTS, pixelate: 4 },
  rainbow: { ...DEFAULT_EFFECTS, hue: 360, hueStart: 60 },
  shake: {
    ...DEFAULT_EFFECTS,
    keyBackground: 30,
    outline: { color: [255, 255, 255], width: 3 },
    shake: 3,
  },
  grain: { ...DEFAULT_EFFECTS, grain: 12 },
});

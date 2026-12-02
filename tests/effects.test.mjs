import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEffects, EFFECT_PRESETS, frameSeed, scaleEffects } from '../src/effects.js';

const SIZE = 8;

const at = (data, size, x, y) => {
  const o = (y * size + x) * 4;
  return [...data.slice(o, o + 4)];
};

// 蓝底 + 中心 3×3 红块；底是连通的，红块是主体（要大于去碎斑的面积阈值）
function subjectOnBackground(size = SIZE) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([30, 60, 200, 255], i * 4);
  for (let y = 3; y <= 5; y++) {
    for (let x = 3; x <= 5; x++) data.set([200, 60, 40, 255], (y * size + x) * 4);
  }
  return data;
}

// 闭合红环，环内填成与背景同色：用来验证「连通性」而不是「颜色匹配」
function ringOnBackground(size = SIZE) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([30, 60, 200, 255], i * 4);
  for (let y = 2; y <= 5; y++) {
    for (let x = 2; x <= 5; x++) {
      if (y === 2 || y === 5 || x === 2 || x === 5) data.set([200, 60, 40, 255], (y * size + x) * 4);
    }
  }
  return data;
}

test('partial effect objects never wipe the frame', () => {
  // 只传 pixelate 一个字段时,其余字段为 undefined。
  // 任何 `x <= 0` 形式的守卫都会放行 undefined,把图刷成全透明。
  const data = subjectOnBackground();
  applyEffects(data, SIZE, { pixelate: 2 });
  assert.equal(at(data, SIZE, 0, 0)[3], 255, '透明通道必须保持不透明');
});

test('keyBackground clears edge-connected background but keeps enclosed pixels of the same colour', () => {
  const data = ringOnBackground();
  applyEffects(data, SIZE, { keyBackground: 30 });
  assert.equal(at(data, SIZE, 0, 0)[3], 0, '环外背景应透明');
  assert.equal(at(data, SIZE, 2, 2)[3], 255, '环体必须保留');
  assert.equal(at(data, SIZE, 3, 3)[3], 255, '环内同色像素必须保留');
});

test('keyBackground keeps a subject that crosses the frame edge', () => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) data.set([20, 20, 20, 255], i * 4);
  // 一整列红从顶到底贯穿画布
  for (let y = 0; y < SIZE; y++) data.set([220, 40, 40, 255], (y * SIZE + 2) * 4);
  applyEffects(data, SIZE, { keyBackground: 20 });
  assert.equal(at(data, SIZE, 2, 0)[3], 255, '贯穿画布的主体不能被抠掉');
  assert.equal(at(data, SIZE, 0, 0)[3], 0);
});

test('outline grows outward from the alpha edge and never repaints the subject', () => {
  const data = subjectOnBackground();
  applyEffects(data, SIZE, { keyBackground: 30, outline: { color: [255, 255, 255], width: 1 } });
  assert.deepEqual(at(data, SIZE, 2, 3), [255, 255, 255, 255]);
  assert.deepEqual(at(data, SIZE, 3, 3), [200, 60, 40, 255]);
  assert.equal(at(data, SIZE, 1, 3)[3], 0, '描边半径外应保持透明');
});

test('posterize caps the palette to the requested step count', () => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const v = Math.round(i * 255 / (SIZE * SIZE - 1));
    data.set([v, v, v, 255], i * 4);
  }
  applyEffects(data, SIZE, { posterize: { levels: 4, dither: false } });
  const values = new Set();
  for (let i = 0; i < SIZE * SIZE; i++) values.add(data[i * 4]);
  assert.ok(values.size <= 4, `expected <=4 levels, got ${values.size}`);
});

test('pixelate makes every block uniform and weights colour by alpha', () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  data.set([0, 0, 0, 255], 0);
  data.set([200, 200, 200, 255], 4);
  applyEffects(data, 4, { pixelate: 2 });
  assert.deepEqual(at(data, 4, 0, 0), at(data, 4, 1, 0));
  assert.deepEqual(at(data, 4, 0, 0), [100, 100, 100, 128]);
});

test('hue rotation moves red toward green and wraps a full turn back to the start', () => {
  // 色相按帧均分整段角度，所以第 0 帧永远不旋转；要静态位移就指定帧号
  const red = new Uint8ClampedArray(4);
  red.set([255, 0, 0, 255]);
  applyEffects(red, 1, { hue: 360 }, { frameIndex: 8, frameCount: 24 });
  assert.ok(red[0] < 40, `red channel should drop, got ${red[0]}`);
  assert.ok(red[1] > 200, `green channel should rise, got ${red[1]}`);

  // 整段 24 帧转满 360°，最后一帧必须与第一帧完全一致，否则循环会跳
  const frame = i => {
    const data = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let p = 0; p < SIZE * SIZE; p++) data.set([180, 90, 40, 255], p * 4);
    applyEffects(data, SIZE, EFFECT_PRESETS.rainbow, { frameIndex: i, frameCount: 24 });
    return [...data];
  };
  assert.deepEqual(frame(24), frame(0));
  assert.notDeepEqual(frame(6), frame(0));
});

test('shake is reproducible per frame and moves the image', () => {
  const build = () => {
    const data = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) data.set([x * 30, y * 30, 0, 255], (y * SIZE + x) * 4);
    }
    return data;
  };
  const a = build(), b = build();
  applyEffects(a, SIZE, { shake: 2 }, { frameIndex: 3, seed: 7 });
  applyEffects(b, SIZE, { shake: 2 }, { frameIndex: 3, seed: 7 });
  assert.deepEqual([...a], [...b], '同一帧同一 seed 必须可复现');
  assert.notDeepEqual([...a], [...build()], '抖动必须真的改变画面');
  assert.notEqual(frameSeed(7, 3), frameSeed(7, 4));
});

test('grain keeps transparent pixels untouched', () => {
  const data = subjectOnBackground();
  applyEffects(data, SIZE, { keyBackground: 30, grain: 40 }, { seed: 1, frameIndex: 0 });
  assert.equal(at(data, SIZE, 0, 0)[3], 0);
});

test('scaleEffects keeps pixel-space values meaningful across export sizes', () => {
  assert.equal(scaleEffects(EFFECT_PRESETS.sticker, 480 / 360).outline.width, 5);
  assert.equal(scaleEffects(EFFECT_PRESETS.sticker, 40 / 360).outline.width, 1);
  assert.equal(scaleEffects(EFFECT_PRESETS.pixel, 40 / 360).pixelate, 2);
  assert.equal(scaleEffects(EFFECT_PRESETS.shake, 40 / 360).shake, 1);
});

test('keyBackground drops speckles left behind by textured backgrounds', () => {
  const size = 32;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([30, 60, 200, 255], i * 4);
  // 主体 4×4（16 像素，保留）
  for (let y = 14; y < 18; y++) for (let x = 14; x < 18; x++) data.set([200, 60, 40, 255], (y * size + x) * 4);
  // 背景纹理残留的孤立小岛（4 像素，应被清掉），颜色离背景很远所以抠背不会碰它
  data.set([90, 90, 90, 255], (5 * size + 5) * 4);
  data.set([90, 90, 90, 255], (5 * size + 6) * 4);
  data.set([90, 90, 90, 255], (6 * size + 5) * 4);
  data.set([90, 90, 90, 255], (6 * size + 6) * 4);
  applyEffects(data, size, { keyBackground: 10 });
  assert.equal(at(data, size, 5, 5)[3], 0, '孤立碎斑必须清掉');
  assert.equal(at(data, size, 14, 14)[3], 255, '主体必须留下');
});

test('hueStart shifts the first frame without breaking the loop', () => {
  const pixel = () => new Uint8ClampedArray([200, 80, 40, 255]);
  const a = pixel(), b = pixel();
  applyEffects(a, 1, { hue: 360, hueStart: 60 }, { frameIndex: 0, frameCount: 24 });
  applyEffects(b, 1, { hue: 360, hueStart: 60 }, { frameIndex: 0, frameCount: 24 });
  assert.deepEqual([...a], [...b], '同一相位必须一致');
  // 首帧不再是原色
  assert.notDeepEqual([...a], [200, 80, 40, 255]);
  // 转满一圈仍回到首帧相位
  const wrap = pixel();
  applyEffects(wrap, 1, { hue: 360, hueStart: 60 }, { frameIndex: 24, frameCount: 24 });
  assert.deepEqual([...wrap], [...a]);
});

test('presets are frozen so the render layer cannot mutate shared defaults', () => {
  assert.ok(Object.isFrozen(EFFECT_PRESETS));
  assert.throws(() => { EFFECT_PRESETS.none.grain = 10; }, /read only|not extensible|Cannot assign/i);
});

import { useEffect, useRef, useState } from "react";
import { applyEffects } from "../effects";

// 帧图按 src 缓存：预览每秒重绘 12 次，重复解码 data URL 会白烧 CPU。
export function EffectPreview({ frames, frameIndex, effects, size, seed, alt }) {
  const canvasRef = useRef(null);
  const cacheRef = useRef(new Map());
  const [loaded, setLoaded] = useState(0);

  useEffect(() => {
    const cache = cacheRef.current;
    let cancelled = false;
    for (const src of frames) {
      if (cache.has(src)) continue;
      const image = new Image();
      image.onload = () => { if (!cancelled) setLoaded((value) => value + 1); };
      image.src = src;
      cache.set(src, image);
    }
    return () => { cancelled = true; };
  }, [frames]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const src = frames.length ? frames[frameIndex % frames.length] : null;
    const image = src ? cacheRef.current.get(src) : null;
    if (!canvas || !image?.complete || !image.naturalWidth) return;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.clearRect(0, 0, size, size);
    context.drawImage(image, 0, 0, size, size);
    if (!effects) return;
    const data = context.getImageData(0, 0, size, size);
    applyEffects(data.data, size, effects, { frameIndex, frameCount: frames.length, seed });
    context.putImageData(data, 0, 0);
  }, [frames, frameIndex, effects, size, seed, loaded]);

  // 未套特效时保留 <img>：它没有解码成本，外部脚本/测试也依赖 src 判断画面是否在动。
  if (!effects) {
    return (
      <img
        className="preview-image"
        src={frames[frameIndex % frames.length]}
        alt={alt}
        draggable={false}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className="preview-image preview-canvas"
      width={size}
      height={size}
      role="img"
      aria-label={alt}
    />
  );
}

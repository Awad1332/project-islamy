'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/i18n';

export interface HeatPoint { x: number; y: number; v: number }

/** Sequential single-hue warm ramp (light → dark) for click density. */
const STOPS: [number, [number, number, number]][] = [
  [0, [253, 230, 138]], [0.35, [245, 158, 11]], [0.7, [194, 65, 12]], [1, [124, 45, 18]],
];
function ramp(t: number): [number, number, number] {
  for (let i = 1; i < STOPS.length; i++) {
    const [p1, c1] = STOPS[i];
    const [p0, c0] = STOPS[i - 1];
    if (t <= p1) {
      const k = (t - p0) / (p1 - p0);
      return [0, 1, 2].map((j) => Math.round(c0[j] + (c1[j] - c0[j]) * k)) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}
export const RAMP_CSS = `linear-gradient(to right, ${STOPS.map(([p, c]) => `rgb(${c.join(',')}) ${p * 100}%`).join(', ')})`;

/**
 * Click heatmap. Positions are ‰ of page width (x) and ‰ of page height (y), so clicks from different
 * screen sizes line up on the same page. Optional: the live page rendered behind (if the store allows framing).
 */
export function Heatmap({ points, aspect, frameUrl, frameWidth = 390, scrollReach }: {
  points: HeatPoint[]; aspect: number; frameUrl?: string | null; frameWidth?: number; scrollReach?: { depth: number; share: number }[];
}) {
  const { t, num, locale } = useI18n();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<{ x: number; y: number; v: number } | null>(null);
  const h = Math.round(w * Math.min(Math.max(aspect || 2.5, 0.8), 8));
  const max = useMemo(() => Math.max(1, ...points.map((p) => p.v)), [points]);
  const radius = Math.max(14, w * 0.045);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // 1) accumulate density as alpha
    for (const p of points) {
      const cx = (p.x / 1000) * w;
      const cy = (p.y / 1000) * h;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      const a = 0.25 + 0.75 * (p.v / max);
      g.addColorStop(0, `rgba(0,0,0,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    }
    // 2) colourise alpha with the sequential ramp
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      if (!a) continue;
      const [r, gg, b] = ramp(Math.min(1, a));
      d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = Math.round(Math.min(0.85, 0.2 + a) * 255);
    }
    ctx.putImageData(img, 0, 0);
  }, [points, w, h, max, radius]);

  const onMove = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    let best: HeatPoint | null = null;
    let bestD = radius * radius;
    for (const p of points) {
      const dx = (p.x / 1000) * w - px;
      const dy = (p.y / 1000) * h - py;
      const dd = dx * dx + dy * dy;
      if (dd < bestD) { bestD = dd; best = p; }
    }
    setHover(best ? { x: px, y: py, v: points.filter((p) => Math.hypot((p.x - best!.x) / 1000 * w, (p.y - best!.y) / 1000 * h) < radius).reduce((a, p) => a + p.v, 0) } : null);
  };

  const scale = w / frameWidth;
  return (
    <div dir="ltr">
      <div className="max-h-[680px] overflow-auto rounded-lg border bg-ivory-50">
        <div ref={wrap} className="relative w-full" style={{ height: h || 400, backgroundImage: 'linear-gradient(#E8DFD3 1px, transparent 1px)', backgroundSize: '100% 120px' }}
          onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {frameUrl && w > 0 && (
            <iframe title="page" src={frameUrl} sandbox="allow-same-origin allow-scripts" tabIndex={-1} aria-hidden
              className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 opacity-60"
              style={{ width: frameWidth, height: h / scale, transform: `scale(${scale})` }} />
          )}
          <canvas ref={canvas} className="absolute inset-0" style={{ width: w, height: h }} />
          {scrollReach?.filter((s) => s.depth < 100).map((s) => (
            <div key={s.depth} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-charcoal-50/60" style={{ top: `${s.depth}%` }}>
              <span dir={locale === 'ar' ? 'rtl' : 'ltr'} className="absolute right-1 top-0.5 rounded bg-card/90 px-1.5 text-[11px] text-charcoal-100 num">{t('recovery.scrollReach')} {s.depth}%: {s.share}%</span>
            </div>
          ))}
          {hover && (
            <div className="pointer-events-none absolute z-10 rounded-md border bg-card px-2 py-1 text-xs shadow-soft" style={{ left: hover.x + 12, top: hover.y + 12 }}>
              <span className="num font-semibold">{num(hover.v)}</span> {t('recovery.clicksHere')}
            </div>
          )}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground" aria-hidden>
        <span>{t('recovery.less')}</span>
        <span className="h-2 w-32 rounded-full" style={{ background: RAMP_CSS }} />
        <span>{t('recovery.more')}</span>
      </div>
    </div>
  );
}

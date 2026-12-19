// Confete leve em canvas. Respeita "reduzir movimento" e o Modo leve.
import * as settings from './settings.js';
export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || settings.liteActive()) return;
  const cv = document.createElement('canvas'); cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60';
  const dpr = Math.min(2, devicePixelRatio || 1), W = cv.width = innerWidth * dpr, H = cv.height = innerHeight * dpr;
  document.body.appendChild(cv); const g = cv.getContext('2d');
  const cols = ['#E3B04B', '#1B7C8E', '#4FB3E8', '#2E9E6B', '#FFFFFF'];
  const ps = Array.from({ length: 70 }, () => ({ x: W / 2 + (Math.random() - .5) * W * .3, y: H * .35, vx: (Math.random() - .5) * 14 * dpr, vy: (-Math.random() * 12 - 4) * dpr, s: (4 + Math.random() * 5) * dpr, r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  (function frame(t) {
    const k = (t - t0) / 1800; g.clearRect(0, 0, W, H);
    if (k >= 1) return cv.remove();
    g.globalAlpha = 1 - k * k;
    for (const p of ps) { p.vy += .35 * dpr; p.x += p.vx; p.y += p.vy; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); }
    requestAnimationFrame(frame);
  })(t0);
}

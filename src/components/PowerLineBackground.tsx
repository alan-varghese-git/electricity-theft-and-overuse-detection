import { useEffect, useRef } from "react";

// 3D particle energy field: a rippling surface of particles with
// orange power surges sweeping through it. Reacts gently to the mouse.
// Usage: <PowerLineBackground isDark={isDark} />
export default function PowerLineBackground({ isDark = true }: { isDark?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const COLS = 150, ROWS = 55;
    let w = 0, h = 0, frame = 0, mouse = 0, eased = 0;

    // floating charge particles above the surface
    const dust = Array.from({ length: 90 }, () => ({
      x: Math.random(), y: Math.random(), r: 0.4 + Math.random() * 1.4, v: 0.004 + Math.random() * 0.012,
    }));

    const draw = (ms: number) => {
      const t = reduced ? 0 : ms / 1000;
      eased += (mouse - eased) * 0.03;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = isDark ? "lighter" : "source-over";
      const base = isDark ? "120,135,220" : "60,70,140";
      const hot = isDark ? "255,145,75" : "205,80,30";

      for (let j = ROWS - 1; j >= 0; j--) {
        const depth = 1 + (j / ROWS) * 3.2; // far rows are smaller
        const scale = 1 / depth;
        for (let i = 0; i < COLS; i++) {
          const u = i / (COLS - 1) - 0.5, v = j / ROWS;
          const wave =
            Math.sin(u * 11 + t * 0.7 + v * 4) * 0.5 +
            Math.sin(v * 13 - t * 0.9 + u * 5) * 0.35 +
            Math.sin((u + v) * 21 + t * 0.5) * 0.15;
          const surge = Math.pow(Math.max(0, Math.sin(u * 5 + v * 7 - t * 1.1)), 14);

          const x = w / 2 + (u * w * 2.6 + eased * 120) * scale;
          const y = h * 0.34 + (h * 0.62 - wave * h * 0.14 - surge * h * 0.05) * scale;
          if (x < 0 || x > w || y > h) continue;

          const alpha = (0.15 + 0.5 * scale + 0.2 * wave) * (1 - v * 0.5);
          const size = (1 + surge * 1.6) * (0.6 + scale * 2);
          ctx.fillStyle = surge > 0.15 ? `rgba(${hot},${Math.min(1, alpha + surge * 0.6)})` : `rgba(${base},${alpha})`;
          ctx.fillRect(x, y, size, size);
        }
      }

      dust.forEach((d, i) => {
        const y = ((((d.y - t * d.v) % 1) + 1) % 1) * h;
        const x = d.x * w + Math.sin(t * 0.4 + i) * 18 + eased * 30 * d.r;
        ctx.beginPath();
        ctx.arc(x, y, d.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${i % 3 ? base : hot},${0.25 + 0.25 * Math.sin(t + i)})`;
        ctx.fill();
      });

      if (!reduced) frame = requestAnimationFrame(draw);
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cancelAnimationFrame(frame);
      draw(performance.now());
    };
    const move = (e: PointerEvent) => (mouse = e.clientX / w - 0.5);

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
    };
  }, [isDark]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 0 }}
    />
  );
}

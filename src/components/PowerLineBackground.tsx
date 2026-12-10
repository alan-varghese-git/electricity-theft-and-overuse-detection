import { useEffect, useRef } from "react";

// Enterprise-style backdrop: two soft, slow lights (current = orange,
// water = blue) over a fine dot matrix. No drawings or illustrations.
// Usage: <PowerLineBackground isDark={isDark} />
export default function PowerLineBackground({ isDark = true }: { isDark?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  // Orange and blue charges wander slowly; when two of different
  // colours meet, a small spark jumps between them.
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const colors = ["255,140,80", "80,165,255"];
    let w = window.innerWidth, h = window.innerHeight, frame = 0, last = performance.now();
    const charges = Array.from({ length: 20 }, (_, i) => ({
      x: Math.random() * w, y: Math.random() * h, angle: Math.random() * Math.PI * 2,
      speed: 8 + Math.random() * 10, color: i % 2, rest: 0,
    }));
    let sparks: { points: number[][]; life: number }[] = [];

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      ctx.clearRect(0, 0, w, h);

      charges.forEach((c) => {
        c.angle += (Math.random() - 0.5) * 1.2 * dt; // random wandering
        c.x = (c.x + Math.cos(c.angle) * c.speed * dt + w) % w;
        c.y = (c.y + Math.sin(c.angle) * c.speed * dt + h) % h;
        c.rest -= dt;
        const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 8);
        g.addColorStop(0, `rgba(${colors[c.color]},0.75)`);
        g.addColorStop(0.25, `rgba(${colors[c.color]},0.28)`);
        g.addColorStop(1, `rgba(${colors[c.color]},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(c.x - 8, c.y - 8, 16, 16);
      });

      for (const a of charges) {
        for (const b of charges) {
          const gap = Math.hypot(a.x - b.x, a.y - b.y);
          if (a.color === 0 && b.color === 1 && gap < 160) {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(150,170,230,${0.16 * (1 - gap / 160)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
          if (a.color !== 0 || b.color !== 1 || a.rest > 0 || b.rest > 0) continue;
          if (Math.hypot(a.x - b.x, a.y - b.y) > 70) continue;
          const points = Array.from({ length: 8 }, (_, i) => {
            const k = i / 7, jitter = i > 0 && i < 7 ? 10 : 0;
            return [a.x + (b.x - a.x) * k + (Math.random() - 0.5) * jitter,
                    a.y + (b.y - a.y) * k + (Math.random() - 0.5) * jitter];
          });
          sparks.push({ points, life: 1 });
          a.rest = b.rest = 5; // pause before sparking again
        }
      }

      sparks = sparks.filter((s) => (s.life -= dt * 1.6) > 0);
      sparks.forEach((s) => {
        ctx.beginPath();
        s.points.forEach(([x, y]) => ctx.lineTo(x, y));
        ctx.strokeStyle = isDark ? `rgba(235,240,255,${s.life * 0.8})` : `rgba(90,80,190,${s.life * 0.8})`;
        ctx.lineWidth = 0.9;
        ctx.shadowColor = "rgb(150,170,255)";
        ctx.shadowBlur = 10;
        ctx.stroke();
        ctx.shadowBlur = 0;
      });

      frame = requestAnimationFrame(draw);
    };

    resize();
    frame = requestAnimationFrame(draw);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [isDark]);

  const dot = isDark ? "rgba(255,255,255,0.09)" : "rgba(20,30,70,0.12)";
  const strength = isDark ? 0.2 : 0.14;
  const light = (rgb: string) => `radial-gradient(closest-side, rgba(${rgb},${strength}), rgba(${rgb},0))`;

  return (
    <div aria-hidden="true" className="es-bg">
      <style>{`
        .es-bg { position: fixed; inset: 0; overflow: hidden; pointer-events: none; z-index: 0; }
        .es-light { position: absolute; width: 80vmax; height: 80vmax; border-radius: 50%; }
        .es-power { top: -40vmax; right: -25vmax; animation: es-drift 24s ease-in-out infinite alternate; }
        .es-water { bottom: -45vmax; left: -25vmax; animation: es-drift 30s ease-in-out infinite alternate-reverse; }
        .es-dots { position: absolute; inset: 0; background-size: 28px 28px;
          -webkit-mask-image: radial-gradient(ellipse at center, #000 20%, transparent 75%);
          mask-image: radial-gradient(ellipse at center, #000 20%, transparent 75%); }
        @keyframes es-drift { from { transform: translate(0, 0) scale(1); } to { transform: translate(-6vw, 5vh) scale(1.12); } }
        @media (prefers-reduced-motion: reduce) { .es-light { animation: none !important; } }
      `}</style>
      <div className="es-light es-power" style={{ background: light("235,105,50") }} />
      <div className="es-light es-water" style={{ background: light("45,125,220") }} />
      <div className="es-dots" style={{ backgroundImage: `radial-gradient(${dot} 1px, transparent 1px)` }} />
      <canvas ref={ref} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
    </div>
  );
}

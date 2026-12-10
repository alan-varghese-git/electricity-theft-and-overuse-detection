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
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const colors = ["255,140,80", "80,165,255"];
    let w = window.innerWidth, h = window.innerHeight, frame = 0, last = performance.now();
    const charges = Array.from({ length: 46 }, (_, i) => ({
      x: Math.random() * w, y: Math.random() * h, angle: Math.random() * Math.PI * 2,
      speed: 8 + Math.random() * 10, color: i % 2, rest: 0,
    }));
    let sparks: { points: number[][]; life: number }[] = [];

    // mouse position (off screen until it moves)
    const mouse = { x: -999, y: -999 };
    const move = (e: PointerEvent) => { mouse.x = e.clientX; mouse.y = e.clientY; };
    const leave = () => { mouse.x = mouse.y = -999; };
    window.addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);

    // dot field: dots ease toward the pointer and settle back like a magnetic field
    const offsets = new Map<string, { x: number; y: number }>();
    const drawDots = () => {
      const R = 150, G = 28;
      const mix = (Math.sin(performance.now() / 1600) + 1) / 2; // same rhythm as the cursor
      const tint = [255 - 175 * mix, 140 + 25 * mix, 80 + 175 * mix].map(Math.round).join(",");
      for (let x = 14; x < w; x += G) {
        for (let y = 14; y < h; y += G) {
          const dx = mouse.x - x, dy = mouse.y - y, d = Math.hypot(dx, dy);
          const k = d < R ? (1 - d / R) ** 2 : 0;
          const key = `${x},${y}`;
          const o = offsets.get(key) ?? { x: 0, y: 0 };
          o.x += (dx * k * 0.22 - o.x) * 0.08;
          o.y += (dy * k * 0.22 - o.y) * 0.08;
          offsets.set(key, o);
          ctx.fillStyle = k > 0.01 ? `rgba(${tint},${0.15 + k * 0.7})` : isDark ? "rgba(255,255,255,0.09)" : "rgba(20,30,70,0.12)";
          ctx.fillRect(x + o.x - 1, y + o.y - 1, 2, 2);
        }
      }
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (still) draw(performance.now());
    };

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      ctx.clearRect(0, 0, w, h);
      drawDots();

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
          a.rest = b.rest = 7; // pause before sparking again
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

      if (!still) frame = requestAnimationFrame(draw);
    };

    resize();
    frame = requestAnimationFrame(draw);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [isDark]);

  // pointer that blends between orange and blue, with a soft halo
  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    const style = document.createElement("style");
    style.textContent = `
      html.es-cursor, html.es-cursor * { cursor: none !important; }
      html.es-cursor input, html.es-cursor textarea { cursor: text !important; }
      html.es-cursor select { cursor: default !important; }
      .es-pointer { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; opacity: 0;
        color: #ff8c50; animation: es-tint 5s ease-in-out infinite alternate; }
      .es-pointer svg { display: block; margin: -2px 0 0 -3px; filter: drop-shadow(0 0 6px currentColor); transition: transform .2s; transform-origin: 3px 2px; }
      .es-pointer i { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%;
        border: 1px solid currentColor; opacity: 0; transform: scale(.5); transition: all .25s; }
      .es-pointer.es-over i { opacity: .8; transform: scale(1); }
      .es-pointer.es-over svg { transform: scale(.8); }
      @keyframes es-tint { to { color: #50a5ff; } }
    `;
    const el = document.createElement("div");
    el.className = "es-pointer";
    el.innerHTML = "<i></i><svg width='22' height='22'><path d='M3 2l6 17 2.4-7.4L19 9z' fill='#fff' stroke='currentColor' stroke-width='1.5' stroke-linejoin='round'/></svg>";
    document.head.appendChild(style);
    document.body.appendChild(el);
    document.documentElement.classList.add("es-cursor");

    const move = (e: PointerEvent) => {
      const target = e.target as Element;
      el.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      el.style.opacity = target.closest("input, textarea, select") ? "0" : "1";
      el.classList.toggle("es-over", !!target.closest("a, button, [role='button']"));
    };
    const leave = () => { el.style.opacity = "0"; };
    window.addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      document.documentElement.classList.remove("es-cursor");
      el.remove();
      style.remove();
    };
  }, []);

  const strength = isDark ? 0.2 : 0.14;
  const light = (rgb: string) => `radial-gradient(closest-side, rgba(${rgb},${strength}), rgba(${rgb},0))`;

  return (
    <div aria-hidden="true" className="es-bg">
      <style dangerouslySetInnerHTML={{ __html: `
        .es-bg { position: fixed; inset: 0; overflow: hidden; pointer-events: none; z-index: 0; }
        .es-light { position: absolute; width: 80vmax; height: 80vmax; border-radius: 50%; }
        .es-power { top: -40vmax; right: -25vmax; animation: es-drift 24s ease-in-out infinite alternate; }
        .es-water { bottom: -45vmax; left: -25vmax; animation: es-drift 30s ease-in-out infinite alternate-reverse; }
        @keyframes es-drift { from { transform: translate(0, 0) scale(1); } to { transform: translate(-6vw, 5vh) scale(1.12); } }
        @media (prefers-reduced-motion: reduce) { .es-light { animation: none !important; } }
      ` }} />
      <div className="es-light es-power" style={{ background: light("235,105,50") }} />
      <div className="es-light es-water" style={{ background: light("45,125,220") }} />
      <canvas ref={ref} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
    </div>
  );
}

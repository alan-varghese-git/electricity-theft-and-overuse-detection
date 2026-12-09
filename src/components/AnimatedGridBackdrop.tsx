import React, { useEffect, useRef } from 'react';

interface AnimatedGridBackdropProps {
  /** 'hero' uses richer electrical intensity for LoginPortal; 'console' is calibrated for data-dense dashboards */
  variant?: 'hero' | 'console';
}

interface GridNode {
  x: number;
  y: number;
  energy: number;
  isSubstation: boolean;
}

interface CurrentPacket {
  fromIdx: number;
  toIdx: number;
  progress: number;
  speed: number;
  isHot: boolean;
}

interface ElectricArc {
  points: { x: number; y: number }[];
  branch?: { x: number; y: number }[];
  life: number;
  maxLife: number;
}

/**
 * Full-viewport GPU-friendly Canvas renderer for live electrical grid phenomena:
 * - Orthogonal high-voltage power busbars & substation transformer nodes
 * - Animated current packets racing along transmission conduits
 * - Periodic high-voltage micro-arc lightning discharges between energized nodes
 * - Live dual-phase 60Hz AC sine waveforms reacting smoothly to vertical scroll
 * - Subtle pointer-proximity electrostatic node energization
 */
export const AnimatedGridBackdrop: React.FC<AnimatedGridBackdropProps> = ({
  variant = 'console',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isHero = variant === 'hero';
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let nodes: GridNode[] = [];
    let edges: [number, number][] = [];
    let adjacency: number[][] = [];
    let packets: CurrentPacket[] = [];
    let arcs: ElectricArc[] = [];

    const pointer = { x: -9999, y: -9999, active: false };
    let scrollOffset = window.scrollY || 0;
    let lastTime = performance.now();
    let arcCooldown = isHero ? 0.9 : 2.1;
    let rafId = 0;

    const buildGridTopology = () => {
      const cell = width < 640 ? 86 : 104;
      const cols = Math.ceil(width / cell) + 2;
      const rows = Math.ceil(height / cell) + 2;
      const offsetX = ((width - (cols - 1) * cell) * 0.5);
      const offsetY = ((height - (rows - 1) * cell) * 0.5);

      nodes = [];
      edges = [];
      adjacency = [];

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const isSubstation = (r + c) % 3 === 0 && (r % 2 === 1 || c % 2 === 1);
          nodes.push({
            x: offsetX + c * cell,
            y: offsetY + r * cell,
            energy: isSubstation ? 0.25 : 0,
            isSubstation,
          });
          adjacency.push([]);
        }
      }

      const addEdge = (a: number, b: number) => {
        edges.push([a, b]);
        adjacency[a].push(b);
        adjacency[b].push(a);
      };

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          // Create clean architectural power-busbar routes (structured sparse mesh)
          if (c < cols - 1 && ((r + c) % 2 === 0 || r % 3 === 0)) {
            addEdge(idx, idx + 1);
          }
          if (r < rows - 1 && ((r * 2 + c) % 3 !== 1 || c % 3 === 0)) {
            addEdge(idx, idx + cols);
          }
        }
      }

      const targetPackets = isHero
        ? Math.min(24, Math.max(12, Math.floor((width * height) / 52000)))
        : Math.min(14, Math.max(8, Math.floor((width * height) / 88000)));

      packets = [];
      for (let i = 0; i < targetPackets; i++) {
        spawnPacket();
      }
    };

    const spawnPacket = () => {
      if (edges.length === 0) return;
      const [a, b] = edges[Math.floor(Math.random() * edges.length)];
      const forward = Math.random() > 0.5;
      packets.push({
        fromIdx: forward ? a : b,
        toIdx: forward ? b : a,
        progress: Math.random(),
        speed: (isHero ? 0.48 : 0.34) + Math.random() * 0.45,
        isHot: Math.random() > 0.22,
      });
    };

    const buildJaggedSegment = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      segments: number,
      jitter: number
    ) => {
      const pts: { x: number; y: number }[] = [{ x: x1, y: y1 }];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;

      for (let i = 1; i < segments; i++) {
        const t = i / segments;
        const envelope = Math.sin(t * Math.PI);
        const offset = (Math.random() - 0.5) * 2 * jitter * envelope;
        pts.push({
          x: x1 + dx * t + nx * offset,
          y: y1 + dy * t + ny * offset,
        });
      }
      pts.push({ x: x2, y: y2 });
      return pts;
    };

    const spawnElectricArc = () => {
      if (edges.length === 0) return;
      // Prefer edges visible in the central or upper frame
      const [aIdx, bIdx] = edges[Math.floor(Math.random() * edges.length)];
      const a = nodes[aIdx];
      const b = nodes[bIdx];
      if (!a || !b) return;

      const mainPts = buildJaggedSegment(a.x, a.y, b.x, b.y, 7, 13);
      let branch: { x: number; y: number }[] | undefined;

      if (Math.random() > 0.4 && mainPts.length > 4) {
        const fork = mainPts[3];
        const angle = Math.atan2(b.y - a.y, b.x - a.x) + (Math.random() > 0.5 ? 0.55 : -0.55);
        const branchLen = 24 + Math.random() * 28;
        branch = buildJaggedSegment(
          fork.x,
          fork.y,
          fork.x + Math.cos(angle) * branchLen,
          fork.y + Math.sin(angle) * branchLen,
          4,
          7
        );
      }

      a.energy = 1;
      b.energy = 1;

      arcs.push({
        points: mainPts,
        branch,
        life: 0,
        maxLife: 0.24 + Math.random() * 0.16,
      });
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildGridTopology();
    };

    const onScroll = () => {
      scrollOffset = window.scrollY || 0;
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const t = now * 0.001;

      const isDark = document.documentElement.classList.contains('dark');
      const intensity = isHero ? 1 : 0.62;

      ctx.clearRect(0, 0, width, height);

      // Subtle vertical parallax drift coupled to page scroll
      const parallaxY = -(scrollOffset * 0.08) % 104;

      // 1. Subtle Ambient Transformer Corona Glows
      const topGlow = ctx.createRadialGradient(
        width * 0.5,
        -40,
        10,
        width * 0.5,
        -40,
        Math.max(width * 0.55, 420)
      );
      if (isDark) {
        topGlow.addColorStop(0, `rgba(208, 91, 55, ${0.15 * intensity})`);
        topGlow.addColorStop(0.5, `rgba(208, 91, 55, ${0.04 * intensity})`);
        topGlow.addColorStop(1, 'rgba(6, 5, 23, 0)');
      } else {
        topGlow.addColorStop(0, `rgba(208, 91, 55, ${0.09 * intensity})`);
        topGlow.addColorStop(0.55, `rgba(208, 91, 55, ${0.025 * intensity})`);
        topGlow.addColorStop(1, 'rgba(247, 247, 250, 0)');
      }
      ctx.fillStyle = topGlow;
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.translate(0, parallaxY);

      // 2. Orthogonal Smart-Grid Power Busbars
      ctx.lineWidth = 1;
      ctx.strokeStyle = isDark
        ? `rgba(147, 145, 176, ${0.095 * intensity})`
        : `rgba(73, 71, 104, ${0.075 * intensity})`;
      ctx.beginPath();
      for (let i = 0; i < edges.length; i++) {
        const a = nodes[edges[i][0]];
        const b = nodes[edges[i][1]];
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();

      // 3. Pointer Electrostatic Proximity Field & Node Energy Decay
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.energy = Math.max(n.isSubstation ? 0.16 : 0, n.energy - dt * 1.45);

        if (pointer.active) {
          const dist = Math.hypot(n.x - pointer.x, n.y + parallaxY - pointer.y);
          if (dist < 155) {
            const boost = (1 - dist / 155) * 0.85;
            if (boost > n.energy) n.energy = boost;
          }
        }
      }

      // 4. Update & Draw Traveling Electrical Current Packets
      if (!prefersReduced) {
        for (let i = 0; i < packets.length; i++) {
          const p = packets[i];
          p.progress += p.speed * dt;
          if (p.progress >= 1) {
            const arrivedNode = nodes[p.toIdx];
            if (arrivedNode) {
              arrivedNode.energy = Math.min(1, arrivedNode.energy + 0.85);
            }
            const neighbors = adjacency[p.toIdx];
            if (neighbors && neighbors.length > 0) {
              const filtered = neighbors.filter((nIdx) => nIdx !== p.fromIdx);
              const pool = filtered.length > 0 ? filtered : neighbors;
              const nextIdx = pool[Math.floor(Math.random() * pool.length)];
              p.fromIdx = p.toIdx;
              p.toIdx = nextIdx;
              p.progress = 0;
            } else {
              p.progress = 0;
            }
          }

          const a = nodes[p.fromIdx];
          const b = nodes[p.toIdx];
          if (!a || !b) continue;

          const headX = a.x + (b.x - a.x) * p.progress;
          const headY = a.y + (b.y - a.y) * p.progress;
          const tailProgress = Math.max(0, p.progress - 0.38);
          const tailX = a.x + (b.x - a.x) * tailProgress;
          const tailY = a.y + (b.y - a.y) * tailProgress;

          const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
          if (p.isHot) {
            grad.addColorStop(0, 'rgba(208, 91, 55, 0)');
            grad.addColorStop(0.65, `rgba(208, 91, 55, ${0.65 * intensity})`);
            grad.addColorStop(1, isDark ? `rgba(246, 203, 189, ${0.95 * intensity})` : `rgba(184, 72, 38, ${0.88 * intensity})`);
          } else {
            grad.addColorStop(0, 'rgba(14, 165, 233, 0)');
            grad.addColorStop(0.7, `rgba(14, 165, 233, ${0.42 * intensity})`);
            grad.addColorStop(1, isDark ? `rgba(186, 230, 253, ${0.75 * intensity})` : `rgba(2, 132, 199, ${0.65 * intensity})`);
          }

          ctx.strokeStyle = grad;
          ctx.lineWidth = isHero ? 2 : 1.6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(headX, headY);
          ctx.stroke();

          // Luminous voltage spark head
          ctx.fillStyle = p.isHot
            ? isDark
              ? `rgba(253, 244, 241, ${0.9 * intensity})`
              : `rgba(208, 91, 55, ${0.9 * intensity})`
            : isDark
            ? `rgba(186, 230, 253, ${0.78 * intensity})`
            : `rgba(14, 165, 233, ${0.75 * intensity})`;
          ctx.beginPath();
          ctx.arc(headX, headY, isHero ? 2.1 : 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Substation Transformer Junction Nodes
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!n.isSubstation && n.energy < 0.12) continue;

        const glowAlpha = n.energy * (isDark ? 0.55 : 0.35) * intensity;
        if (glowAlpha > 0.03) {
          const halo = ctx.createRadialGradient(n.x, n.y, 1, n.x, n.y, 16 + n.energy * 10);
          halo.addColorStop(0, `rgba(208, 91, 55, ${glowAlpha})`);
          halo.addColorStop(1, 'rgba(208, 91, 55, 0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(n.x, n.y, 16 + n.energy * 10, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = isDark
          ? `rgba(227, 121, 86, ${(0.22 + n.energy * 0.72) * intensity})`
          : `rgba(184, 72, 38, ${(0.18 + n.energy * 0.62) * intensity})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.isSubstation ? 2.2 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Periodic High-Voltage Micro-Arc Discharges
      if (!prefersReduced) {
        arcCooldown -= dt;
        if (arcCooldown <= 0) {
          spawnElectricArc();
          arcCooldown = (isHero ? 1.15 : 2.6) + Math.random() * (isHero ? 1.8 : 3.0);
        }

        for (let i = arcs.length - 1; i >= 0; i--) {
          const arc = arcs[i];
          arc.life += dt;
          if (arc.life >= arc.maxLife) {
            arcs.splice(i, 1);
            continue;
          }

          const ratio = 1 - arc.life / arc.maxLife;
          // Crisp electric double-flicker envelope
          const flicker = ratio > 0.6 ? 1 : ratio > 0.35 ? 0.45 : ratio * 2.2;
          const alpha = Math.min(1, flicker) * (isHero ? 0.85 : 0.55);

          const strokePolyline = (pts: { x: number; y: number }[], widthPx: number, color: string) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = widthPx;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let k = 1; k < pts.length; k++) {
              ctx.lineTo(pts[k].x, pts[k].y);
            }
            ctx.stroke();
          };

          // Outer Chilean Fire plasma glow
          strokePolyline(arc.points, 4.5, `rgba(208, 91, 55, ${alpha * 0.32})`);
          // Inner incandescent core
          strokePolyline(
            arc.points,
            1.4,
            isDark ? `rgba(253, 244, 241, ${alpha * 0.92})` : `rgba(208, 91, 55, ${alpha * 0.88})`
          );

          if (arc.branch) {
            strokePolyline(arc.branch, 2.5, `rgba(208, 91, 55, ${alpha * 0.22})`);
            strokePolyline(
              arc.branch,
              1,
              isDark ? `rgba(246, 203, 189, ${alpha * 0.75})` : `rgba(184, 72, 38, ${alpha * 0.72})`
            );
          }
        }
      }

      ctx.restore();

      // 7. Live 60Hz Dual-Phase AC Sine Waveforms (Scroll-Modulated Phase)
      const waveBaseY = isHero ? height * 0.76 : height * 0.86;
      const phaseShift = t * 2.1 + scrollOffset * 0.008;
      const drawACWave = (
        amp: number,
        freq: number,
        phase: number,
        color: string,
        lineWidth: number
      ) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        const step = width < 640 ? 12 : 8;
        for (let x = 0; x <= width; x += step) {
          const envelope = Math.sin((x / width) * Math.PI);
          const y =
            waveBaseY +
            Math.sin(x * freq + phase) * amp * (0.45 + 0.55 * envelope) +
            Math.sin(x * freq * 2.1 - phase * 0.7) * (amp * 0.18);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };

      // Primary phase wave (Chilean Fire)
      drawACWave(
        isHero ? 26 : 16,
        0.0095,
        prefersReduced ? 0 : phaseShift,
        isDark
          ? `rgba(208, 91, 55, ${isHero ? 0.24 : 0.12})`
          : `rgba(208, 91, 55, ${isHero ? 0.18 : 0.09})`,
        isHero ? 1.6 : 1.2
      );

      // Secondary phase-shifted harmonic wave
      drawACWave(
        isHero ? 17 : 11,
        0.0125,
        prefersReduced ? 1.2 : -phaseShift * 0.78 + 1.4,
        isDark
          ? `rgba(227, 121, 86, ${isHero ? 0.14 : 0.07})`
          : `rgba(105, 103, 135, ${isHero ? 0.13 : 0.07})`,
        1.1
      );

      if (!prefersReduced) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !prefersReduced) {
        lastTime = performance.now();
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(drawFrame);
      } else {
        cancelAnimationFrame(rafId);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [variant]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 select-none"
    />
  );
};

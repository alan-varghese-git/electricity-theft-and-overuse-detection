import React, { useId, useState, useRef, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { HourlyReadingPoint } from '../types';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface UsageVariationChartProps {
  history: HourlyReadingPoint[];
  sanctionedLoadKw: number;
  currentPowerKw: number;
  currentWaterLph: number;
  activeHour: number;
  activeMinute?: number;
  metricMode?: 'both' | 'power' | 'water';
  heightClassName?: string;
  chartWidth?: number;
  chartHeight?: number;
  isLiveStreaming?: boolean;
  showTimeLabels?: boolean;
  powerDeltaKw?: number;
  /** Key prefix that triggers fresh entrance draw when switching meters */
  seriesKey: string;
}

interface Coord {
  x: number;
  y: number;
}

interface HourlySample {
  hour: number;
  timeLabel: string;
  powerKw: number;
  waterLph: number;
  deltaKw: number;
}

interface EndSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface ShockRing {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  color: string;
  maxRadius: number;
}

/**
 * Generates a smooth, overshoot-clamped cubic Bezier SVG path through ordered points.
 */
function buildSmoothPath(coords: Coord[], baselineY: number, topY: number): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;

  const clampY = (y: number) => Math.max(topY, Math.min(baselineY, y));
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;

  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  return d;
}

function buildAreaPath(linePath: string, coords: Coord[], baselineY: number): string {
  if (!linePath || coords.length < 2) return '';
  const first = coords[0];
  const last = coords[coords.length - 1];
  return `${linePath} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

/**
 * Draws a smooth, overshoot-clamped cubic spline path onto a 2D canvas context.
 */
function traceSmoothCanvasCurve(
  ctx: CanvasRenderingContext2D,
  pts: Coord[],
  topY: number,
  bottomY: number
) {
  if (pts.length === 0) return;
  const clampY = (y: number) => Math.max(topY, Math.min(bottomY, y));

  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);

    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}

/**
 * Builds a rolling 24-hour chronological array ending at `endHour` on the right edge.
 */
function buildRollingHourlySamples(
  effectiveHistory: HourlyReadingPoint[],
  endHour: number
): HourlySample[] {
  const result: HourlySample[] = [];
  const total = 24;
  for (let offset = total - 1; offset >= 0; offset--) {
    const h = (endHour - offset + 24) % 24;
    const pt = effectiveHistory[h] || {
      hour: h,
      timeLabel: `${h.toString().padStart(2, '0')}:00`,
      powerKw: 0,
      waterLph: 0,
    };
    const prevPower = result.length > 0 ? result[result.length - 1].powerKw : pt.powerKw;
    result.push({
      hour: h,
      timeLabel: `${h.toString().padStart(2, '0')}:00`,
      powerKw: pt.powerKw,
      waterLph: pt.waterLph,
      deltaKw: Number((pt.powerKw - prevPower).toFixed(2)),
    });
  }
  return result;
}

export const UsageVariationChart: React.FC<UsageVariationChartProps> = ({
  history,
  sanctionedLoadKw,
  currentPowerKw,
  currentWaterLph,
  activeHour,
  activeMinute = 0,
  metricMode = 'both',
  heightClassName = 'h-48',
  chartWidth = 720,
  chartHeight = 190,
  isLiveStreaming = false,
  showTimeLabels = true,
  powerDeltaKw = 0,
  seriesKey,
}) => {
  const uid = useId().replace(/:/g, '');
  const [viewMode, setViewMode] = useState<'hourly' | '24h'>('hourly');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hourlyHoverSample, setHourlyHoverSample] = useState<HourlySample | null>(null);

  const normalizedHour = ((Math.floor(activeHour) % 24) + 24) % 24;
  const minuteFrac = Math.max(0, Math.min(59, activeMinute)) / 60;

  // Anchor the active hour point to the live reading without touching any other hour
  const effectiveHistory: HourlyReadingPoint[] = useMemo(
    () =>
      history.map((pt, idx) =>
        idx === normalizedHour
          ? {
              ...pt,
              powerKw: currentPowerKw,
              waterLph: currentWaterLph,
            }
          : pt
      ),
    [history, normalizedHour, currentPowerKw, currentWaterLph]
  );

  // Rolling 24-hour window ending at normalizedHour on the right edge
  const rollingSamples: HourlySample[] = useMemo(
    () => buildRollingHourlySamples(effectiveHistory, normalizedHour),
    [effectiveHistory, normalizedHour]
  );

  const latestRolling = rollingSamples[rollingSamples.length - 1];

  // Store refs for the hourly moving canvas engine so it updates ONLY on hourly or data changes (never per-second!)
  const engineStateRef = useRef({
    samples: rollingSamples,
    sanctionedLoadKw,
    metricMode,
    isLiveStreaming,
    activeHour: normalizedHour,
    seriesKey,
    // Transition state for smooth 1-hour leftward shift + right-edge bursts
    shiftProgress: 1, // 0 -> 1 over ~850ms when hour advances
    shiftStartPerf: 0,
    prevTipPowerKw: currentPowerKw,
    prevTipWaterLph: currentWaterLph,
    pendingBurstDelta: 0 as number | null,
    burstNonce: 0,
  });

  // Trigger smooth leftward hourly shift + right-edge spark/ring animation ONLY when the hour advances or a scenario changes
  const prevSnapshotRef = useRef<{
    hour: number;
    seriesKey: string;
    powerKw: number;
    waterLph: number;
  }>({
    hour: normalizedHour,
    seriesKey,
    powerKw: currentPowerKw,
    waterLph: currentWaterLph,
  });

  useEffect(() => {
    const prev = prevSnapshotRef.current;
    const st = engineStateRef.current;

    const hourChanged = prev.hour !== normalizedHour;
    const seriesChanged = prev.seriesKey !== seriesKey;
    const significantManualChange =
      !hourChanged &&
      !seriesChanged &&
      (Math.abs(prev.powerKw - currentPowerKw) >= 0.05 ||
        Math.abs(prev.waterLph - currentWaterLph) >= 0.5);

    if (seriesChanged) {
      st.samples = rollingSamples;
      st.shiftProgress = 1;
      st.prevTipPowerKw = currentPowerKw;
      st.prevTipWaterLph = currentWaterLph;
      st.pendingBurstDelta = null;
    } else if (hourChanged) {
      // Shift leftward smoothly by 1 hour and fire right-end ripple + spark burst
      st.prevTipPowerKw = prev.powerKw;
      st.prevTipWaterLph = prev.waterLph;
      st.samples = rollingSamples;
      st.shiftProgress = 0;
      st.shiftStartPerf = performance.now();
      st.pendingBurstDelta = Number((currentPowerKw - prev.powerKw).toFixed(2));
      st.burstNonce += 1;
    } else if (significantManualChange) {
      // Scenario injected (Theft / Overuse / Vacant / Restore) on current hour
      st.prevTipPowerKw = prev.powerKw;
      st.prevTipWaterLph = prev.waterLph;
      st.samples = rollingSamples;
      st.shiftProgress = 0.25;
      st.shiftStartPerf = performance.now() - 200;
      st.pendingBurstDelta = Number((currentPowerKw - prev.powerKw).toFixed(2));
      st.burstNonce += 1;
    } else {
      st.samples = rollingSamples;
    }

    st.sanctionedLoadKw = sanctionedLoadKw;
    st.metricMode = metricMode;
    st.isLiveStreaming = isLiveStreaming;
    st.activeHour = normalizedHour;
    st.seriesKey = seriesKey;

    prevSnapshotRef.current = {
      hour: normalizedHour,
      seriesKey,
      powerKw: currentPowerKw,
      waterLph: currentWaterLph,
    };
  }, [
    rollingSamples,
    normalizedHour,
    seriesKey,
    currentPowerKw,
    currentWaterLph,
    sanctionedLoadKw,
    metricMode,
    isLiveStreaming,
  ]);

  const hoverXRef = useRef<number | null>(null);

  // Smooth hourly-moving canvas renderer (advances ONLY each hour — never per second)
  useEffect(() => {
    if (viewMode !== 'hourly') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const SHIFT_DURATION_MS = 850;
    const sparks: EndSpark[] = [];
    const rings: ShockRing[] = [];
    let lastHandledBurstNonce = engineStateRef.current.burstNonce;
    let prevFramePerf = performance.now();
    let rafId = 0;
    let lastHoveredHour: number | null = null;

    const spawnHourlyEndBurst = (
      tipX: number,
      tipY: number,
      deltaKw: number,
      waterTipY: number | null
    ) => {
      if (prefersReduced) return;
      const isSurge = deltaKw >= 0;
      const magnitude = Math.min(1.8, 0.65 + Math.abs(deltaKw) * 0.9);
      const primaryColor = isSurge ? '#D05B37' : '#10B981';
      const brightColor = isSurge ? '#FDF4F1' : '#A7F3D0';

      // Primary expanding concentric ripple ring at power tip
      rings.push({
        x: tipX,
        y: tipY,
        age: 0,
        maxAge: 1.05,
        color: primaryColor,
        maxRadius: 16 + magnitude * 11,
      });

      // Secondary echo shockwave ring
      rings.push({
        x: tipX,
        y: tipY,
        age: -0.18,
        maxAge: 0.95,
        color: isSurge ? '#E37956' : '#34D399',
        maxRadius: 24 + magnitude * 12,
      });

      if (waterTipY !== null) {
        rings.push({
          x: tipX,
          y: waterTipY,
          age: 0,
          maxAge: 0.95,
          color: '#0EA5E9',
          maxRadius: 14,
        });
      }

      // Emit energy micro-sparks off the leading right hourly endpoint
      const sparkCount = Math.min(14, Math.max(6, Math.round(6 + Math.abs(deltaKw) * 6)));
      for (let i = 0; i < sparkCount; i++) {
        const angle = (Math.random() - 0.5) * Math.PI * 1.45 + (isSurge ? -0.3 : 0.3);
        const speed = 22 + Math.random() * 48 * magnitude;
        sparks.push({
          x: tipX,
          y: tipY,
          vx: Math.cos(angle) * speed - 14,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: 0.5 + Math.random() * 0.55,
          size: 1.4 + Math.random() * 1.6,
          color: i % 2 === 0 ? brightColor : primaryColor,
        });
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const render = (nowPerf: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowPerf - prevFramePerf) / 1000));
      prevFramePerf = nowPerf;

      const rect = canvas.getBoundingClientRect();
      const width = rect.width;
      const height = rect.height;

      if (width > 0 && height > 0) {
        const st = engineStateRef.current;
        const samples = st.samples;
        const sanctioned = st.sanctionedLoadKw;
        const mode = st.metricMode;
        const showPower = mode === 'both' || mode === 'power';
        const showWater = mode === 'both' || mode === 'water';

        const padLeft = 10;
        const padRight = width < 420 ? 58 : 74;
        const padTop = 16;
        const padBottom = 22;
        const plotW = Math.max(40, width - padLeft - padRight);
        const plotH = Math.max(40, height - padTop - padBottom);
        const baselineY = padTop + plotH;
        const count = Math.max(2, samples.length);
        const stepX = plotW / (count - 1);
        const rightTipX = padLeft + plotW;

        // Advance hourly leftward shift transition smoothly (only active during the 850ms after an hour tick)
        if (st.shiftProgress < 1) {
          if (prefersReduced) {
            st.shiftProgress = 1;
          } else {
            const elapsed = nowPerf - st.shiftStartPerf;
            st.shiftProgress = Math.min(1, Math.max(0, elapsed / SHIFT_DURATION_MS));
          }
        }

        const easeShift = 1 - Math.pow(1 - st.shiftProgress, 3);
        const remainingSlidePx = (1 - easeShift) * stepX;

        const isDark = document.documentElement.classList.contains('dark');

        // Dynamic Y bounds scaled cleanly to the 24-hour window + sanctioned load
        let maxPower = Math.max(sanctioned * 1.45, 5);
        let maxWater = 50;
        for (let i = 0; i < samples.length; i++) {
          if (samples[i].powerKw * 1.2 > maxPower) maxPower = samples[i].powerKw * 1.2;
          if (samples[i].waterLph * 1.22 > maxWater) maxWater = samples[i].waterLph * 1.22;
        }

        const toPowerY = (kw: number) => baselineY - (Math.max(0, kw) / maxPower) * plotH;
        const toWaterY = (lph: number) => baselineY - (Math.max(0, lph) / maxWater) * plotH;

        const latest = samples[samples.length - 1] || {
          hour: st.activeHour,
          timeLabel: `${st.activeHour.toString().padStart(2, '0')}:00`,
          powerKw: 0,
          waterLph: 0,
          deltaKw: 0,
        };

        // Smoothly ease the leading right-end value from previous hour to new hour during shift
        const interpP =
          st.shiftProgress < 1
            ? st.prevTipPowerKw + (latest.powerKw - st.prevTipPowerKw) * easeShift
            : latest.powerKw;
        const interpW =
          st.shiftProgress < 1
            ? st.prevTipWaterLph + (latest.waterLph - st.prevTipWaterLph) * easeShift
            : latest.waterLph;

        const rightPowerY = toPowerY(interpP);
        const rightWaterY = toWaterY(interpW);

        // Fire right-end burst once per hour change / manual injection
        if (st.burstNonce !== lastHandledBurstNonce) {
          lastHandledBurstNonce = st.burstNonce;
          const burstDelta = st.pendingBurstDelta ?? latest.deltaKw;
          spawnHourlyEndBurst(
            rightTipX,
            toPowerY(latest.powerKw),
            burstDelta,
            showWater ? toWaterY(latest.waterLph) : null
          );
        }

        ctx.clearRect(0, 0, width, height);

        // 1. Horizontal Gridlines
        ctx.strokeStyle = isDark ? 'rgba(147, 145, 176, 0.13)' : 'rgba(105, 103, 135, 0.14)';
        ctx.lineWidth = 1;
        for (let g = 0; g <= 3; g++) {
          const y = Math.round(padTop + (g / 3) * plotH) + 0.5;
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(rightTipX, y);
          ctx.stroke();
        }

        // 2. Hourly Vertical Gridlines & Sliding Hour Labels (every 4 hours)
        ctx.save();
        ctx.beginPath();
        ctx.rect(padLeft - 4, padTop, plotW + 10, plotH + 22);
        ctx.clip();

        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        const timeTextColor = isDark ? 'rgba(147, 145, 176, 0.62)' : 'rgba(105, 103, 135, 0.72)';
        const vGridColor = isDark ? 'rgba(147, 145, 176, 0.08)' : 'rgba(105, 103, 135, 0.09)';

        for (let i = 0; i < samples.length - 1; i++) {
          const x = padLeft + i * stepX + remainingSlidePx;
          if (x < padLeft - 8 || x > rightTipX - 4) continue;
          if (samples[i].hour % 4 === 0) {
            ctx.strokeStyle = vGridColor;
            ctx.beginPath();
            ctx.moveTo(x, padTop);
            ctx.lineTo(x, baselineY);
            ctx.stroke();

            if (showTimeLabels && x > padLeft + 18 && x < rightTipX - 28) {
              ctx.fillStyle = timeTextColor;
              ctx.fillText(samples[i].timeLabel, x, baselineY + 14);
            }
          }
        }
        ctx.restore();

        // Active Right-Edge Hour Label
        if (showTimeLabels) {
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillStyle = '#D05B37';
          ctx.fillText(latest.timeLabel, rightTipX, baselineY + 14);
        }

        // Build screen coordinates for all 24 hourly points (sliding leftward smoothly on hour change)
        const powerPts: Coord[] = [];
        const waterPts: Coord[] = [];

        for (let i = 0; i < samples.length - 1; i++) {
          const x = padLeft + i * stepX + remainingSlidePx;
          powerPts.push({ x, y: toPowerY(samples[i].powerKw) });
          waterPts.push({ x, y: toWaterY(samples[i].waterLph) });
        }
        // Rightmost active-hour endpoint stays anchored to right edge
        powerPts.push({ x: rightTipX, y: rightPowerY });
        waterPts.push({ x: rightTipX, y: rightWaterY });

        // 3. Clip interior for hourly variation bars, curves, and right-edge curtain
        ctx.save();
        ctx.beginPath();
        ctx.rect(padLeft, padTop - 4, plotW + 1, plotH + 6);
        ctx.clip();

        // Hourly Usage Variation Micro-Bars along baseline (color-coded by surge/drop & sanctioned limit)
        if (showPower) {
          const bw = Math.max(3, Math.min(8, stepX * 0.36));
          for (let i = 0; i < samples.length; i++) {
            const isNewest = i === samples.length - 1;
            const x = isNewest ? rightTipX - bw * 0.45 : padLeft + i * stepX + remainingSlidePx;
            if (x < padLeft - 6 || x > rightTipX + 2) continue;

            const pt = samples[i];
            const barH = Math.min(26, 3 + (pt.powerKw / maxPower) * 18 + Math.abs(pt.deltaKw) * 4);
            const isOver = pt.powerKw > sanctioned;
            const isSurge = pt.deltaKw >= 0;

            if (isNewest) {
              ctx.fillStyle = isOver
                ? 'rgba(245, 158, 11, 0.88)'
                : isSurge
                ? 'rgba(208, 91, 55, 0.88)'
                : 'rgba(16, 185, 129, 0.85)';
            } else {
              ctx.fillStyle = isOver
                ? 'rgba(245, 158, 11, 0.36)'
                : isSurge
                ? 'rgba(208, 91, 55, 0.28)'
                : 'rgba(14, 165, 233, 0.24)';
            }

            ctx.beginPath();
            ctx.roundRect(x - bw / 2, baselineY - barH, bw, barH, 1.5);
            ctx.fill();
          }
        }

        // Sanctioned Load Dashed Threshold Line
        if (showPower) {
          const limY = Math.max(padTop + 4, Math.min(baselineY - 2, toPowerY(sanctioned)));
          ctx.save();
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.78)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(padLeft, limY);
          ctx.lineTo(rightTipX, limY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '600 9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = isDark ? 'rgba(52, 211, 153, 0.9)' : 'rgba(5, 150, 105, 0.9)';
          ctx.fillText(`Limit ${sanctioned.toFixed(1)} kW`, padLeft + 6, Math.max(padTop + 10, limY - 5));
          ctx.restore();
        }

        // Water Area + Smooth Curve
        if (showWater && waterPts.length >= 2) {
          const waterGrad = ctx.createLinearGradient(0, padTop, 0, baselineY);
          waterGrad.addColorStop(0, isDark ? 'rgba(14, 165, 233, 0.24)' : 'rgba(14, 165, 233, 0.18)');
          waterGrad.addColorStop(0.85, 'rgba(14, 165, 233, 0.03)');
          waterGrad.addColorStop(1, 'rgba(14, 165, 233, 0)');

          ctx.beginPath();
          traceSmoothCanvasCurve(ctx, waterPts, padTop, baselineY);
          ctx.lineTo(waterPts[waterPts.length - 1].x, baselineY);
          ctx.lineTo(waterPts[0].x, baselineY);
          ctx.closePath();
          ctx.fillStyle = waterGrad;
          ctx.fill();

          ctx.beginPath();
          traceSmoothCanvasCurve(ctx, waterPts, padTop, baselineY);
          ctx.strokeStyle = '#0EA5E9';
          ctx.lineWidth = 2;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.stroke();
        }

        // Power Area + Smooth Curve + Luminous Right-End Energy Tail
        if (showPower && powerPts.length >= 2) {
          const powerGrad = ctx.createLinearGradient(0, padTop, 0, baselineY);
          powerGrad.addColorStop(0, isDark ? 'rgba(208, 91, 55, 0.36)' : 'rgba(208, 91, 55, 0.25)');
          powerGrad.addColorStop(0.75, 'rgba(208, 91, 55, 0.07)');
          powerGrad.addColorStop(1, 'rgba(208, 91, 55, 0)');

          ctx.beginPath();
          traceSmoothCanvasCurve(ctx, powerPts, padTop, baselineY);
          ctx.lineTo(powerPts[powerPts.length - 1].x, baselineY);
          ctx.lineTo(powerPts[0].x, baselineY);
          ctx.closePath();
          ctx.fillStyle = powerGrad;
          ctx.fill();

          const strokeGrad = ctx.createLinearGradient(padLeft, 0, rightTipX, 0);
          strokeGrad.addColorStop(0, 'rgba(208, 91, 55, 0.58)');
          strokeGrad.addColorStop(0.72, '#D05B37');
          strokeGrad.addColorStop(0.93, '#E37956');
          strokeGrad.addColorStop(1, '#FDF4F1');

          ctx.save();
          ctx.shadowColor = 'rgba(208, 91, 55, 0.5)';
          ctx.shadowBlur = isDark ? 8 : 4;
          ctx.beginPath();
          traceSmoothCanvasCurve(ctx, powerPts, padTop, baselineY);
          ctx.strokeStyle = strokeGrad;
          ctx.lineWidth = 2.5;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.stroke();
          ctx.restore();
        }

        // Subtle Leading-Edge Vertical Energy Curtain at right end
        const edgeGrad = ctx.createLinearGradient(rightTipX - 28, 0, rightTipX, 0);
        edgeGrad.addColorStop(0, 'rgba(208, 91, 55, 0)');
        edgeGrad.addColorStop(1, isDark ? 'rgba(208, 91, 55, 0.14)' : 'rgba(208, 91, 55, 0.08)');
        ctx.fillStyle = edgeGrad;
        ctx.fillRect(rightTipX - 28, padTop, 28, plotH);

        ctx.restore(); // end interior clip

        // 4. Right-End Vertical Current-Hour Guide Line
        ctx.strokeStyle = 'rgba(208, 91, 55, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(rightTipX + 0.5, padTop);
        ctx.lineTo(rightTipX + 0.5, baselineY);
        ctx.stroke();
        ctx.setLineDash([]);

        // 5. Update & Render Hourly Arrival Shockwave Rings at right tip
        for (let i = rings.length - 1; i >= 0; i--) {
          const r = rings[i];
          r.age += dt;
          if (r.age >= r.maxAge) {
            rings.splice(i, 1);
            continue;
          }
          if (r.age < 0) continue;
          const p = r.age / r.maxAge;
          const easeOut = 1 - Math.pow(1 - p, 2.5);
          const radius = 4 + easeOut * r.maxRadius;
          const alpha = (1 - p) * 0.75;

          ctx.beginPath();
          ctx.arc(rightTipX, r.y, radius, 0, Math.PI * 2);
          ctx.strokeStyle = r.color;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 1.7 * (1 - p * 0.5);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // 6. Update & Render Hourly Energy Micro-Sparks bursting from right endpoint
        for (let i = sparks.length - 1; i >= 0; i--) {
          const sp = sparks[i];
          sp.life += dt;
          if (sp.life >= sp.maxLife) {
            sparks.splice(i, 1);
            continue;
          }
          const prevX = sp.x;
          const prevY = sp.y;
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.vx *= 0.94;
          sp.vy *= 0.94;

          const alpha = 1 - sp.life / sp.maxLife;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = sp.color;
          ctx.lineWidth = sp.size;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(prevX, prevY);
          ctx.lineTo(sp.x, sp.y);
          ctx.stroke();
          ctx.restore();
        }

        // 7. Ambient Calm Breathing Right-Edge Beacon (visual glow only — data never changes between hours)
        if (showWater) {
          ctx.beginPath();
          ctx.arc(rightTipX, rightWaterY, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = '#E0F2FE';
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#0EA5E9';
          ctx.stroke();
        }

        if (showPower) {
          const breath = prefersReduced ? 0.5 : (Math.sin(nowPerf * 0.0028) + 1) * 0.5;
          const haloRadius = 11 + breath * 5;
          const halo = ctx.createRadialGradient(
            rightTipX,
            rightPowerY,
            1,
            rightTipX,
            rightPowerY,
            haloRadius
          );
          halo.addColorStop(0, 'rgba(253, 244, 241, 0.9)');
          halo.addColorStop(0.45, `rgba(208, 91, 55, ${(0.35 + breath * 0.22).toFixed(2)})`);
          halo.addColorStop(1, 'rgba(208, 91, 55, 0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(rightTipX, rightPowerY, haloRadius, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(rightTipX, rightPowerY, 4.3, 0, Math.PI * 2);
          ctx.fillStyle = '#FDF4F1';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = '#D05B37';
          ctx.stroke();
        }

        // 8. Dynamic Right-Edge Value Badges (prevent overlap between Power & Water labels)
        const tagX = rightTipX + 6;
        const tagW = padRight - 8;
        let pTagY = Math.max(padTop + 8, Math.min(baselineY - 8, rightPowerY));
        let wTagY = Math.max(padTop + 8, Math.min(baselineY - 8, rightWaterY));

        if (showPower && showWater && Math.abs(pTagY - wTagY) < 20) {
          if (pTagY <= wTagY) {
            pTagY = Math.max(padTop + 9, pTagY - 10);
            wTagY = Math.min(baselineY - 9, pTagY + 20);
          } else {
            wTagY = Math.max(padTop + 9, wTagY - 10);
            pTagY = Math.min(baselineY - 9, wTagY + 20);
          }
        }

        const drawAxisTag = (y: number, text: string, bg: string, fg: string) => {
          ctx.save();
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.roundRect(tagX, y - 9, tagW, 18, 5);
          ctx.fill();
          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, tagX + tagW / 2, y + 0.5);
          ctx.restore();
        };

        if (showPower) {
          drawAxisTag(pTagY, `${interpP.toFixed(2)}kW`, '#D05B37', '#FFFFFF');
        }
        if (showWater) {
          drawAxisTag(
            wTagY,
            `${interpW.toFixed(1)}L`,
            isDark ? 'rgba(14, 165, 233, 0.24)' : 'rgba(14, 165, 233, 0.16)',
            isDark ? '#7DD3FC' : '#0369A1'
          );
        }

        // 9. Interactive Hover Crosshair on Hourly Canvas
        if (hoverXRef.current !== null && samples.length > 1) {
          const hx = Math.max(padLeft, Math.min(rightTipX, hoverXRef.current));
          const idx = Math.max(
            0,
            Math.min(samples.length - 1, Math.round((hx - padLeft) / stepX))
          );
          const hovered = samples[idx];

          if (hovered) {
            const snapX = idx === samples.length - 1 ? rightTipX : padLeft + idx * stepX + remainingSlidePx;
            ctx.strokeStyle = isDark ? 'rgba(200, 199, 218, 0.45)' : 'rgba(73, 71, 104, 0.45)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(snapX, padTop);
            ctx.lineTo(snapX, baselineY);
            ctx.stroke();

            if (showPower) {
              ctx.beginPath();
              ctx.arc(snapX, toPowerY(hovered.powerKw), 4.2, 0, Math.PI * 2);
              ctx.fillStyle = '#D05B37';
              ctx.fill();
              ctx.lineWidth = 1.6;
              ctx.strokeStyle = '#FFFFFF';
              ctx.stroke();
            }
            if (showWater) {
              ctx.beginPath();
              ctx.arc(snapX, toWaterY(hovered.waterLph), 3.8, 0, Math.PI * 2);
              ctx.fillStyle = '#0EA5E9';
              ctx.fill();
              ctx.lineWidth = 1.6;
              ctx.strokeStyle = '#FFFFFF';
              ctx.stroke();
            }
            if (hovered.hour !== lastHoveredHour) {
              lastHoveredHour = hovered.hour;
              setHourlyHoverSample(hovered);
            }
          }
        } else if (lastHoveredHour !== null) {
          lastHoveredHour = null;
          setHourlyHoverSample(null);
        }
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(render);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(rafId);
      } else if (!prefersReduced) {
        prevFramePerf = performance.now();
        rafId = requestAnimationFrame(render);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [viewMode, seriesKey]);

  // Fixed 24-Hour Day Profile SVG computations (00:00 -> 23:00)
  const padLeft = 28;
  const padRight = 22;
  const padTop = 18;
  const padBottom = 20;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;
  const baselineY = chartHeight - padBottom;

  const peakPower = effectiveHistory.reduce((m, p) => Math.max(m, p.powerKw), currentPowerKw);
  const maxPower = Math.max(8, sanctionedLoadKw * 2.25, peakPower * 1.15);
  const peakWater = effectiveHistory.reduce((m, p) => Math.max(m, p.waterLph), currentWaterLph);
  const maxWater = Math.max(65, peakWater * 1.18);

  const count = Math.max(effectiveHistory.length, 24);
  const toX = (idx: number) => padLeft + (idx / Math.max(1, count - 1)) * plotW;
  const toPowerY = (kw: number) => baselineY - (Math.max(0, kw) / maxPower) * plotH;
  const toWaterY = (lph: number) => baselineY - (Math.max(0, lph) / maxWater) * plotH;

  const powerCoords: Coord[] = effectiveHistory.map((pt, idx) => ({
    x: toX(idx),
    y: toPowerY(pt.powerKw),
  }));

  const waterCoords: Coord[] = effectiveHistory.map((pt, idx) => ({
    x: toX(idx),
    y: toWaterY(pt.waterLph),
  }));

  const powerPathD = buildSmoothPath(powerCoords, baselineY, padTop);
  const powerAreaD = buildAreaPath(powerPathD, powerCoords, baselineY);
  const waterPathD = buildSmoothPath(waterCoords, baselineY, padTop);
  const waterAreaD = buildAreaPath(waterPathD, waterCoords, baselineY);

  const sanctionedY = Math.max(padTop, Math.min(baselineY, toPowerY(sanctionedLoadKw)));
  const activeClampedX = toX(Math.min(count - 1, normalizedHour + minuteFrac * 0.85));
  const activePowerY = toPowerY(currentPowerKw);
  const activeWaterY = toWaterY(currentWaterLph);

  const showPower = metricMode === 'both' || metricMode === 'power';
  const showWater = metricMode === 'both' || metricMode === 'water';

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg || effectiveHistory.length === 0) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * chartWidth;
    const clamped = Math.max(padLeft, Math.min(chartWidth - padRight, relX));
    const idx = Math.round(((clamped - padLeft) / plotW) * (effectiveHistory.length - 1));
    setHoverIndex(Math.max(0, Math.min(effectiveHistory.length - 1, idx)));
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    hoverXRef.current = e.clientX - rect.left;
  };

  const handleCanvasPointerLeave = () => {
    hoverXRef.current = null;
    setHourlyHoverSample(null);
  };

  const inspectedIdx = hoverIndex !== null ? hoverIndex : normalizedHour;
  const inspectedPt = effectiveHistory[inspectedIdx];
  const isInspectingHover = hoverIndex !== null;

  const activeDelta =
    viewMode === 'hourly'
      ? hourlyHoverSample
        ? hourlyHoverSample.deltaKw
        : latestRolling
        ? latestRolling.deltaKw
        : powerDeltaKw
      : powerDeltaKw;

  return (
    <div className="w-full select-none">
      {/* Compact Hourly Readout Strip + Rolling Hourly vs Fixed Day Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600 dark:text-slate-300">
          {viewMode === 'hourly' && latestRolling ? (
            <>
              <span className="font-semibold text-slate-900 dark:text-white">
                {hourlyHoverSample ? hourlyHoverSample.timeLabel : `${latestRolling.timeLabel} Hour`}
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              {showPower && (
                <span className="text-fire-600 dark:text-fire-400 font-semibold">
                  {(hourlyHoverSample ? hourlyHoverSample.powerKw : latestRolling.powerKw).toFixed(2)} kW
                </span>
              )}
              {showPower && showWater && <span className="text-slate-300 dark:text-slate-700">·</span>}
              {showWater && (
                <span className="text-sky-600 dark:text-sky-400 font-semibold">
                  {(hourlyHoverSample ? hourlyHoverSample.waterLph : latestRolling.waterLph).toFixed(1)} L/h
                </span>
              )}
            </>
          ) : (
            inspectedPt && (
              <>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {isInspectingHover ? inspectedPt.timeLabel : `${normalizedHour.toString().padStart(2, '0')}:00 Hour`}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                {showPower && (
                  <span className="text-fire-600 dark:text-fire-400 font-semibold">
                    {inspectedPt.powerKw.toFixed(2)} kW
                  </span>
                )}
                {showPower && showWater && <span className="text-slate-300 dark:text-slate-700">·</span>}
                {showWater && (
                  <span className="text-sky-600 dark:text-sky-400 font-semibold">
                    {inspectedPt.waterLph.toFixed(1)} L/h
                  </span>
                )}
              </>
            )
          )}

          {Math.abs(activeDelta) >= 0.01 && (
            <motion.span
              key={`delta-${activeDelta.toFixed(2)}-${normalizedHour}-${viewMode}`}
              initial={{ opacity: 0, y: activeDelta > 0 ? 4 : -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
              className={`font-semibold ${
                activeDelta > 0
                  ? 'text-fire-600 dark:text-fire-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {activeDelta > 0 ? '▲' : '▼'} {Math.abs(activeDelta).toFixed(2)} kW/h
            </motion.span>
          )}
        </div>

        {/* Mode Toggle: Hourly Moving (1h) vs 24h Day Profile */}
        <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-[10px] font-sans">
          {([
            { id: 'hourly', label: 'Hourly Moving (1h)' },
            { id: '24h', label: '24h Profile' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === tab.id
                  ? 'bg-white dark:bg-slate-900 text-fire-600 dark:text-fire-400 font-semibold shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {viewMode === 'hourly' ? (
        <div className="relative w-full">
          <canvas
            ref={canvasRef}
            onPointerMove={handleCanvasPointerMove}
            onPointerLeave={handleCanvasPointerLeave}
            className={`w-full ${heightClassName} block cursor-crosshair touch-pan-y`}
            aria-label="Hourly moving electricity and water usage variation chart"
          />
        </div>
      ) : (
        <>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className={`w-full ${heightClassName} overflow-visible touch-pan-y cursor-crosshair`}
            onPointerMove={handleSvgPointerMove}
            onPointerLeave={() => setHoverIndex(null)}
          >
            <defs>
              <linearGradient id={`power-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#d05b37" stopOpacity="0.34" />
                <stop offset="70%" stopColor="#d05b37" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#d05b37" stopOpacity="0" />
              </linearGradient>
              <linearGradient id={`water-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.22" />
                <stop offset="80%" stopColor="#0ea5e9" stopOpacity="0.04" />
                <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
              </linearGradient>
              <filter id={`glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Horizontal Reference Gridlines */}
            {[0, 0.33, 0.66, 1].map((frac, i) => {
              const y = padTop + frac * plotH;
              return (
                <line
                  key={i}
                  x1={padLeft}
                  y1={y}
                  x2={chartWidth - padRight}
                  y2={y}
                  className="stroke-slate-200/80 dark:stroke-slate-800"
                  strokeWidth="1"
                />
              );
            })}

            {/* Animated Hourly Usage Variation Micro-Bars along baseline */}
            {showPower &&
              effectiveHistory.map((pt, idx) => {
                const x = toX(idx);
                const barH = Math.max(2, (pt.powerKw / maxPower) * 20);
                const isCurrent = idx === normalizedHour;
                const isOver = pt.powerKw > sanctionedLoadKw;
                return (
                  <motion.rect
                    key={`bar-${idx}`}
                    x={x - 2}
                    width={4}
                    rx={1.5}
                    initial={false}
                    animate={{
                      y: baselineY - barH,
                      height: barH,
                      opacity: isCurrent ? 0.85 : 0.28,
                    }}
                    transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
                    fill={isOver ? '#f59e0b' : '#d05b37'}
                  />
                );
              })}

            {/* Animated Sanctioned Load Limit Line */}
            {showPower && (
              <g>
                <motion.line
                  x1={padLeft}
                  x2={chartWidth - padRight}
                  initial={false}
                  animate={{ y1: sanctionedY, y2: sanctionedY }}
                  transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                  stroke="#10b981"
                  strokeWidth="1.25"
                  strokeDasharray="5 4"
                  strokeOpacity="0.85"
                />
                <motion.text
                  x={chartWidth - padRight - 2}
                  initial={false}
                  animate={{ y: Math.max(padTop + 9, sanctionedY - 5) }}
                  transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                  textAnchor="end"
                  className="fill-emerald-600 dark:fill-emerald-400 font-mono text-[9px] font-semibold"
                >
                  Limit {sanctionedLoadKw.toFixed(1)} kW
                </motion.text>
              </g>
            )}

            {/* Water Area + Smooth Morphing Curve */}
            {showWater && waterPathD && (
              <g key={`water-group-${seriesKey}-${metricMode}`}>
                <motion.path
                  fill={`url(#water-fill-${uid})`}
                  initial={{ opacity: 0 }}
                  animate={{ d: waterAreaD, opacity: 1 }}
                  transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
                />
                <motion.path
                  fill="none"
                  stroke="#0ea5e9"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0.35, d: waterPathD }}
                  animate={{ pathLength: 1, opacity: 0.92, d: waterPathD }}
                  transition={{
                    pathLength: { duration: 0.8, ease: EASE_OUT_EXPO },
                    d: { duration: 0.65, ease: EASE_OUT_EXPO },
                    opacity: { duration: 0.35 },
                  }}
                />
              </g>
            )}

            {/* Power Area + Smooth Morphing Curve + Traveling Current Pulse */}
            {showPower && powerPathD && (
              <g key={`power-group-${seriesKey}-${metricMode}`}>
                <motion.path
                  fill={`url(#power-fill-${uid})`}
                  initial={{ opacity: 0 }}
                  animate={{ d: powerAreaD, opacity: 1 }}
                  transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
                />
                <motion.path
                  fill="none"
                  stroke="#d05b37"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter={`url(#glow-${uid})`}
                  initial={{ pathLength: 0, opacity: 0.4, d: powerPathD }}
                  animate={{ pathLength: 1, opacity: 1, d: powerPathD }}
                  transition={{
                    pathLength: { duration: 0.85, delay: 0.05, ease: EASE_OUT_EXPO },
                    d: { duration: 0.65, ease: EASE_OUT_EXPO },
                    opacity: { duration: 0.35 },
                  }}
                />
                <circle r="3" fill="#fdf4f1" stroke="#d05b37" strokeWidth="1.6">
                  <animateMotion
                    dur={isLiveStreaming ? '3.4s' : '5.0s'}
                    repeatCount="indefinite"
                    path={powerPathD}
                  />
                </circle>
              </g>
            )}

            {/* Animated Current-Hour Vertical Cursor & Beacon */}
            <g pointerEvents="none">
              <motion.line
                initial={false}
                animate={{ x1: activeClampedX, x2: activeClampedX }}
                transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
                y1={padTop}
                y2={baselineY}
                stroke="#d05b37"
                strokeWidth="1.2"
                strokeDasharray="3 3"
                strokeOpacity="0.65"
              />

              {showWater && (
                <motion.circle
                  initial={false}
                  animate={{ cx: activeClampedX, cy: activeWaterY }}
                  transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
                  r="3.5"
                  fill="#e0f2fe"
                  stroke="#0ea5e9"
                  strokeWidth="1.8"
                />
              )}

              {showPower && (
                <>
                  <motion.circle
                    initial={false}
                    animate={{
                      cx: activeClampedX,
                      cy: activePowerY,
                      r: isLiveStreaming ? [4.5, 13, 4.5] : [4.5, 9.5, 4.5],
                      opacity: isLiveStreaming ? [0.65, 0, 0.65] : [0.4, 0, 0.4],
                    }}
                    transition={{
                      cx: { duration: 0.55, ease: EASE_OUT_EXPO },
                      cy: { duration: 0.55, ease: EASE_OUT_EXPO },
                      r: { duration: isLiveStreaming ? 1.2 : 2.0, repeat: Infinity, ease: 'easeOut' },
                      opacity: { duration: isLiveStreaming ? 1.2 : 2.0, repeat: Infinity, ease: 'easeOut' },
                    }}
                    fill="#d05b37"
                  />
                  <motion.circle
                    initial={false}
                    animate={{ cx: activeClampedX, cy: activePowerY }}
                    transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
                    r="4.2"
                    fill="#fdf4f1"
                    stroke="#d05b37"
                    strokeWidth="2.2"
                  />
                </>
              )}
            </g>

            {/* Interactive Hover Scrubber Guide */}
            {hoverIndex !== null && powerCoords[hoverIndex] && waterCoords[hoverIndex] && (
              <g pointerEvents="none">
                <line
                  x1={powerCoords[hoverIndex].x}
                  y1={padTop}
                  x2={powerCoords[hoverIndex].x}
                  y2={baselineY}
                  className="stroke-slate-400/70 dark:stroke-slate-500/70"
                  strokeWidth="1"
                />
                {showWater && (
                  <circle
                    cx={waterCoords[hoverIndex].x}
                    cy={waterCoords[hoverIndex].y}
                    r="4"
                    fill="#0ea5e9"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                )}
                {showPower && (
                  <circle
                    cx={powerCoords[hoverIndex].x}
                    cy={powerCoords[hoverIndex].y}
                    r="4.5"
                    fill="#d05b37"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            )}
          </svg>

          {showTimeLabels && (
            <div className="flex justify-between text-[10px] sm:text-[11px] text-slate-400 dark:text-slate-500 font-mono px-3 sm:px-5 mt-1 tabular-nums">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
          )}
        </>
      )}
    </div>
  );
};

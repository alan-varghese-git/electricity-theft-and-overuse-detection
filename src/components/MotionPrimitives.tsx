import React, { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useSpring, HTMLMotionProps } from 'motion/react';

/** Shared smooth deceleration curve matching professional UI choreography */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * Top-edge energized power-bus scroll indicator anchored to the viewport.
 * Animates scaleX on the compositor thread using a smooth spring and guards
 * against zero-height / pre-layout refresh states where useScroll() defaults to 1.
 */
export const ScrollProgressBar: React.FC = () => {
  const rawProgress = useMotionValue(0);
  const scaleX = useSpring(rawProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  });

  useEffect(() => {
    const computeProgress = () => {
      const docEl = document.documentElement;
      const maxScroll = Math.max(0, docEl.scrollHeight - window.innerHeight);
      if (maxScroll <= 1 || window.scrollY <= 0) {
        return 0;
      }
      return Math.min(1, Math.max(0, window.scrollY / maxScroll));
    };

    const initial = computeProgress();
    rawProgress.jump(initial);
    scaleX.jump(initial);

    const handleScroll = () => {
      rawProgress.set(computeProgress());
    };

    const handleResize = () => {
      const next = computeProgress();
      if (window.scrollY <= 0) {
        rawProgress.jump(0);
        scaleX.jump(0);
      } else {
        rawProgress.set(next);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleResize)
        : null;

    if (resizeObserver) {
      resizeObserver.observe(document.documentElement);
      if (document.body) {
        resizeObserver.observe(document.body);
      }
    }

    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
    };
  }, [rawProgress, scaleX]);

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed top-safe left-0 right-0 h-[2.5px] origin-left z-50 pointer-events-none bg-gradient-to-r from-fire-700 via-fire-500 to-fire-200 shadow-[0_0_10px_rgba(208,91,55,0.8)]"
    />
  );
};

interface ScrollRevealProps extends HTMLMotionProps<'div'> {
  children: React.ReactNode;
  delay?: number;
  yOffset?: number;
  duration?: number;
}

/**
 * Smooth intersection-triggered reveal block.
 * Uses amount: 'some' so tall data tables and mobile containers always reveal reliably.
 */
export const ScrollReveal: React.FC<ScrollRevealProps> = ({
  children,
  delay = 0,
  yOffset = 18,
  duration = 0.42,
  className = '',
  ...rest
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: yOffset }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 'some' }}
      transition={{ duration, delay, ease: EASE_OUT_EXPO }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
};

interface AnimatedCounterProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  durationMs?: number;
}

/**
 * Smooth tabular-numeral counter interpolation for live KPI updates & dataset switches.
 */
export const AnimatedCounter: React.FC<AnimatedCounterProps> = ({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  durationMs = 480,
}) => {
  const [displayValue, setDisplayValue] = useState(value);
  const previousRef = useRef(value);

  useEffect(() => {
    const startVal = previousRef.current;
    const endVal = value;
    if (Math.abs(endVal - startVal) < 0.0001) {
      setDisplayValue(endVal);
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      previousRef.current = endVal;
      setDisplayValue(endVal);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startVal + (endVal - startVal) * eased;
      setDisplayValue(current);

      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        previousRef.current = endVal;
        setDisplayValue(endVal);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      previousRef.current = endVal;
    };
  }, [value, durationMs]);

  return (
    <>
      {prefix}
      {displayValue.toFixed(decimals)}
      {suffix}
    </>
  );
};

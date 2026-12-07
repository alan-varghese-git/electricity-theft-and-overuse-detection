import React, { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useSpring, HTMLMotionProps } from 'motion/react';

/** Shared smooth deceleration curve matching professional UI choreography */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * Top-edge energized power-bus scroll indicator anchored to the viewport.
 * Animates scaleX on the compositor thread using a smooth spring.
 */
export const ScrollProgressBar: React.FC = () => {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed top-safe left-0 right-0 h-[2.5px] origin-left z-50 pointer-events-none bg-gradient-to-r from-fire-700 via-fire-500 to-fire-200 shadow-[0_0_10px_rgba(208,91,55,0.8)]"
    />
  );
};

/**
 * Seamless scrolling AC power oscilloscope waveform divider.
 */
export const ElectricWaveformDivider: React.FC<{ className?: string }> = ({
  className = '',
}) => (
  <div
    aria-hidden="true"
    className={`relative w-full h-8 overflow-hidden pointer-events-none select-none ${className}`}
    style={{
      maskImage:
        'linear-gradient(90deg, transparent 0%, black 15%, black 85%, transparent 100%)',
      WebkitMaskImage:
        'linear-gradient(90deg, transparent 0%, black 15%, black 85%, transparent 100%)',
    }}
  >
    <div className="flex w-[200%] h-full animate-wave-scroll">
      {[0, 1].map((copy) => (
        <svg
          key={copy}
          viewBox="0 0 600 32"
          preserveAspectRatio="none"
          className="w-1/2 h-full shrink-0"
          fill="none"
        >
          <path
            d="M0 16 Q 25 4, 50 16 T 100 16 T 150 16 T 200 16 T 250 16 T 300 16 T 350 16 T 400 16 T 450 16 T 500 16 T 550 16 T 600 16"
            stroke="#D05B37"
            strokeWidth="1.4"
            strokeOpacity="0.65"
          />
          <path
            d="M0 16 Q 37.5 26, 75 16 T 150 16 T 225 16 T 300 16 T 375 16 T 450 16 T 525 16 T 600 16"
            stroke="#E37956"
            strokeWidth="1"
            strokeOpacity="0.32"
            strokeDasharray="3 4"
          />
        </svg>
      ))}
    </div>
  </div>
);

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

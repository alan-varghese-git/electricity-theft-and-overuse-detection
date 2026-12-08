import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useInView, useReducedMotion } from 'motion/react';

export interface DiaTextRevealProps {
  text: string | string[];
  colors?: string[];
  textColor?: string;
  duration?: number;
  delay?: number;
  repeat?: boolean;
  repeatDelay?: number;
  startOnView?: boolean;
  once?: boolean;
  fixedWidth?: boolean;
  className?: string;
}

const DEFAULT_COLORS = ['#A97CF8', '#F38CB8', '#FDCC92'];

export const DiaTextReveal: React.FC<DiaTextRevealProps> = ({
  text,
  colors = DEFAULT_COLORS,
  textColor = 'var(--dia-text-color)',
  duration = 1.5,
  delay = 0,
  repeat = false,
  repeatDelay = 0.5,
  startOnView = true,
  once = true,
  fixedWidth = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const isInView = useInView(containerRef, { once });
  const prefersReducedMotion = useReducedMotion();

  const items = useMemo(() => (Array.isArray(text) ? text : [text]), [text]);
  const [activeIndex, setActiveIndex] = useState(0);

  const shouldAnimate = !prefersReducedMotion && (!startOnView || isInView);

  // Rotate through string[] items when multiple strings are provided
  useEffect(() => {
    if (!shouldAnimate || items.length <= 1) return;
    if (!repeat && activeIndex >= items.length - 1) return;

    const cycleMs = Math.max(300, (duration + repeatDelay) * 1000);
    const timer = window.setTimeout(() => {
      setActiveIndex((prev) => (prev + 1) % items.length);
    }, cycleMs);

    return () => window.clearTimeout(timer);
  }, [shouldAnimate, items.length, repeat, activeIndex, duration, repeatDelay]);

  const activeText = items[activeIndex] ?? '';

  // Build sweeping gradient band:
  // [0% .. 34%] settled foreground color -> [38% .. 64%] luminous Dia color band -> [68% .. 100%] transparent
  const gradientBackground = useMemo(() => {
    const palette = colors.length > 0 ? colors : DEFAULT_COLORS;
    const bandStart = 38;
    const bandEnd = 64;
    const step = palette.length > 1 ? (bandEnd - bandStart) / (palette.length - 1) : 0;
    const colorStops = palette
      .map((c, idx) => `${c} ${(bandStart + idx * step).toFixed(1)}%`)
      .join(', ');

    return `linear-gradient(90deg, ${textColor} 0%, ${textColor} 34%, ${colorStops}, transparent 68%, transparent 100%)`;
  }, [colors, textColor]);

  if (prefersReducedMotion) {
    return (
      <span ref={containerRef} className={`inline-block ${className}`}>
        {activeText}
      </span>
    );
  }

  return (
    <span
      ref={containerRef}
      className={`inline-block ${fixedWidth ? 'w-full' : ''}`}
    >
      <motion.span
        key={`${activeIndex}-${activeText}`}
        initial={{ backgroundPosition: '100% 0%' }}
        animate={shouldAnimate ? { backgroundPosition: '0% 0%' } : { backgroundPosition: '100% 0%' }}
        transition={{
          duration,
          delay: activeIndex === 0 ? delay : 0,
          ease: [0.22, 1, 0.36, 1],
          repeat: repeat && items.length === 1 ? Infinity : 0,
          repeatDelay,
        }}
        style={{
          backgroundImage: gradientBackground,
          backgroundSize: '400% 100%',
          backgroundRepeat: 'no-repeat',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
          WebkitTextFillColor: 'transparent',
        }}
        className={`inline-block will-change-[background-position] ${className}`}
      >
        {activeText}
      </motion.span>
    </span>
  );
};

import React from 'react';
import { motion, useReducedMotion, type Transition } from 'motion/react';

export interface BorderBeamProps {
  /** The size of the border beam in pixels. */
  size?: number;
  /** The duration of one full border orbit in seconds. */
  duration?: number;
  /** Initial animation delay in seconds. */
  delay?: number;
  /** Leading gradient color of the border beam. */
  colorFrom?: string;
  /** Trailing gradient color of the border beam. */
  colorTo?: string;
  /** Thickness of the glowing border in pixels. */
  borderWidth?: number;
  /** Optional custom Motion transition override. */
  transition?: Transition;
  /** Additional classes for the moving beam element. */
  className?: string;
  /** Optional inline styles for the moving beam element. */
  style?: React.CSSProperties;
  /** Reverse orbit direction. */
  reverse?: boolean;
  /** Initial offset percentage along the perimeter (0–100). */
  initialOffset?: number;
}

export const BorderBeam: React.FC<BorderBeamProps> = ({
  className = '',
  size = 80,
  delay = 0,
  duration = 8,
  colorFrom = '#A97CF8',
  colorTo = '#FDCC92',
  transition,
  style,
  reverse = false,
  initialOffset = 0,
  borderWidth = 1.5,
}) => {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-[inherit] border-transparent [mask-clip:padding-box,border-box] [mask-composite:intersect] [mask-image:linear-gradient(transparent,transparent),linear-gradient(#000,#000)]"
      style={{
        borderWidth: `${borderWidth}px`,
        borderStyle: 'solid',
        WebkitMaskClip: 'padding-box, border-box',
        WebkitMaskComposite: 'source-in',
        WebkitMaskImage:
          'linear-gradient(transparent, transparent), linear-gradient(#000, #000)',
      }}
    >
      <motion.div
        className={`aspect-square ${className}`}
        style={{
          width: `${size}px`,
          offsetPath: `rect(0 auto auto 0 round ${size}px)`,
          background: `linear-gradient(to left, ${colorFrom}, ${colorTo}, transparent)`,
          ...style,
        }}
        initial={{ offsetDistance: `${initialOffset}%` }}
        animate={{
          offsetDistance: reverse
            ? [`${100 - initialOffset}%`, `${-initialOffset}%`]
            : [`${initialOffset}%`, `${100 + initialOffset}%`],
        }}
        transition={{
          repeat: Infinity,
          ease: 'linear',
          duration,
          delay: -delay,
          ...transition,
        }}
      />
    </div>
  );
};

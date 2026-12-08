import React from 'react';
import { motion } from 'motion/react';
import { DiaTextReveal } from './DiaTextReveal';
import { EASE_OUT_EXPO } from './MotionPrimitives';

const LOGO_SRC = `${import.meta.env.BASE_URL}assets/aistudio/screen_49ac4e64.jpeg`;

interface EnerStryxMarkProps {
  size?: 'sm' | 'md' | 'lg' | 'hero';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<EnerStryxMarkProps['size']>, string> = {
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-9 h-9 rounded-lg',
  lg: 'w-12 h-12 rounded-xl',
  hero: 'w-20 h-20 sm:w-24 sm:h-24 rounded-2xl',
};

/**
 * Displays the official ENER STRYX owl-lightning emblem cropped cleanly from the attached brand artwork.
 */
export const EnerStryxMark: React.FC<EnerStryxMarkProps> = ({
  size = 'md',
  className = '',
}) => {
  return (
    <motion.div
      whileHover={{ scale: 1.05 }}
      transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
      className={`relative shrink-0 overflow-hidden bg-[#0c0c0d] border border-orange-500/25 shadow-[0_4px_16px_-4px_rgba(255,90,31,0.35)] ${SIZE_CLASSES[size]} ${className}`}
    >
      <img
        src={LOGO_SRC}
        alt="ENER STRYX emblem"
        draggable={false}
        className="w-full h-full object-cover object-center -translate-x-[2%] translate-y-[14%] scale-[1.96] select-none pointer-events-none"
      />
    </motion.div>
  );
};

interface EnerStryxWordmarkProps {
  size?: 'sm' | 'md' | 'lg';
  animated?: boolean;
  delay?: number;
  className?: string;
}

const WORDMARK_SIZES: Record<NonNullable<EnerStryxWordmarkProps['size']>, string> = {
  sm: 'text-xs sm:text-sm tracking-[0.12em]',
  md: 'text-sm sm:text-base tracking-[0.13em]',
  lg: 'text-xl sm:text-2xl tracking-[0.15em]',
};

/**
 * Renders the futuristic split-color "ENER STRYX" title matching the official logo design:
 * "ENER" in fiery orange + "STRYX" in crisp white (dark) / obsidian (light) in wide geometric Orbitron.
 */
export const EnerStryxWordmark: React.FC<EnerStryxWordmarkProps> = ({
  size = 'md',
  animated = true,
  delay = 0,
  className = '',
}) => {
  const typography = `font-['Orbitron',sans-serif] font-extrabold uppercase leading-none select-none ${WORDMARK_SIZES[size]} ${className}`;

  if (!animated) {
    return (
      <span className={`inline-flex items-baseline gap-[0.36em] ${typography}`}>
        <span className="bg-gradient-to-r from-[#FF4D00] via-[#FF6A1A] to-[#FF9B30] bg-clip-text text-transparent">
          ENER
        </span>
        <span className="text-slate-900 dark:text-white">STRYX</span>
      </span>
    );
  }

  return (
    <span className={`inline-flex items-baseline gap-[0.36em] ${typography}`}>
      <DiaTextReveal
        text="ENER"
        textColor="var(--dia-ener-color)"
        colors={['#FF4D00', '#FF8A2B', '#FDCC92']}
        duration={1.35}
        delay={delay}
      />
      <DiaTextReveal
        text="STRYX"
        textColor="var(--dia-text-color)"
        colors={['#A97CF8', '#F38CB8', '#FDCC92']}
        duration={1.45}
        delay={delay + 0.14}
      />
    </span>
  );
};

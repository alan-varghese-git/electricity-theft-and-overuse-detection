import React from 'react';
import { motion } from 'motion/react';
import { DiaTextReveal } from './DiaTextReveal';
import { EASE_OUT_EXPO } from './MotionPrimitives';

const LOGO_AVIF_SRC = `${import.meta.env.BASE_URL}assets/ener-stryx-logo.avif`;
const LOGO_WEBP_SRC = `${import.meta.env.BASE_URL}assets/ener-stryx-logo.webp`;

interface EnerStryxMarkProps {
  size?: 'sm' | 'md' | 'lg' | 'hero';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<EnerStryxMarkProps['size']>, string> = {
  sm: 'w-7 h-7 rounded-lg',
  md: 'w-8 h-8 rounded-lg',
  lg: 'w-11 h-11 rounded-xl',
  hero: 'w-14 h-14 sm:w-16 sm:h-16 rounded-xl',
};

/**
 * Displays the official ENER STRYX owl-lightning emblem served as ultra-fast AVIF with WebP fallback.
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
      <picture className="block w-full h-full">
        <source srcSet={LOGO_AVIF_SRC} type="image/avif" />
        <source srcSet={LOGO_WEBP_SRC} type="image/webp" />
        <img
          src={LOGO_WEBP_SRC}
          alt="ENER STRYX emblem"
          width={256}
          height={256}
          loading="eager"
          decoding="async"
          fetchPriority="high"
          draggable={false}
          className="w-full h-full object-cover object-center select-none pointer-events-none"
        />
      </picture>
    </motion.div>
  );
};

interface EnerStryxWordmarkProps {
  size?: 'sm' | 'md' | 'lg';
  animated?: boolean;
  delay?: number;
  onDarkSurface?: boolean;
  className?: string;
}

const WORDMARK_SIZES: Record<NonNullable<EnerStryxWordmarkProps['size']>, string> = {
  sm: 'text-[11px] sm:text-xs tracking-[0.11em]',
  md: 'text-xs sm:text-sm tracking-[0.12em]',
  lg: 'text-lg sm:text-xl tracking-[0.13em]',
};

/**
 * Renders the futuristic split-color "ENER STRYX" title matching the official logo design:
 * "ENER" in fiery orange + "STRYX" in crisp white (dark) / obsidian (light) in wide geometric Orbitron.
 */
export const EnerStryxWordmark: React.FC<EnerStryxWordmarkProps> = ({
  size = 'md',
  animated = true,
  delay = 0,
  onDarkSurface = false,
  className = '',
}) => {
  const typography = `font-['Orbitron',sans-serif] font-extrabold uppercase leading-none select-none ${WORDMARK_SIZES[size]} ${className}`;

  if (!animated) {
    return (
      <span className={`inline-flex items-baseline gap-[0.36em] ${typography}`}>
        <span
          className={
            onDarkSurface
              ? 'text-[#FFE2C6]'
              : 'bg-gradient-to-r from-[#FF4D00] via-[#FF6A1A] to-[#FF9B30] bg-clip-text text-transparent'
          }
        >
          ENER
        </span>
        <span className={onDarkSurface ? 'text-white' : 'text-slate-900 dark:text-white'}>
          STRYX
        </span>
      </span>
    );
  }

  return (
    <span className={`inline-flex items-baseline gap-[0.36em] ${typography}`}>
      <DiaTextReveal
        text="ENER"
        textColor={onDarkSurface ? '#FFE2C6' : 'var(--dia-ener-color)'}
        colors={['#FF4D00', '#FF8A2B', '#FDCC92']}
        duration={1.35}
        delay={delay}
      />
      <DiaTextReveal
        text="STRYX"
        textColor={onDarkSurface ? '#FFFFFF' : 'var(--dia-text-color)'}
        colors={['#A97CF8', '#F38CB8', '#FDCC92']}
        duration={1.45}
        delay={delay + 0.14}
      />
    </span>
  );
};

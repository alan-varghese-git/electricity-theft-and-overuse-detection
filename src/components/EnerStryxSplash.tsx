import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AnimatedGridBackdrop } from './AnimatedGridBackdrop';
import { DiaTextReveal } from './DiaTextReveal';
import { EnerStryxMark } from './EnerStryxLogo';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface EnerStryxSplashProps {
  /** Hold duration in milliseconds before zooming into the login portal (default 2500ms). */
  durationMs?: number;
  onComplete: () => void;
}

/**
 * Fullscreen ENER STRYX launch intro with a compact, minimal emblem + DiaTextReveal title
 * and a smooth zoom-in transition into the Login Portal.
 */
export const EnerStryxSplash: React.FC<EnerStryxSplashProps> = ({
  durationMs = 2500,
  onComplete,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const waitMs = prefersReducedMotion ? 400 : durationMs;
    const timer = window.setTimeout(() => {
      onCompleteRef.current();
    }, waitMs);

    return () => window.clearTimeout(timer);
  }, [durationMs, prefersReducedMotion]);

  return (
    <motion.div
      role="presentation"
      aria-label="ENER STRYX"
      initial={{ opacity: 1, scale: 1 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={
        prefersReducedMotion
          ? { opacity: 0, transition: { duration: 0.25 } }
          : {
              opacity: 0,
              scale: 1.38,
              filter: 'blur(8px)',
              transition: {
                duration: 0.65,
                ease: EASE_OUT_EXPO,
              },
            }
      }
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-mystic-atmosphere select-none"
    >
      <AnimatedGridBackdrop variant="hero" />

      {/* Subtle Ambient Radial Energy Aura */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 0.75 }}
        animate={{
          opacity: [0, 0.75, 0.55],
          scale: [0.75, 1.06, 1],
        }}
        transition={{
          duration: 2.1,
          ease: EASE_OUT_EXPO,
        }}
        className="pointer-events-none absolute w-56 h-56 sm:w-72 sm:h-72 rounded-full blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(255,90,31,0.2) 0%, rgba(208,91,55,0.1) 40%, rgba(169,124,248,0.07) 66%, transparent 78%)',
        }}
      />

      {/* Compact Concentric Electric Pulse Ring */}
      {!prefersReducedMotion && (
        <motion.div
          aria-hidden="true"
          initial={{ opacity: 0.5, scale: 0.5 }}
          animate={{ opacity: 0, scale: 2.2 }}
          transition={{
            duration: 1.8,
            delay: 0.15,
            ease: EASE_OUT_EXPO,
          }}
          className="pointer-events-none absolute w-16 h-16 sm:w-20 sm:h-20 rounded-full border border-orange-500/40 dark:border-orange-400/35"
        />
      )}

      {/* Centered Minimal Brand Lockup */}
      <div className="relative z-10 flex flex-col items-center justify-center px-6 text-center">
        {/* Small Owl-Lightning Emblem */}
        <motion.div
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.76, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
          className="mb-3"
        >
          <EnerStryxMark
            size="md"
            className="!w-10 !h-10 sm:!w-11 sm:!h-11 !rounded-xl shadow-[0_6px_22px_-4px_rgba(255,90,31,0.45)] ring-1 ring-orange-500/30"
          />
        </motion.div>

        {/* Compact ENER STRYX Title with DiaTextReveal Animation */}
        <motion.h1
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.75, delay: 0.08, ease: EASE_OUT_EXPO }}
          className="inline-flex items-baseline justify-center gap-x-[0.36em] font-['Orbitron',sans-serif] font-extrabold uppercase leading-none text-sm sm:text-base md:text-lg tracking-[0.16em]"
        >
          <DiaTextReveal
            text="ENER"
            textColor="var(--dia-ener-color)"
            colors={['#FF4D00', '#FF8A2B', '#FDCC92']}
            duration={1.45}
            delay={0.12}
            startOnView={false}
          />
          <DiaTextReveal
            text="STRYX"
            textColor="var(--dia-text-color)"
            colors={['#A97CF8', '#F38CB8', '#FDCC92']}
            duration={1.55}
            delay={0.26}
            startOnView={false}
          />
        </motion.h1>

        {/* Minimal Electric Horizon Sweep */}
        <div className="mt-3.5 w-24 sm:w-28 h-[1.5px] rounded-full overflow-hidden bg-slate-900/10 dark:bg-white/10">
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{
              duration: prefersReducedMotion ? 0.3 : (durationMs - 160) / 1000,
              ease: [0.25, 0.9, 0.35, 1],
            }}
            className="h-full w-full origin-left rounded-full bg-gradient-to-r from-[#FF4D00] via-[#FF8A2B] to-[#A97CF8] shadow-[0_0_10px_rgba(255,90,31,0.7)]"
          />
        </div>
      </div>
    </motion.div>
  );
};

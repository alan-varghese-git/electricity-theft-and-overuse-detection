import React from 'react';
import { motion, useScroll, useTransform } from 'motion/react';

interface AnimatedGridBackdropProps {
  /** 'hero' has richer ember depth for LoginPortal; 'console' is subtler for data-dense dashboards */
  variant?: 'hero' | 'console';
}

export const AnimatedGridBackdrop: React.FC<AnimatedGridBackdropProps> = ({
  variant = 'console',
}) => {
  const { scrollY } = useScroll();
  const orbParallaxY = useTransform(scrollY, [0, 1200], [0, -75]);
  const meshParallaxY = useTransform(scrollY, [0, 1200], [0, -32]);

  const isHero = variant === 'hero';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Subtle drifting precision coordinate grid (GPU transform only) */}
      <motion.div
        style={{ y: meshParallaxY }}
        className="absolute -inset-16 opacity-60 dark:opacity-100"
      >
        <div
          className="absolute inset-0 animate-grid-pan"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(147, 145, 176, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(147, 145, 176, 0.08) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
            maskImage:
              'radial-gradient(ellipse 80% 70% at 50% 35%, rgba(0,0,0,0.85) 15%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 80% 70% at 50% 35%, rgba(0,0,0,0.85) 15%, transparent 100%)',
          }}
        />
      </motion.div>

      {/* Ambient drifting Chilean Fire & Mystic Indigo glow layers */}
      <motion.div style={{ y: orbParallaxY }} className="absolute inset-0">
        <div
          className={`absolute -top-36 left-1/2 -translate-x-1/2 rounded-full blur-3xl animate-orb-a ${
            isHero
              ? 'w-[680px] h-[380px] bg-fire-500/[0.11] dark:bg-fire-500/[0.15]'
              : 'w-[620px] h-[300px] bg-fire-500/[0.06] dark:bg-fire-500/[0.09]'
          }`}
        />
        <div
          className={`absolute top-[38%] -left-28 rounded-full blur-3xl animate-orb-b ${
            isHero
              ? 'w-[420px] h-[420px] bg-fire-600/[0.06] dark:bg-fire-500/[0.08]'
              : 'w-[360px] h-[360px] bg-fire-600/[0.04] dark:bg-fire-500/[0.05]'
          }`}
        />
        <div
          className={`absolute -bottom-32 -right-24 rounded-full blur-3xl animate-orb-a ${
            isHero
              ? 'w-[520px] h-[420px] bg-slate-400/[0.10] dark:bg-fire-400/[0.07]'
              : 'w-[440px] h-[360px] bg-slate-400/[0.07] dark:bg-fire-400/[0.045]'
          }`}
        />
      </motion.div>

      {/* Animated Smart-Grid Telemetry Conduits (Horizontal & Vertical Power Traces) */}
      <div className="absolute inset-0 overflow-hidden opacity-75 dark:opacity-100">
        {/* Horizontal beam 1 */}
        <div
          className="absolute top-[18%] left-0 h-[1px] w-44 sm:w-64 animate-beam-h"
          style={
            {
              '--beam-duration': '12s',
              '--beam-delay': '0.5s',
              background:
                'linear-gradient(90deg, transparent, rgba(208, 91, 55, 0.55), rgba(227, 121, 86, 0.85), transparent)',
            } as React.CSSProperties
          }
        />

        {/* Horizontal beam 2 */}
        <div
          className="absolute top-[54%] left-0 h-[1px] w-36 sm:w-52 animate-beam-h"
          style={
            {
              '--beam-duration': '16s',
              '--beam-delay': '4.5s',
              background:
                'linear-gradient(90deg, transparent, rgba(147, 145, 176, 0.35), rgba(208, 91, 55, 0.55), transparent)',
            } as React.CSSProperties
          }
        />

        {/* Horizontal beam 3 (Hero extra depth) */}
        {isHero && (
          <div
            className="absolute top-[80%] left-0 h-[1px] w-48 sm:w-72 animate-beam-h"
            style={
              {
                '--beam-duration': '14s',
                '--beam-delay': '8s',
                background:
                  'linear-gradient(90deg, transparent, rgba(208, 91, 55, 0.45), rgba(227, 121, 86, 0.7), transparent)',
              } as React.CSSProperties
            }
          />
        )}

        {/* Vertical beam 1 */}
        <div
          className="absolute top-0 left-[22%] w-[1px] h-40 animate-beam-v"
          style={
            {
              '--beam-duration': '15s',
              '--beam-delay': '2s',
              background:
                'linear-gradient(180deg, transparent, rgba(208, 91, 55, 0.5), transparent)',
            } as React.CSSProperties
          }
        />

        {/* Vertical beam 2 */}
        <div
          className="absolute top-0 right-[20%] w-[1px] h-44 animate-beam-v"
          style={
            {
              '--beam-duration': '18s',
              '--beam-delay': '6.5s',
              background:
                'linear-gradient(180deg, transparent, rgba(227, 121, 86, 0.45), transparent)',
            } as React.CSSProperties
          }
        />
      </div>

      {/* Subtle architectural concentric signal arcs on Hero variant */}
      {isHero && (
        <svg
          className="absolute top-0 left-1/2 -translate-x-1/2 w-[1100px] max-w-[160vw] h-[520px] opacity-[0.14] dark:opacity-[0.18]"
          viewBox="0 0 1100 520"
          fill="none"
        >
          <motion.circle
            cx="550"
            cy="20"
            r="260"
            stroke="#D05B37"
            strokeWidth="0.8"
            strokeDasharray="6 10"
            initial={{ rotate: 0 }}
            animate={{ rotate: 360 }}
            transition={{ duration: 90, repeat: Infinity, ease: 'linear' }}
            style={{ transformOrigin: '550px 20px' }}
          />
          <motion.circle
            cx="550"
            cy="20"
            r="410"
            stroke="#9391B0"
            strokeWidth="0.7"
            strokeDasharray="4 14"
            initial={{ rotate: 0 }}
            animate={{ rotate: -360 }}
            transition={{ duration: 130, repeat: Infinity, ease: 'linear' }}
            style={{ transformOrigin: '550px 20px' }}
          />
        </svg>
      )}
    </div>
  );
};

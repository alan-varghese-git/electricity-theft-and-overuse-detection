import React from 'react';
import { motion } from 'motion/react';
import { Meter, Transformer } from '../types';
import { ScrollReveal, AnimatedCounter } from './MotionPrimitives';
import { BorderBeam } from './BorderBeam';

interface StatsOverviewProps {
  meters: Meter[];
  transformers: Transformer[];
  onFilterByStatus?: (status: 'all' | 'theft' | 'overuse' | 'normal') => void;
  activeFilter?: string;
}

export const StatsOverview: React.FC<StatsOverviewProps> = ({
  meters,
  onFilterByStatus,
  activeFilter = 'all',
}) => {
  const totalMeters = meters.length;
  const theftMeters = meters.filter((m) => m.classification === 'theft');
  const overuseMeters = meters.filter((m) => m.classification === 'overuse');
  const normalMeters = meters.filter((m) => m.classification === 'normal');
  const vacantMeters = meters.filter((m) => m.occupancyStatus === 'vacant' && m.classification === 'normal');

  const totalDemandKw = meters.reduce((acc, m) => acc + (m.currentPowerKw || 0), 0);
  const totalSanctionedKw = meters.reduce((acc, m) => acc + (m.sanctionedLoadKw || 0), 0);
  const totalWaterFlowLph = meters.reduce((acc, m) => acc + (m.currentWaterLph || 0), 0);

  return (
    <ScrollReveal yOffset={12} className="mb-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
        {/* 1. Total Monitored Meters */}
        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.99 }}
          onClick={() => onFilterByStatus?.('all')}
          className={`relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border text-left transition-colors cursor-pointer min-h-[86px] shadow-xs ${
            activeFilter === 'all'
              ? 'border-fire-500/60 ring-1 ring-fire-500/30 bg-fire-500/[0.04] dark:bg-fire-500/10'
              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
          }`}
        >
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">Total Smart Meters</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
            <AnimatedCounter value={totalMeters} />
          </div>
          <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
            {normalMeters.length} normal · {vacantMeters.length} vacant
          </div>
          <BorderBeam duration={9} size={75} delay={0} colorFrom="#A97CF8" colorTo="#FDCC92" />
        </motion.button>

        {/* 2. Theft Bypass Alerts */}
        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.99 }}
          onClick={() => onFilterByStatus?.('theft')}
          className={`relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border text-left transition-colors cursor-pointer min-h-[86px] shadow-xs ${
            activeFilter === 'theft'
              ? 'border-rose-500/70 ring-1 ring-rose-500/30 bg-rose-50/50 dark:bg-rose-950/40'
              : 'border-slate-200 dark:border-slate-800 hover:bg-rose-50/40 dark:hover:bg-rose-950/30'
          }`}
        >
          <div className="text-[11px] sm:text-xs font-medium text-rose-700 dark:text-rose-400 truncate">Meter Bypass Theft</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
            <AnimatedCounter value={theftMeters.length} />
          </div>
          <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Active water · Zero power
          </div>
          <BorderBeam duration={8} size={75} delay={1.5} colorFrom="#F43F5E" colorTo="#F38CB8" />
        </motion.button>

        {/* 3. Sanctioned Overuse */}
        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.99 }}
          onClick={() => onFilterByStatus?.('overuse')}
          className={`relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border text-left transition-colors cursor-pointer min-h-[86px] shadow-xs ${
            activeFilter === 'overuse'
              ? 'border-amber-500/70 ring-1 ring-amber-500/30 bg-amber-50/50 dark:bg-amber-950/40'
              : 'border-slate-200 dark:border-slate-800 hover:bg-amber-50/40 dark:hover:bg-amber-950/30'
          }`}
        >
          <div className="text-[11px] sm:text-xs font-medium text-amber-700 dark:text-amber-400 truncate">Sanctioned Overuse</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
            <AnimatedCounter value={overuseMeters.length} />
          </div>
          <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Exceeding kW limit
          </div>
          <BorderBeam duration={8.5} size={75} delay={3} colorFrom="#F59E0B" colorTo="#FDCC92" />
        </motion.button>

        {/* 4. Active Grid Power Load */}
        <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 text-left min-h-[86px] shadow-xs">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">Total Power Draw</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums truncate">
            <AnimatedCounter value={totalDemandKw} decimals={1} />{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">kW</span>
          </div>
          <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
            of {totalSanctionedKw.toFixed(0)} kW limit
          </div>
          <BorderBeam duration={9} size={75} delay={4.5} colorFrom="#D05B37" colorTo="#FDCC92" />
        </div>

        {/* 5. Municipal Water Correlation */}
        <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 text-left col-span-2 sm:col-span-1 min-h-[86px] shadow-xs">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">Total Water Flow</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums truncate">
            <AnimatedCounter value={totalWaterFlowLph} decimals={0} />{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">L/h</span>
          </div>
          <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Occupancy stream
          </div>
          <BorderBeam duration={9.5} size={75} delay={6} colorFrom="#0EA5E9" colorTo="#A97CF8" />
        </div>
      </div>
    </ScrollReveal>
  );
};

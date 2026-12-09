import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Play,
  Pause,
  FastForward,
  AlertTriangle,
  Flame,
  ShieldCheck,
  RotateCcw,
  CheckCircle2,
  ChevronDown,
  Clock,
  Activity
} from 'lucide-react';
import { Meter } from '../types';
import { updateMeterSimulationReading } from '../services/firestoreService';
import { ScrollReveal, AnimatedCounter, EASE_OUT_EXPO } from './MotionPrimitives';

interface SimulationBarProps {
  meters: Meter[];
  selectedMeter: Meter | null;
  onSelectMeter: (meter: Meter | null) => void;
  targetMeterId: string;
  onTargetMeterIdChange: (id: string) => void;
  isSimulating: boolean;
  setIsSimulating: React.Dispatch<React.SetStateAction<boolean>>;
  simSpeed: number;
  setSimSpeed: (speed: number) => void;
  clockOffsetMinutes: number;
  isLiveClock: boolean;
  onAdvanceHour: () => void;
  onSyncLiveClock: () => void;
  targetPowerDeltaKw?: number;
}

function formatClock(date: Date): string {
  const hh = date.getHours().toString().padStart(2, '0');
  const mm = date.getMinutes().toString().padStart(2, '0');
  const ss = date.getSeconds().toString().padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Isolated 1-second ticking clock so parent dashboards never re-render every second */
const LiveClockReadout: React.FC<{ offsetMinutes: number }> = React.memo(({ offsetMinutes }) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const displayDate = new Date(nowMs + offsetMinutes * 60_000);
  return (
    <strong className="text-slate-900 dark:text-white text-xs sm:text-[13px] tracking-tight">
      {formatClock(displayDate)}
    </strong>
  );
});
LiveClockReadout.displayName = 'LiveClockReadout';

export const SimulationBar: React.FC<SimulationBarProps> = ({
  meters,
  selectedMeter,
  onSelectMeter,
  targetMeterId,
  onTargetMeterIdChange,
  isSimulating,
  setIsSimulating,
  simSpeed,
  setSimSpeed,
  clockOffsetMinutes,
  isLiveClock,
  onAdvanceHour,
  onSyncLiveClock,
  targetPowerDeltaKw = 0,
}) => {
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Keep targetMeterId synced with selectedMeter or first available meter
  useEffect(() => {
    if (selectedMeter && selectedMeter.id !== targetMeterId) {
      onTargetMeterIdChange(selectedMeter.id);
    } else if (meters.length > 0 && (!targetMeterId || !meters.some((m) => m.id === targetMeterId))) {
      onTargetMeterIdChange(meters[0].id);
    }
  }, [selectedMeter, meters, targetMeterId, onTargetMeterIdChange]);

  const showFeedback = (msg: string) => {
    setStatusFeedback(msg);
    setTimeout(() => setStatusFeedback(null), 4000);
  };

  const getTargetMeter = (): Meter | null => {
    if (selectedMeter) return selectedMeter;
    return meters.find((m) => m.id === targetMeterId) || meters[0] || null;
  };

  const targetMeter = getTargetMeter();
  const getActiveHour = () => new Date(Date.now() + clockOffsetMinutes * 60_000).getHours();

  const handleInjectScenario = async (scenario: 'theft' | 'overuse' | 'vacation' | 'normal') => {
    const target = getTargetMeter();
    if (!target || isProcessing) return;

    setIsProcessing(true);
    const activeHour = getActiveHour();
    try {
      let updated: Meter;
      if (scenario === 'theft') {
        updated = await updateMeterSimulationReading(target, {
          powerKw: 0.04,
          waterLph: 38.5,
          tamperState: 'meter_bypass',
          hourOfDay: activeHour,
        });
        showFeedback(`${updated.id}: Injected Meter Bypass → Classified as Theft (${Math.round(updated.theftProbability * 100)}%)`);
      } else if (scenario === 'overuse') {
        const highLoad = Number((target.sanctionedLoadKw * 2.4).toFixed(2));
        updated = await updateMeterSimulationReading(target, {
          powerKw: highLoad,
          waterLph: 26.0,
          voltageV: target.voltageV >= 180 ? 221 : 114,
          powerFactor: 0.87,
          tamperState: 'crypto_mining',
          hourOfDay: activeHour,
        });
        showFeedback(`${updated.id}: Injected Overload (${highLoad} kW) → Classified as Overuse (${Math.round(updated.overuseProbability * 100)}%)`);
      } else if (scenario === 'vacation') {
        updated = await updateMeterSimulationReading(target, {
          powerKw: 0.12,
          waterLph: 0.1,
          voltageV: target.voltageV >= 180 ? 232 : 121,
          powerFactor: 0.97,
          tamperState: 'vacation',
          hourOfDay: activeHour,
        });
        showFeedback(`${updated.id}: Set Vacation Mode (0.1 L/h water) → False Alarm Suppressed`);
      } else {
        const normalLoad = Number((target.sanctionedLoadKw * 0.45).toFixed(2));
        updated = await updateMeterSimulationReading(target, {
          powerKw: normalLoad,
          waterLph: 20.0,
          voltageV: target.voltageV >= 180 ? 230 : 120,
          powerFactor: 0.96,
          tamperState: 'none',
          hourOfDay: activeHour,
        });
        showFeedback(`${updated.id}: Restored to Normal Baseline (${normalLoad} kW, 20.0 L/h)`);
      }

      if (selectedMeter && selectedMeter.id === updated.id) {
        onSelectMeter(updated);
      }
    } catch (err) {
      console.error('Scenario injection failed:', err);
      showFeedback('Failed to update meter reading. Check connection.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <ScrollReveal
      delay={0.05}
      yOffset={12}
      className="bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-3.5 mb-5 transition-colors duration-150 shadow-xs overflow-hidden"
    >
      <div className="flex flex-col gap-3 min-w-0">
        {/* Top Row: Target Meter Selection & Scenario Injection Controls */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto min-w-0">
              <div className="flex items-center justify-between w-full sm:w-auto">
                <label htmlFor="target-meter-select" className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  Target Meter:
                </label>
                {targetMeter && (
                  <span
                    className={`text-[10px] font-mono font-bold uppercase sm:hidden ${
                      targetMeter.classification === 'theft'
                        ? 'text-rose-600 dark:text-rose-400'
                        : targetMeter.classification === 'overuse'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {targetMeter.classification}
                  </span>
                )}
              </div>

              <div className="relative w-full sm:w-72 md:w-80 min-w-0">
                <select
                  id="target-meter-select"
                  value={targetMeterId}
                  onChange={(e) => {
                    const newId = e.target.value;
                    onTargetMeterIdChange(newId);
                    if (selectedMeter) {
                      const found = meters.find((m) => m.id === newId);
                      if (found) onSelectMeter(found);
                    }
                  }}
                  className="w-full min-w-0 max-w-full min-h-[42px] sm:min-h-0 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg pl-3 pr-8 py-2 sm:py-1.5 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-fire-500 cursor-pointer appearance-none truncate"
                >
                  {meters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} — {m.consumerName.split('(')[0].trim()} ({m.classification.toUpperCase()})
                    </option>
                  ))}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2.5 text-slate-400 dark:text-slate-500">
                  <ChevronDown className="w-4 h-4" />
                </div>
              </div>
            </div>

            {/* Scenario Buttons: 2x2 grid on mobile, flex on desktop */}
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => handleInjectScenario('theft')}
                disabled={isProcessing || meters.length === 0}
                className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>Inject Theft</span>
              </button>

              <button
                type="button"
                onClick={() => handleInjectScenario('overuse')}
                disabled={isProcessing || meters.length === 0}
                className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Flame className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Inject Overuse</span>
              </button>

              <button
                type="button"
                onClick={() => handleInjectScenario('vacation')}
                disabled={isProcessing || meters.length === 0}
                className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800/70 text-sky-800 dark:text-sky-200 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Set Vacant</span>
              </button>

              <button
                type="button"
                onClick={() => handleInjectScenario('normal')}
                disabled={isProcessing || meters.length === 0}
                className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
                <span>Restore</span>
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Telemetry Strip: Live Clock + Current Reading + Realistic Auto Stream Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          {/* Live Clock & Current Meter Reading */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-mono tabular-nums min-w-0">
            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <Clock className="w-3.5 h-3.5 text-fire-500 shrink-0" />
              <span className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                {isLiveClock ? 'Current Time' : 'Sim Clock'}
              </span>
              <LiveClockReadout offsetMinutes={clockOffsetMinutes} />
              {!isLiveClock && (
                <button
                  type="button"
                  onClick={onSyncLiveClock}
                  className="ml-1 text-[10px] font-sans font-semibold text-fire-600 dark:text-fire-400 hover:underline cursor-pointer"
                  title="Resync to local real-time clock"
                >
                  Sync Now
                </button>
              )}
            </div>

            {targetMeter && (
              <>
                <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">·</span>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600 dark:text-slate-300">
                  <Activity className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                    Reading ({targetMeter.id}):
                  </span>
                  <strong className="text-fire-600 dark:text-fire-400">
                    <AnimatedCounter value={targetMeter.currentPowerKw} decimals={2} /> kW
                  </strong>
                  <span className="text-slate-300 dark:text-slate-700">/</span>
                  <strong className="text-sky-600 dark:text-sky-400">
                    <AnimatedCounter value={targetMeter.currentWaterLph} decimals={1} /> L/h
                  </strong>
                  <span className="text-slate-300 dark:text-slate-700">/</span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {targetMeter.voltageV}V · PF {(targetMeter.powerFactor || 0.95).toFixed(2)}
                  </span>
                  {Math.abs(targetPowerDeltaKw) >= 0.01 && (
                    <motion.span
                      key={`bar-delta-${targetPowerDeltaKw.toFixed(2)}`}
                      initial={{ opacity: 0, y: targetPowerDeltaKw > 0 ? 3 : -3 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
                      className={`text-[11px] font-semibold ${
                        targetPowerDeltaKw > 0
                          ? 'text-fire-600 dark:text-fire-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {targetPowerDeltaKw > 0 ? '▲' : '▼'} {Math.abs(targetPowerDeltaKw).toFixed(2)} kW
                    </motion.span>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Stream Speed + Step + Auto Stream Toggle */}
          <div className="flex items-center justify-between md:justify-end gap-2 shrink-0">
            {/* Speed Segmented Selector */}
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px] font-mono">
              {[
                { value: 1, label: '1x' },
                { value: 2, label: '2x' },
                { value: 4, label: '4x' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setSimSpeed(opt.value)}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    simSpeed === opt.value
                      ? 'bg-white dark:bg-slate-900 text-fire-600 dark:text-fire-400 font-bold shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title={
                    opt.value === 1
                      ? 'Standard hourly streaming (+1h every 3.2s)'
                      : `Accelerated ${opt.label} hourly streaming (+1h per step)`
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onAdvanceHour}
              className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Advance Clock 1 Hour & Recalculate Diurnal Readings"
            >
              <FastForward className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>+1h</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSimulating(!isSimulating)}
              className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSimulating
                  ? 'bg-fire-500 hover:bg-fire-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
              }`}
            >
              {isSimulating ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>Streaming</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Auto Stream</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      <AnimatePresence>
        {statusFeedback && (
          <motion.div
            key="sim-feedback"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 text-xs font-mono text-slate-700 dark:text-slate-300"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{statusFeedback}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </ScrollReveal>
  );
};

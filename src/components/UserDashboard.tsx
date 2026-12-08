import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Flame,
  ShieldCheck,
  CheckCircle2,
  Download,
  LogOut,
  Sun,
  Moon,
  RotateCcw,
  Clock,
  Play,
  Pause
} from 'lucide-react';
import { AuthSession, Incident, Meter, Transformer } from '../types';
import { updateMeterSimulationReading } from '../services/firestoreService';
import { computeRealisticMeterTick } from '../services/gridSimulation';
import { AnimatedGridBackdrop } from './AnimatedGridBackdrop';
import { UsageVariationChart } from './UsageVariationChart';
import { DiaTextReveal } from './DiaTextReveal';
import { BorderBeam } from './BorderBeam';
import { ScrollProgressBar, ScrollReveal, AnimatedCounter, EASE_OUT_EXPO } from './MotionPrimitives';

interface UserDashboardProps {
  session: AuthSession;
  meter: Meter | null;
  allMeters: Meter[];
  transformers: Transformer[];
  incidents: Incident[];
  onSwitchUserMeter: (meter: Meter) => void;
  onSignOut: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export const UserDashboard: React.FC<UserDashboardProps> = ({
  session,
  meter,
  allMeters,
  transformers,
  incidents,
  onSwitchUserMeter,
  onSignOut,
  theme,
  onToggleTheme,
}) => {
  const [chartMetric, setChartMetric] = useState<'both' | 'power' | 'water'>('both');
  const [isUpdatingMode, setIsUpdatingMode] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [nowTime, setNowTime] = useState<Date>(() => new Date());
  const [isLiveStreamOn, setIsLiveStreamOn] = useState(false);
  const [lastPowerDeltaKw, setLastPowerDeltaKw] = useState(0);

  const meterRef = useRef(meter);
  meterRef.current = meter;

  // Real-time local clock ticking every second
  useEffect(() => {
    const timer = setInterval(() => setNowTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Optional consumer live telemetry auto-stream
  useEffect(() => {
    if (!isLiveStreamOn || !meterRef.current) return;

    const runTick = () => {
      const m = meterRef.current;
      if (!m) return;
      const now = new Date();
      const tick = computeRealisticMeterTick(m, now.getHours(), now.getMinutes());
      setLastPowerDeltaKw(Number((tick.powerKw - m.currentPowerKw).toFixed(2)));
      updateMeterSimulationReading(m, {
        powerKw: tick.powerKw,
        waterLph: tick.waterLph,
        voltageV: tick.voltageV,
        powerFactor: tick.powerFactor,
        hourOfDay: now.getHours(),
      }).catch(console.error);
    };

    runTick();
    const timer = setInterval(runTick, 2200);
    return () => clearInterval(timer);
  }, [isLiveStreamOn]);

  const currentHour = nowTime.getHours();
  const currentMinute = nowTime.getMinutes();
  const formattedClock = `${currentHour.toString().padStart(2, '0')}:${currentMinute
    .toString()
    .padStart(2, '0')}:${nowTime.getSeconds().toString().padStart(2, '0')}`;

  if (!meter) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-md w-full text-center space-y-4">
          <div className="text-sm font-bold">Consumer Meter Record Not Found</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            The meter ID ({session.subjectId}) is not in the currently loaded dataset.
          </p>
          <button
            type="button"
            onClick={onSignOut}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-fire-500 hover:bg-fire-600 text-white transition-colors cursor-pointer"
          >
            Return to Login
          </button>
        </div>
      </div>
    );
  }

  const history = meter.history || [];
  const transformer = transformers.find((t) => t.id === meter.transformerId);
  const userIncidents = incidents.filter((inc) => inc.meterId === meter.id);

  // Compute comprehensive usage statistics from 24-hour profile
  const dailyEnergyKwh = history.reduce((sum, pt) => sum + pt.powerKw, 0);
  const avgHourlyKw = history.length > 0 ? dailyEnergyKwh / history.length : meter.currentPowerKw;
  const peakPowerKw = history.reduce((max, pt) => Math.max(max, pt.powerKw), meter.currentPowerKw);
  const peakHourPoint = history.find((pt) => pt.powerKw === peakPowerKw);

  const dailyWaterLiters = history.reduce((sum, pt) => sum + pt.waterLph, 0);
  const avgWaterLph = history.length > 0 ? dailyWaterLiters / history.length : meter.currentWaterLph;

  // Time-of-Use (ToU) Breakdown
  const offPeakHours = history.filter((pt) => pt.hour >= 0 && pt.hour < 6 || pt.hour === 23);
  const peakHours = history.filter((pt) => (pt.hour >= 6 && pt.hour <= 9) || (pt.hour >= 17 && pt.hour <= 22));
  const midPeakHours = history.filter((pt) => pt.hour >= 10 && pt.hour <= 16);

  const offPeakKwh = offPeakHours.reduce((s, p) => s + p.powerKw, 0);
  const midPeakKwh = midPeakHours.reduce((s, p) => s + p.powerKw, 0);
  const onPeakKwh = peakHours.reduce((s, p) => s + p.powerKw, 0);

  // Tariff & Monthly Billing Estimation
  const ratePerKwh = meter.consumerType === 'commercial' ? 0.16 : meter.consumerType === 'industrial' ? 0.13 : 0.14;
  const waterRatePer1000L = 1.85;
  const isTheft = meter.classification === 'theft';
  const isOveruse = meter.classification === 'overuse';
  const isVacant = meter.occupancyStatus === 'vacant';
  const loadPct = Math.round((meter.currentPowerKw / meter.sanctionedLoadKw) * 100);

  const estimatedMonthlyEnergyCost = dailyEnergyKwh * 30 * ratePerKwh;
  const estimatedMonthlyWaterCost = (dailyWaterLiters * 30 / 1000) * waterRatePer1000L;
  const overusePenalty = isOveruse ? (meter.currentPowerKw - meter.sanctionedLoadKw) * 14.5 : 0;
  const estimatedTotalMonthlyBill = estimatedMonthlyEnergyCost + estimatedMonthlyWaterCost + overusePenalty;

  const handleUpdateConsumerMode = async (mode: 'normal' | 'vacation' | 'heavy_appliance') => {
    if (isUpdatingMode) return;
    setIsUpdatingMode(true);
    try {
      if (mode === 'vacation') {
        await updateMeterSimulationReading(meter, {
          powerKw: 0.11,
          waterLph: 0.1,
          tamperState: 'vacation',
          hourOfDay: currentHour,
        });
        setFeedbackMessage('Vacation / Away Mode enabled. Standby power (0.11 kW) and zero water flow synced.');
      } else if (mode === 'heavy_appliance') {
        const highLoad = Number((meter.sanctionedLoadKw * 2.1).toFixed(2));
        await updateMeterSimulationReading(meter, {
          powerKw: highLoad,
          waterLph: 26.0,
          tamperState: 'crypto_mining',
          hourOfDay: currentHour,
        });
        setFeedbackMessage(`Heavy Load simulated (${highLoad} kW). Overuse warning triggered in real time.`);
      } else {
        const nominalLoad = Number((meter.sanctionedLoadKw * 0.48).toFixed(2));
        await updateMeterSimulationReading(meter, {
          powerKw: nominalLoad,
          waterLph: 21.0,
          tamperState: 'none',
          hourOfDay: currentHour,
        });
        setFeedbackMessage(`Normal Household Load restored (${nominalLoad} kW, 21.0 L/h).`);
      }
      setTimeout(() => setFeedbackMessage(null), 4000);
    } finally {
      setIsUpdatingMode(false);
    }
  };

  const handleDownloadStatement = () => {
    const headers = ['Hour', 'Power (kW)', 'Sanctioned Limit (kW)', 'Water Flow (L/h)', 'Hourly Cost ($)', 'Status'];
    const rows = history.map((pt) => [
      pt.timeLabel,
      pt.powerKw.toFixed(2),
      meter.sanctionedLoadKw.toFixed(1),
      pt.waterLph.toFixed(1),
      (pt.powerKw * ratePerKwh).toFixed(3),
      pt.classification,
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `${meter.id}_usage_statement.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Active hour live telemetry anchored inside UsageVariationChart

  return (
    <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-150">
      <ScrollProgressBar />
      <AnimatedGridBackdrop variant="console" />

      {/* Consumer Top Header */}
      <header className="sticky top-0 z-40 pt-safe px-safe bg-white/95 dark:bg-slate-900/92 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Brand + Consumer Badge */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <svg
              width="30"
              height="30"
              viewBox="0 0 36 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="shrink-0"
              aria-hidden="true"
            >
              <rect width="36" height="36" rx="8" fill="#060517" />
              <path
                d="M18 4.5L29.5 10.8V25.2L18 31.5L6.5 25.2V10.8L18 4.5Z"
                stroke="#292849"
                strokeWidth="1.2"
                fill="#171633"
              />
              <path
                d="M9.5 22.5C12 20.2 14.5 24.8 17 22.5C19.5 20.2 22 24.8 26.5 22.5"
                stroke="#E37956"
                strokeWidth="1.8"
                strokeLinecap="round"
                opacity="0.75"
              />
              <path
                d="M19.8 8.5L12.5 18.2H17.6L16.2 26.5L23.5 16.8H18.4L19.8 8.5Z"
                fill="#D05B37"
                className="animate-bolt-surge"
              />
            </svg>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <DiaTextReveal
                  className="text-xs sm:text-sm font-bold tracking-tight truncate"
                  text="VoltWatch"
                  colors={['#A97CF8', '#F38CB8', '#FDCC92']}
                  duration={1.5}
                />
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
                  {meter.id}
                </span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px] sm:max-w-none">
                {meter.consumerName} · {meter.consumerAddress}
              </div>
            </div>
          </div>

          {/* Right Controls: Switch Dataset User, Export Statement, Theme Toggle, Sign Out */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <select
              value={meter.id}
              onChange={(e) => {
                const found = allMeters.find((m) => m.id === e.target.value);
                if (found) onSwitchUserMeter(found);
              }}
              className="hidden md:block bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
              aria-label="Switch Consumer Account"
            >
              {allMeters.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} — {m.consumerName.split('(')[0].trim()}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleDownloadStatement}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Download CSV</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className="min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-fire-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-600" />
              )}
            </button>

            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-fire-500 hover:bg-fire-600 text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Account Profile & Status Banner */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
          className={`p-4 rounded-xl border backdrop-blur-sm flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            isTheft
              ? 'bg-rose-50/70 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-100'
              : isOveruse
              ? 'bg-amber-50/70 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-100'
              : isVacant
              ? 'bg-sky-50/70 dark:bg-sky-950/35 border-sky-200 dark:border-sky-800 text-sky-950 dark:text-sky-100'
              : 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
          }`}
        >
          <div className="flex items-start gap-3">
            {isTheft ? (
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            ) : isOveruse ? (
              <Flame className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            ) : isVacant ? (
              <ShieldCheck className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            )}

            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                <span>
                  {isTheft
                    ? 'Meter Telemetry Alert — Inspection Scheduled'
                    : isOveruse
                    ? 'Sanctioned Capacity Exceeded — High Load Warning'
                    : isVacant
                    ? 'Vacation / Standby Mode Verified (False-Alarm Protected)'
                    : 'Account in Good Standing — Normal Multi-Utility Correlation'}
                </span>
                <span className="font-mono font-normal opacity-80">
                  · Session ID: {session.id}
                </span>
              </div>
              <p className="text-xs mt-1 opacity-90">{meter.anomalyReason}</p>
            </div>
          </div>

          <div className="text-xs font-mono shrink-0 md:text-right space-y-0.5">
            <div className="font-semibold">
              Feeder: {meter.transformerId} {transformer ? `(${transformer.name.split('(')[0].trim()})` : ''}
            </div>
            <div className="opacity-80 capitalize">
              Tariff: {meter.consumerType} · Sanctioned Limit: {meter.sanctionedLoadKw.toFixed(1)} kW
            </div>
          </div>
        </motion.div>

        {/* 5 Key Consumer Usage Statistics Tiles */}
        <ScrollReveal delay={0.05} yOffset={14}>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {/* 1. Real-Time Power Demand */}
            <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Current Power Draw
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                <AnimatedCounter value={meter.currentPowerKw} decimals={2} />{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">kW</span>
              </div>
              <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                {loadPct}% of {meter.sanctionedLoadKw.toFixed(1)} kW
              </div>
              <BorderBeam duration={8.5} size={75} delay={0} colorFrom="#D05B37" colorTo="#FDCC92" />
            </div>

            {/* 2. 24-Hour Energy Consumption */}
            <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                24-Hour Energy Usage
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                <AnimatedCounter value={dailyEnergyKwh} decimals={1} />{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">kWh</span>
              </div>
              <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums truncate">
                Avg {avgHourlyKw.toFixed(1)} kW · Peak {peakPowerKw.toFixed(1)} kW
              </div>
              <BorderBeam duration={9} size={75} delay={1.6} colorFrom="#A97CF8" colorTo="#F38CB8" />
            </div>

            {/* 3. Municipal Water Usage */}
            <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Water Usage (24h)
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                <AnimatedCounter value={dailyWaterLiters} decimals={0} />{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">Liters</span>
              </div>
              <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums truncate">
                Live: {meter.currentWaterLph.toFixed(1)} L/h
              </div>
              <BorderBeam duration={9.5} size={75} delay={3.2} colorFrom="#0EA5E9" colorTo="#A97CF8" />
            </div>

            {/* 4. Estimated Monthly Utility Bill */}
            <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Est. Monthly Bill (30d)
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                <AnimatedCounter value={estimatedTotalMonthlyBill} decimals={2} prefix="$" />
              </div>
              <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums truncate">
                Elec ${estimatedMonthlyEnergyCost.toFixed(0)} · Water ${estimatedMonthlyWaterCost.toFixed(0)}
              </div>
              <BorderBeam duration={9} size={75} delay={4.8} colorFrom="#10B981" colorTo="#FDCC92" />
            </div>

            {/* 5. Line Quality & Occupancy */}
            <div className="relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Power Quality &amp; Status
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                {meter.voltageV}V · PF {(meter.powerFactor || 0.95).toFixed(2)}
              </div>
              <div className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 capitalize">
                Occupancy: <strong className="text-slate-800 dark:text-slate-200">{meter.occupancyStatus}</strong>
              </div>
              <BorderBeam duration={9.5} size={75} delay={6.4} colorFrom="#F38CB8" colorTo="#A97CF8" />
            </div>
          </div>
        </ScrollReveal>

        {/* Chart & Self-Service Appliance Controls Row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* 24-Hour Diurnal Load & Water Chart */}
          <ScrollReveal
            delay={0.08}
            className="relative overflow-hidden lg:col-span-8 bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between shadow-xs"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    24-Hour Electricity &amp; Water Consumption Curve
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 font-semibold">
                      <Clock className="w-3 h-3 text-fire-500" />
                      {formattedClock}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-fire-600 dark:text-fire-400 font-semibold">
                      {meter.currentPowerKw.toFixed(2)} kW
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-sky-600 dark:text-sky-400 font-semibold">
                      {meter.currentWaterLph.toFixed(1)} L/h
                    </span>
                    <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">·</span>
                    <span className="font-sans hidden sm:inline">
                      Limit {meter.sanctionedLoadKw.toFixed(1)} kW
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsLiveStreamOn((prev) => !prev)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isLiveStreamOn
                        ? 'bg-fire-500 hover:bg-fire-600 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isLiveStreamOn ? (
                      <>
                        <Pause className="w-3 h-3 fill-current" />
                        <span>Live</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        <span>Auto Stream</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
                    {(['both', 'power', 'water'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setChartMetric(mode)}
                        className={`relative px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                          chartMetric === mode
                            ? 'text-fire-600 dark:text-fire-400 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {chartMetric === mode && (
                          <motion.span
                            layoutId="consumerChartToggle"
                            transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                            className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs"
                          />
                        )}
                        <span className="relative z-10">
                          {mode === 'both' ? 'Combined' : mode === 'power' ? 'Power (kW)' : 'Water (L/h)'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <UsageVariationChart
                history={history}
                sanctionedLoadKw={meter.sanctionedLoadKw}
                currentPowerKw={meter.currentPowerKw}
                currentWaterLph={meter.currentWaterLph}
                activeHour={currentHour}
                activeMinute={currentMinute}
                metricMode={chartMetric}
                heightClassName="h-48 sm:h-52"
                chartWidth={760}
                chartHeight={195}
                isLiveStreaming={isLiveStreamOn}
                powerDeltaKw={lastPowerDeltaKw}
                seriesKey={`consumer-${meter.id}`}
              />
            </div>

            {/* Time-of-Use (ToU) Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3 pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Off-Peak (23:00–06:00)</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">{offPeakKwh.toFixed(1)} kWh</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Mid-Peak (10:00–16:00)</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">{midPeakKwh.toFixed(1)} kWh</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Peak Hours (06–09, 17–22)</div>
                <div className="font-bold text-fire-600 dark:text-fire-400 mt-0.5">{onPeakKwh.toFixed(1)} kWh</div>
              </div>
            </div>
            <BorderBeam duration={10} size={120} colorFrom="#A97CF8" colorTo="#FDCC92" />
          </ScrollReveal>

          {/* Right Column: Usage Summary & Consumer Controls */}
          <ScrollReveal delay={0.14} className="lg:col-span-4 space-y-5">
            {/* Consumer Load & Mode Controls */}
            <div className="relative overflow-hidden bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5 shadow-xs">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Household Mode &amp; Load Controls
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Test how your smart meter responds to vacation mode or high-power appliances in real time.
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => handleUpdateConsumerMode('normal')}
                  disabled={isUpdatingMode}
                  className="w-full min-h-[50px] p-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-left flex items-center justify-between text-xs transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                    <RotateCcw className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Standard Household Load</span>
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                    {(meter.sanctionedLoadKw * 0.48).toFixed(1)} kW
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateConsumerMode('vacation')}
                  disabled={isUpdatingMode}
                  className="w-full min-h-[50px] p-3 rounded-lg border border-sky-200 dark:border-sky-800/80 bg-sky-50/40 dark:bg-sky-950/30 hover:bg-sky-100/50 dark:hover:bg-sky-900/40 text-left flex items-center justify-between text-xs transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2 font-medium text-sky-900 dark:text-sky-200">
                    <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>Enable Vacation / Away Mode</span>
                  </span>
                  <span className="font-mono text-sky-700 dark:text-sky-400 shrink-0">0.1 L/h · 0.11 kW</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateConsumerMode('heavy_appliance')}
                  disabled={isUpdatingMode}
                  className="w-full min-h-[50px] p-3 rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50/40 dark:bg-amber-950/30 hover:bg-amber-100/50 dark:hover:bg-amber-900/40 text-left flex items-center justify-between text-xs transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
                    <Flame className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Simulate Heavy EV / HVAC Overload</span>
                  </span>
                  <span className="font-mono text-amber-700 dark:text-amber-400 shrink-0">
                    {(meter.sanctionedLoadKw * 2.1).toFixed(1)} kW
                  </span>
                </button>
              </div>

              <AnimatePresence>
                {feedbackMessage && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300 flex items-center gap-2"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{feedbackMessage}</span>
                  </motion.div>
                )}
              </AnimatePresence>
              <BorderBeam duration={9} size={95} colorFrom="#D05B37" colorTo="#A97CF8" />
            </div>

            {/* Billing & Contract Summary Card */}
            <div className="relative overflow-hidden bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs shadow-xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Billing &amp; Contract Breakdown
              </h3>

              <div className="space-y-2 font-mono tabular-nums">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span className="font-sans">Tariff Rate ({meter.consumerType})</span>
                  <span className="font-semibold text-slate-900 dark:text-white">${ratePerKwh.toFixed(2)} / kWh</span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span className="font-sans">Peak Hour Recorded</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {peakHourPoint?.timeLabel || '18:00'} ({peakPowerKw.toFixed(2)} kW)
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span className="font-sans">Consecutive Overuse Hours</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {meter.consecutiveOveruseHours} hrs
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span className="font-sans">Active Field Notices</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {userIncidents.length}
                  </span>
                </div>
              </div>
              <BorderBeam duration={10} size={95} delay={2} colorFrom="#10B981" colorTo="#FDCC92" />
            </div>
          </ScrollReveal>
        </div>

        {/* 24-Hour Hourly Usage Log Table */}
        <ScrollReveal className="relative bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                24-Hour Hourly Smart Meter Telemetry Log
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Synchronized hourly electricity (kW), water flow (L/h), and estimated cost for {meter.id}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-medium">
                <tr>
                  <th className="py-2.5 px-4">Hour</th>
                  <th className="py-2.5 px-4 text-right">Electricity (kW)</th>
                  <th className="py-2.5 px-4 text-right">Sanctioned Limit</th>
                  <th className="py-2.5 px-4 text-right">Load %</th>
                  <th className="py-2.5 px-4 text-right">Water Flow (L/h)</th>
                  <th className="py-2.5 px-4 text-right">Est. Hourly Cost</th>
                  <th className="py-2.5 px-4">Hourly Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                {history.map((pt) => {
                  const utilPct = Math.round((pt.powerKw / meter.sanctionedLoadKw) * 100);
                  const hourlyCost = pt.powerKw * ratePerKwh + (pt.waterLph / 1000) * waterRatePer1000L;

                  return (
                    <tr key={pt.hour} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                        {pt.timeLabel}
                      </td>
                      <td className="py-2.5 px-4 text-right font-semibold text-slate-900 dark:text-white">
                        {pt.powerKw.toFixed(2)} kW
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-500 dark:text-slate-400">
                        {meter.sanctionedLoadKw.toFixed(1)} kW
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">
                        {utilPct}%
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-800 dark:text-slate-200">
                        {pt.waterLph.toFixed(1)} L/h
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">
                        ${hourlyCost.toFixed(3)}
                      </td>
                      <td className="py-2.5 px-4 font-sans capitalize">
                        {pt.classification === 'theft' ? (
                          <span className="text-rose-600 dark:text-rose-400 font-semibold">Meter Bypass Alert</span>
                        ) : pt.classification === 'overuse' ? (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">Overuse</span>
                        ) : (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">Normal</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <BorderBeam duration={12} size={130} colorFrom="#A97CF8" colorTo="#FDCC92" />
        </ScrollReveal>
      </main>

      <footer className="relative z-10 border-t border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md text-slate-500 dark:text-slate-400 text-xs py-4 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            VoltWatch Consumer Portal · Logged in as <strong>{meter.consumerName}</strong> ({meter.id})
          </div>
          <div className="font-mono text-[11px]">Session: {session.id}</div>
        </div>
      </footer>
    </div>
  );
};

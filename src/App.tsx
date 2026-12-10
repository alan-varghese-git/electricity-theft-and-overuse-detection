/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { Navbar } from './components/Navbar';
import { StatsOverview } from './components/StatsOverview';
import { SimulationBar } from './components/SimulationBar';
import { TopologyView } from './components/TopologyView';
import { MetersTable } from './components/MetersTable';
import { MeterDetailDrawer } from './components/MeterDetailDrawer';
import { IncidentDesk } from './components/IncidentDesk';
import { AddMeterModal } from './components/AddMeterModal';
import { WorkOrderModal } from './components/WorkOrderModal';
import { AuditReportModal } from './components/AuditReportModal';
import { XGBoostModelModal } from './components/XGBoostModelModal';
import { LoginPortal } from './components/LoginPortal';
import { EnerStryxSplash } from './components/EnerStryxSplash';
import { OfflineIndicator } from './components/OfflineIndicator';
import { UserDashboard } from './components/UserDashboard';
import { AnimatedGridBackdrop } from './components/AnimatedGridBackdrop';
import { UsageVariationChart } from './components/UsageVariationChart';
import { ScrollProgressBar, ScrollReveal, EASE_OUT_EXPO } from './components/MotionPrimitives';
import { Meter, Incident, Transformer, AuthSession, HourlyReadingPoint } from './types';
import { computeRealisticMeterTick, generate24HourProfile } from './services/gridSimulation';
import {
  subscribeToMeters,
  subscribeToIncidents,
  subscribeToTransformers,
  seedInitialGridDataIfEmpty,
  switchGridDataset,
  updateMeterSimulationReading,
  endFirebaseAuthSession,
  createFirebaseAuthSession,
} from './services/firestoreService';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, testFirestoreConnection } from './firebase';
import {
  ensureGoogleTimeSync,
  getGoogleNow,
  getGoogleNowMs,
  subscribeGoogleTimeSync,
  syncGoogleTime,
} from './services/googleTimeService';
import { Loader2, AlertCircle } from 'lucide-react';

const AUTH_SESSION_STORAGE_KEY = 'enerstryx-auth-session-v1';

function loadPersistedAuthSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      parsed &&
      typeof parsed.id === 'string' &&
      (parsed.role === 'admin' || parsed.role === 'user') &&
      typeof parsed.subjectId === 'string' &&
      typeof parsed.displayName === 'string' &&
      parsed.status === 'active'
    ) {
      return parsed as AuthSession;
    }
  } catch {
    // ignore corrupted or unavailable storage
  }
  return null;
}

function savePersistedAuthSession(session: AuthSession | null): void {
  try {
    if (session) {
      localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export default function App() {
  const [meters, setMeters] = useState<Meter[]>([]);
  const [transformers, setTransformers] = useState<Transformer[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedMeter, setSelectedMeter] = useState<Meter | null>(null);

  // Active Authentication Session (restored automatically across page refreshes)
  const [authSession, setAuthSession] = useState<AuthSession | null>(() => loadPersistedAuthSession());

  const updateAuthSession = useCallback((session: AuthSession | null) => {
    setAuthSession(session);
    savePersistedAuthSession(session);
  }, []);

  // Verify persisted Firebase Auth state for administrators across refreshes
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      setAuthSession((prev) => {
        if (firebaseUser) {
          if (prev && prev.role === 'admin' && (!prev.firebaseUid || prev.firebaseUid === firebaseUser.uid)) {
            return prev;
          }
          // Keep active customer session if user deliberately switched into consumer view
          if (prev && prev.role === 'user') {
            return prev;
          }
          const email = firebaseUser.email || 'admin@enerstryx.local';
          const restoredAdmin: AuthSession = {
            id: `SES-ADMIN-${firebaseUser.uid.slice(0, 12).toUpperCase()}`,
            role: 'admin',
            subjectId: email,
            displayName: firebaseUser.displayName || email,
            subtitle: 'System Administrator',
            authMethod: 'firebase_email',
            firebaseUid: firebaseUser.uid,
            status: 'active',
            createdAt: getGoogleNow().toISOString(),
            lastActiveAt: getGoogleNow().toISOString(),
          };
          savePersistedAuthSession(restoredAdmin);
          return restoredAdmin;
        }

        // If Firebase Auth is signed out, clear any stale admin session (preserve customer meter sessions)
        if (prev && prev.role === 'admin') {
          savePersistedAuthSession(null);
          return null;
        }
        return prev;
      });
    });

    return () => unsubscribeAuth();
  }, []);

  // Fullscreen Brand Intro Splash (runs once on initial site load when unauthenticated)
  const [showIntroSplash, setShowIntroSplash] = useState(() => !loadPersistedAuthSession());
  const [introSettled, setIntroSettled] = useState(() => Boolean(loadPersistedAuthSession()));
  const handleIntroComplete = useCallback(() => {
    setShowIntroSplash(false);
  }, []);

  // Theme State ('dark' | 'light') persisted in localStorage — defaults to Mystic Black dark theme
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('voltwatch-theme-v2');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', theme === 'dark' ? '#060517' : '#ffffff');
    }
    try {
      localStorage.setItem('voltwatch-theme-v2', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  // App UI State
  const [activeTab, setActiveTab] = useState<'grid' | 'topology' | 'incidents'>('grid');
  const [statusFilter, setStatusFilter] = useState<'all' | 'theft' | 'overuse' | 'normal'>('all');
  const [currentDataset, setCurrentDataset] = useState<'default' | 'us_cities' | 'sgcc'>('us_cities');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Modals
  const [isAddMeterOpen, setIsAddMeterOpen] = useState(false);
  const [isAuditReportOpen, setIsAuditReportOpen] = useState(false);
  const [isXGBoostOpen, setIsXGBoostOpen] = useState(false);
  const [workOrderMeter, setWorkOrderMeter] = useState<Meter | null>(null);

  // Simulation & Authoritative Google Time Clock Controls
  const [isSimulating, setIsSimulating] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const [clockNow, setClockNow] = useState<Date>(() => getGoogleNow());
  const [clockOffsetMinutes, setClockOffsetMinutes] = useState(0);
  const [targetMeterId, setTargetMeterId] = useState<string>('');
  const [liveDeltaByMeter, setLiveDeltaByMeter] = useState<Record<string, number>>({});
  const [chartScope, setChartScope] = useState<'target' | 'grid'>('target');
  const [chartMetric, setChartMetric] = useState<'both' | 'power' | 'water'>('both');

  const clockOffsetRef = useRef(clockOffsetMinutes);
  clockOffsetRef.current = clockOffsetMinutes;

  // Sync with Google Time immediately and tick every second from the monotonic Google anchor
  useEffect(() => {
    ensureGoogleTimeSync();
    const unsubscribeSync = subscribeGoogleTimeSync(() => {
      const syncedNow = getGoogleNow();
      setClockNow(syncedNow);
      if (clockOffsetRef.current === 0 && metersRef.current.length > 0) {
        const syncedHr = syncedNow.getHours();
        setMeters((prev) =>
          prev.map((m) => ({
            ...m,
            history: generate24HourProfile(
              m.id,
              m.sanctionedLoadKw,
              m.tamperState || 'none',
              m.currentPowerKw,
              m.currentWaterLph,
              syncedHr,
              m.consumerType
            ),
          }))
        );
      }
    });
    const interval = setInterval(() => {
      setClockNow(getGoogleNow());
    }, 1000);
    return () => {
      unsubscribeSync();
      clearInterval(interval);
    };
  }, []);

  const effectiveTime = new Date(clockNow.getTime() + clockOffsetMinutes * 60_000);
  const simulationHour = effectiveTime.getHours();
  const simulationMinute = effectiveTime.getMinutes();

  useEffect(() => {
    let unsubscribeMeters: (() => void) | undefined;
    let unsubscribeIncidents: (() => void) | undefined;
    let unsubscribeTransformers: (() => void) | undefined;

    async function initialize() {
      try {
        await testFirestoreConnection();
        await seedInitialGridDataIfEmpty();

        unsubscribeMeters = subscribeToMeters(
          (liveMeters) => {
            const activeHr = effectiveTimeRef.current.getHours();
            const syncedMeters = liveMeters.map((m) => ({
              ...m,
              history: generate24HourProfile(
                m.id,
                m.sanctionedLoadKw,
                m.tamperState || 'none',
                m.currentPowerKw,
                m.currentWaterLph,
                activeHr,
                m.consumerType
              ),
            }));
            setMeters(syncedMeters);
            setIsLoading(false);

            if (syncedMeters.length > 0) {
              const isSgccDataset = syncedMeters.some((m) => m.id.startsWith('SGCC-'));
              const isUsDataset = syncedMeters.some((m) => m.id.startsWith('US-'));
              setCurrentDataset(isSgccDataset ? 'sgcc' : isUsDataset ? 'us_cities' : 'default');
            }

            setSelectedMeter((prev) => {
              if (!prev) return null;
              return syncedMeters.find((m) => m.id === prev.id) || null;
            });
          },
          (err) => {
            console.error('Meters subscription error:', err);
            setErrorMessage(err.message);
          }
        );

        unsubscribeIncidents = subscribeToIncidents(
          (liveIncidents) => {
            setIncidents(liveIncidents);
          },
          (err) => console.error('Incidents subscription error:', err)
        );

        unsubscribeTransformers = subscribeToTransformers(
          (liveTx) => {
            setTransformers(liveTx);
          },
          (err) => console.error('Transformers subscription error:', err)
        );
      } catch (err) {
        console.error('Initialization error:', err);
        setErrorMessage(err instanceof Error ? err.message : 'Failed to connect to database');
        setIsLoading(false);
      }
    }

    initialize();

    return () => {
      if (unsubscribeMeters) unsubscribeMeters();
      if (unsubscribeIncidents) unsubscribeIncidents();
      if (unsubscribeTransformers) unsubscribeTransformers();
    };
  }, []);

  // Realistic multi-meter diurnal Auto Stream effect
  const effectiveTimeRef = useRef(effectiveTime);
  effectiveTimeRef.current = effectiveTime;
  const metersRef = useRef(meters);
  metersRef.current = meters;
  const targetMeterIdRef = useRef(targetMeterId);
  targetMeterIdRef.current = targetMeterId;
  const streamCursorRef = useRef(0);

  const persistCounterRef = useRef(0);

  const applyStreamBatch = (
    nextHour: number,
    nextMinute: number,
    updateAllTargetBoost = false,
    forcePersist = false
  ) => {
    const currentMeters = metersRef.current;
    if (currentMeters.length === 0) return;

    const activeTargetId = targetMeterIdRef.current || currentMeters[0].id;
    const pickedIds = new Set<string>([activeTargetId]);

    // Rotate through 2–3 additional meters across the grid (all tamper types included)
    const batchExtras = updateAllTargetBoost ? 4 : 2;
    for (let i = 0; i < batchExtras && i < currentMeters.length; i++) {
      const idx = (streamCursorRef.current + i) % currentMeters.length;
      pickedIds.add(currentMeters[idx].id);
    }
    streamCursorRef.current = (streamCursorRef.current + batchExtras) % Math.max(1, currentMeters.length);

    const targetsToUpdate = currentMeters.filter((m) => pickedIds.has(m.id));
    if (targetsToUpdate.length === 0) return;

    const deltas: Record<string, number> = {};
    const optimisticUpdates = new Map<
      string,
      { powerKw: number; waterLph: number; voltageV: number; powerFactor: number }
    >();

    targetsToUpdate.forEach((m) => {
      const tick = computeRealisticMeterTick(m, nextHour, nextMinute);
      deltas[m.id] = Number((tick.powerKw - m.currentPowerKw).toFixed(2));
      optimisticUpdates.set(m.id, tick);
    });

    setLiveDeltaByMeter((prev) => ({ ...prev, ...deltas }));

    // Optimistically update local meters + anchored 24-hour history every second for smooth live UI
    setMeters((prev) =>
      prev.map((m) => {
        const tick = optimisticUpdates.get(m.id);
        if (!tick) return m;
        return {
          ...m,
          currentPowerKw: tick.powerKw,
          currentWaterLph: tick.waterLph,
          voltageV: tick.voltageV,
          powerFactor: tick.powerFactor,
          updatedAt: getGoogleNow().toISOString(),
          history: generate24HourProfile(
            m.id,
            m.sanctionedLoadKw,
            m.tamperState || 'none',
            tick.powerKw,
            tick.waterLph,
            nextHour,
            m.consumerType
          ),
        };
      })
    );

    setSelectedMeter((prev) => {
      if (!prev) return null;
      const tick = optimisticUpdates.get(prev.id);
      if (!tick) return prev;
      return {
        ...prev,
        currentPowerKw: tick.powerKw,
        currentWaterLph: tick.waterLph,
        voltageV: tick.voltageV,
        powerFactor: tick.powerFactor,
        updatedAt: getGoogleNow().toISOString(),
        history: generate24HourProfile(
          prev.id,
          prev.sanctionedLoadKw,
          prev.tamperState || 'none',
          tick.powerKw,
          tick.waterLph,
          nextHour,
          prev.consumerType
        ),
      };
    });

    // Persist asynchronously to Firestore every 3rd tick (or immediately on manual step/sync)
    persistCounterRef.current += 1;
    if (forcePersist || persistCounterRef.current % 3 === 0) {
      Promise.allSettled(
        targetsToUpdate.map((m) => {
          const tick = optimisticUpdates.get(m.id)!;
          return updateMeterSimulationReading(m, {
            powerKw: tick.powerKw,
            waterLph: tick.waterLph,
            voltageV: tick.voltageV,
            powerFactor: tick.powerFactor,
            hourOfDay: nextHour,
          });
        })
      ).catch(console.error);
    }
  };

  // Automatically refresh meter telemetry once per Google hour when Auto Stream is paused
  const lastLiveHourRef = useRef<number>(getGoogleNow().getHours());
  useEffect(() => {
    const currentHr = clockNow.getHours();
    if (!isSimulating && clockOffsetMinutes === 0 && currentHr !== lastLiveHourRef.current) {
      lastLiveHourRef.current = currentHr;
      if (metersRef.current.length > 0) {
        applyStreamBatch(currentHr, clockNow.getMinutes(), true, true);
      }
    } else if (clockOffsetMinutes === 0) {
      lastLiveHourRef.current = currentHr;
    }
  }, [clockNow, isSimulating, clockOffsetMinutes]);

  // Auto Stream advances the grid hour-by-hour (+1h per step) so the graph moves cleanly each hour
  useEffect(() => {
    if (!isSimulating) return;

    const intervalMs = simSpeed >= 4 ? 1200 : simSpeed >= 2 ? 2000 : 3200;

    const stepOneHour = (forcePersist = false) => {
      const nextDate = new Date(effectiveTimeRef.current.getTime() + 60 * 60_000);
      setClockOffsetMinutes((prev) => prev + 60);
      applyStreamBatch(nextDate.getHours(), nextDate.getMinutes(), true, forcePersist);
    };

    // Advance 1 hour immediately on start so the hourly moving graph responds right away
    stepOneHour(true);

    const timer = setInterval(() => {
      stepOneHour(false);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isSimulating, simSpeed]);

  const handleAdvanceHour = () => {
    const nextOffset = clockOffsetMinutes + 60;
    setClockOffsetMinutes(nextOffset);
    const nextDate = new Date(getGoogleNowMs() + nextOffset * 60_000);
    applyStreamBatch(nextDate.getHours(), nextDate.getMinutes(), true, true);
  };

  const handleSyncLiveClock = async () => {
    setClockOffsetMinutes(0);
    await syncGoogleTime();
    const now = getGoogleNow();
    setClockNow(now);
    applyStreamBatch(now.getHours(), now.getMinutes(), true, true);
  };

  const theftCount = meters.filter((m) => m.classification === 'theft').length;
  const overuseCount = meters.filter((m) => m.classification === 'overuse').length;

  const handleSelectMeterById = (meterId: string) => {
    const found = meters.find((m) => m.id === meterId);
    if (found) {
      setSelectedMeter(found);
      setActiveTab('grid');
    }
  };

  const handleResetGrid = async () => {
    setIsLoading(true);
    try {
      await switchGridDataset(currentDataset);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSwitchDataset = async (dataset: 'default' | 'us_cities' | 'sgcc') => {
    setIsLoading(true);
    setCurrentDataset(dataset);
    setSelectedMeter(null);
    try {
      await switchGridDataset(dataset);
    } catch (err) {
      console.error('Failed to switch dataset:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignOut = async () => {
    setIsSimulating(false);
    await endFirebaseAuthSession(authSession);
    updateAuthSession(null);
    setSelectedMeter(null);
    setShowIntroSplash(false);
    setIntroSettled(true);
  };

  const handleSwitchUserMeter = async (newMeter: Meter) => {
    if (authSession) {
      await endFirebaseAuthSession(authSession);
    }
    const newSession = await createFirebaseAuthSession({
      role: 'user',
      subjectId: newMeter.id,
      displayName: newMeter.consumerName,
      subtitle: `${newMeter.consumerAddress} · ${newMeter.transformerId}`,
      authMethod: 'consumer_meter',
    });
    updateAuthSession(newSession);
  };

  // 1. Initial Login Gate: Fullscreen ENER STRYX intro -> zoom-in transition to LoginPortal
  if (!authSession) {
    return (
      <MotionConfig reducedMotion="user">
        <div className={introSettled ? undefined : 'relative min-h-screen overflow-hidden bg-mystic-atmosphere'}>
          <div aria-hidden="true" className="ios-pwa-top-anchor" />
          <AnimatePresence>
            {showIntroSplash && (
              <EnerStryxSplash
                key="ener-stryx-splash"
                durationMs={2500}
                onComplete={handleIntroComplete}
              />
            )}
          </AnimatePresence>

          <motion.div
            initial={introSettled ? false : { opacity: 0, scale: 0.92 }}
            animate={
              showIntroSplash
                ? { opacity: 0, scale: 0.92 }
                : { opacity: 1, scale: 1 }
            }
            transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
            style={introSettled ? { transform: 'none' } : undefined}
            onAnimationComplete={() => {
              if (!showIntroSplash && !introSettled) {
                setIntroSettled(true);
              }
            }}
            className={showIntroSplash ? 'pointer-events-none' : undefined}
          >
            <LoginPortal
              meters={meters}
              currentDataset={currentDataset}
              onSwitchDataset={handleSwitchDataset}
              onAuthenticated={(session) => updateAuthSession(session)}
              theme={theme}
              onToggleTheme={toggleTheme}
              isLoadingData={isLoading}
            />
          </motion.div>
          <OfflineIndicator />
        </div>
      </MotionConfig>
    );
  }

  // 2. Consumer User Interface
  if (authSession.role === 'user') {
    const userMeter = meters.find((m) => m.id === authSession.subjectId) || null;
    return (
      <MotionConfig reducedMotion="user">
        <div aria-hidden="true" className="ios-pwa-top-anchor" />
        <UserDashboard
          session={authSession}
          meter={userMeter}
          allMeters={meters}
          transformers={transformers}
          incidents={incidents}
          onSwitchUserMeter={handleSwitchUserMeter}
          onSignOut={handleSignOut}
          theme={theme}
          onToggleTheme={toggleTheme}
          isLoadingData={isLoading}
        />
        <OfflineIndicator />
      </MotionConfig>
    );
  }

  // 3. Grid Administrator Interface
  return (
    <MotionConfig reducedMotion="user">
      <div id="top" className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-150">
        <div aria-hidden="true" className="ios-pwa-top-anchor" />
        <OfflineIndicator />
        <ScrollProgressBar />
        <AnimatedGridBackdrop variant="console" />

        <Navbar
          onOpenAddMeter={() => setIsAddMeterOpen(true)}
          onResetGrid={handleResetGrid}
          onOpenAuditReport={() => setIsAuditReportOpen(true)}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          theftCount={theftCount}
          overuseCount={overuseCount}
          currentDataset={currentDataset}
          onSwitchDataset={handleSwitchDataset}
          onOpenXGBoost={() => setIsXGBoostOpen(true)}
          theme={theme}
          onToggleTheme={toggleTheme}
          adminSession={authSession}
          onSignOut={handleSignOut}
        />

        <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 pb-24 lg:pb-6">
          <AnimatePresence>
            {errorMessage && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                className="mb-5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 flex items-center gap-3 text-xs"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <div>{errorMessage}</div>
              </motion.div>
            )}
          </AnimatePresence>

          <StatsOverview
            meters={meters}
            transformers={transformers}
            onFilterByStatus={(filter) => {
              setStatusFilter(filter);
              setActiveTab('grid');
            }}
            activeFilter={statusFilter}
          />

          <SimulationBar
            meters={meters}
            selectedMeter={selectedMeter}
            onSelectMeter={setSelectedMeter}
            targetMeterId={targetMeterId}
            onTargetMeterIdChange={setTargetMeterId}
            isSimulating={isSimulating}
            setIsSimulating={setIsSimulating}
            simSpeed={simSpeed}
            setSimSpeed={setSimSpeed}
            effectiveTime={effectiveTime}
            isLiveClock={clockOffsetMinutes === 0}
            onAdvanceHour={handleAdvanceHour}
            onSyncLiveClock={handleSyncLiveClock}
            targetPowerDeltaKw={liveDeltaByMeter[selectedMeter?.id || targetMeterId] || 0}
          />

          {isLoading ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="py-24 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 gap-3 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <Loader2 className="w-6 h-6 text-fire-500 animate-spin" />
              <span className="text-xs">Loading smart grid telemetry...</span>
            </motion.div>
          ) : (
            <AnimatePresence mode="wait">
              {activeTab === 'grid' && (() => {
                const activeTarget =
                  selectedMeter || meters.find((m) => m.id === targetMeterId) || meters[0] || null;

                // Aggregate 24-hour curve across all meters for Grid Aggregate view
                const aggregateHistory: HourlyReadingPoint[] = Array.from({ length: 24 }, (_, h) => {
                  let sumP = 0;
                  let sumW = 0;
                  meters.forEach((m) => {
                    const pt = m.history?.[h];
                    if (pt) {
                      sumP += pt.powerKw;
                      sumW += pt.waterLph;
                    }
                  });
                  return {
                    hour: h,
                    timeLabel: `${h.toString().padStart(2, '0')}:00`,
                    powerKw: Number(sumP.toFixed(2)),
                    waterLph: Number(sumW.toFixed(1)),
                    occupancyScore: 1,
                    classification: theftCount > 0 ? 'theft' : overuseCount > 0 ? 'overuse' : 'normal',
                  };
                });

                const totalCurrentP = meters.reduce((acc, m) => acc + (m.currentPowerKw || 0), 0);
                const totalCurrentW = meters.reduce((acc, m) => acc + (m.currentWaterLph || 0), 0);
                const totalSanctionedP = meters.reduce((acc, m) => acc + (m.sanctionedLoadKw || 0), 0);
                const gridDeltaP = Object.values(liveDeltaByMeter).reduce((a, b) => a + b, 0);

                return (
                  <motion.div
                    key="tab-grid"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                  >
                    {/* Live Animated Usage Variations Graph Panel */}
                    {activeTarget && (
                      <ScrollReveal
                        delay={0.04}
                        yOffset={10}
                        className="bg-white/95 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 mb-5 shadow-xs"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                                Hourly Usage Variations
                              </h2>
                              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                {chartScope === 'target'
                                  ? `${activeTarget.id} · ${activeTarget.consumerName.split('(')[0].trim()}`
                                  : `Aggregate Grid (${meters.length} Smart Meters)`}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {/* Scope Toggle: Target Meter vs Grid Aggregate */}
                            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
                              {([
                                { id: 'target', label: 'Target Meter' },
                                { id: 'grid', label: 'Full Grid' },
                              ] as const).map((tab) => (
                                <button
                                  key={tab.id}
                                  type="button"
                                  onClick={() => setChartScope(tab.id)}
                                  className={`relative px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                    chartScope === tab.id
                                      ? 'text-fire-600 dark:text-fire-400 font-semibold'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                  }`}
                                >
                                  {chartScope === tab.id && (
                                    <motion.span
                                      layoutId="adminChartScope"
                                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs"
                                    />
                                  )}
                                  <span className="relative z-10">{tab.label}</span>
                                </button>
                              ))}
                            </div>

                            {/* Metric Toggle */}
                            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
                              {(['both', 'power', 'water'] as const).map((mode) => (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() => setChartMetric(mode)}
                                  className={`relative px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                    chartMetric === mode
                                      ? 'text-fire-600 dark:text-fire-400 font-semibold'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                  }`}
                                >
                                  {chartMetric === mode && (
                                    <motion.span
                                      layoutId="adminChartMetric"
                                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs"
                                    />
                                  )}
                                  <span className="relative z-10">
                                    {mode === 'both' ? 'Combined' : mode === 'power' ? 'Power' : 'Water'}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <UsageVariationChart
                          history={chartScope === 'target' ? activeTarget.history || [] : aggregateHistory}
                          sanctionedLoadKw={chartScope === 'target' ? activeTarget.sanctionedLoadKw : totalSanctionedP}
                          currentPowerKw={chartScope === 'target' ? activeTarget.currentPowerKw : Number(totalCurrentP.toFixed(2))}
                          currentWaterLph={chartScope === 'target' ? activeTarget.currentWaterLph : Number(totalCurrentW.toFixed(1))}
                          activeHour={simulationHour}
                          activeMinute={simulationMinute}
                          metricMode={chartMetric}
                          heightClassName="h-44 sm:h-48"
                          isLiveStreaming={isSimulating}
                          powerDeltaKw={
                            chartScope === 'target'
                              ? liveDeltaByMeter[activeTarget.id] || 0
                              : Number(gridDeltaP.toFixed(2))
                          }
                          seriesKey={chartScope === 'target' ? activeTarget.id : `grid-${currentDataset}`}
                        />
                      </ScrollReveal>
                    )}

                    <MetersTable
                      meters={meters}
                      transformers={transformers}
                      selectedMeter={selectedMeter}
                      onSelectMeter={setSelectedMeter}
                      statusFilter={statusFilter}
                      setStatusFilter={setStatusFilter}
                    />
                  </motion.div>
                );
              })()}

              {activeTab === 'topology' && (
                <motion.div
                  key="tab-topology"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                >
                  <TopologyView
                    meters={meters}
                    transformers={transformers}
                    selectedMeter={selectedMeter}
                    onSelectMeter={setSelectedMeter}
                  />
                </motion.div>
              )}

              {activeTab === 'incidents' && (
                <motion.div
                  key="tab-incidents"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                >
                  <IncidentDesk
                    incidents={incidents}
                    onSelectMeterById={handleSelectMeterById}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </main>

        <AnimatePresence>
          {selectedMeter && (
            <MeterDetailDrawer
              key="meter-detail-drawer"
              meter={selectedMeter}
              onClose={() => setSelectedMeter(null)}
              onDispatchWorkOrder={(m) => setWorkOrderMeter(m)}
              onMeterUpdated={(updated) => setSelectedMeter(updated)}
              simulationHour={simulationHour}
              simulationMinute={simulationMinute}
              isLiveStreaming={isSimulating}
              powerDeltaKw={liveDeltaByMeter[selectedMeter.id] || 0}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isAddMeterOpen && (
            <AddMeterModal
              key="add-meter-modal"
              onClose={() => setIsAddMeterOpen(false)}
              existingCount={meters.length}
              transformers={transformers}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {workOrderMeter && (
            <WorkOrderModal
              key="work-order-modal"
              meter={workOrderMeter}
              onClose={() => setWorkOrderMeter(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isAuditReportOpen && (
            <AuditReportModal
              key="audit-report-modal"
              meters={meters}
              incidents={incidents}
              transformers={transformers}
              onClose={() => setIsAuditReportOpen(false)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isXGBoostOpen && (
            <XGBoostModelModal
              key="xgboost-model-modal"
              isOpen={isXGBoostOpen}
              onClose={() => setIsXGBoostOpen(false)}
            />
          )}
        </AnimatePresence>

        <footer className="relative z-10 border-t border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md text-slate-500 dark:text-slate-400 text-xs py-4 px-6 transition-colors duration-150">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
            <div>
              ENER STRYX Admin Console · Signed in as <strong>{authSession.subjectId}</strong>
            </div>
            <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
              Session: {authSession.id}
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}

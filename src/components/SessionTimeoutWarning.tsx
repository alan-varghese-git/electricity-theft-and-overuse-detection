import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Clock, LogOut, RefreshCw } from 'lucide-react';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface SessionTimeoutWarningProps {
  visible: boolean;
  secondsRemaining: number;
  onStaySignedIn: () => void;
  onSignOutNow: () => void;
}

export const SessionTimeoutWarning: React.FC<SessionTimeoutWarningProps> = ({
  visible,
  secondsRemaining,
  onStaySignedIn,
  onSignOutNow,
}) => {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="session-timeout-warning"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="session-timeout-title"
          aria-describedby="session-timeout-desc"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <h2
                  id="session-timeout-title"
                  className="text-sm font-bold text-slate-900 dark:text-white"
                >
                  Session Expiring Soon
                </h2>
                <p
                  id="session-timeout-desc"
                  className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed"
                >
                  You will be automatically signed out in{' '}
                  <strong className="font-mono text-fire-600 dark:text-fire-400 tabular-nums">
                    {Math.max(1, secondsRemaining)}s
                  </strong>{' '}
                  due to inactivity.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onSignOutNow}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
              <button
                type="button"
                onClick={onStaySignedIn}
                autoFocus
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-fire-500 hover:bg-fire-600 text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Stay signed in</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

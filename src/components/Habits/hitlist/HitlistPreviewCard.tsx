import React, { useEffect, useState } from 'react';
import { Habit, HabitLog, HabitSession } from '../../../types/database.types';
import {
  fetchHitlistSevenDayRhythm,
  formatDuration,
  toggleChecklistHabit,
} from '../../../services/habitService';
import { formatDateKey } from '../../../services/streakService';
import { SevenDayRhythmPoint } from './hitlistTypes';
import { useActiveTimerController } from './useActiveTimerController';
import { formatTimerClock } from './TodayFocusRail';
import { CheckIcon, PauseIcon, PlayIcon, StopIcon } from '../icons/HabitsIcons';
import './dailyHitlist.css';

interface HitlistPreviewCardProps {
  userId: string;
  currentDate: Date;
  habits: Habit[];
  logs: Record<string, HabitLog>;
  sessions: Record<string, HabitSession[]>;
  onOpenWorkspace: () => void;
  onRefresh: () => void;
}

export const HitlistPreviewCard: React.FC<HitlistPreviewCardProps> = ({
  userId,
  currentDate,
  habits,
  logs,
  sessions,
  onOpenWorkspace,
  onRefresh,
}) => {
  const todayKey = formatDateKey(currentDate);
  const [rhythm, setRhythm] = useState<SevenDayRhythmPoint[]>([]);

  const {
    activeTimer,
    liveElapsedSeconds,
    todayLiveElapsedSeconds,
    pendingConfirmShortStop,
    discardedToast,
    dismissDiscardedToast,
    handleKeepDiscarded,
    handleStart,
    handlePause,
    handleResume,
    handleStop,
    discardCurrent,
  } = useActiveTimerController({
    userId,
    habits,
    todayKey,
    onSessionsMutated: onRefresh,
  });

  useEffect(() => {
    let cancelled = false;
    if (habits.length === 0) {
      setRhythm([]);
      return;
    }
    fetchHitlistSevenDayRhythm(userId, habits, currentDate)
      .then((pts) => {
        if (!cancelled) setRhythm(pts);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, habits, currentDate, logs, sessions]);

  const completedCount = habits.reduce((acc, h) => {
    if (h.type === 'CHECKLIST') {
      return acc + (logs[h.id]?.is_completed ? 1 : 0);
    }
    const logged = (sessions[h.id] || []).reduce((s, x) => s + x.duration_seconds, 0);
    const target = h.target_duration_seconds || 0;
    return acc + (target > 0 && logged >= target ? 1 : 0);
  }, 0);

  const allDone = habits.length > 0 && completedCount === habits.length;

  return (
    <>
      <div
        id="hitlist-entry-card"
        className="hd-card"
        onClick={onOpenWorkspace}
        style={{
          padding: 20,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        {/* Header Row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                backgroundColor: 'var(--fb-accent-soft)',
                border: '1px solid var(--fb-accent-soft-border)',
                color: 'var(--fb-accent-text)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 2l4 4-4 4" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <path d="M7 22l-4-4 4-4" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            </div>
            <div>
              <h2 className="hd-card-title" style={{ margin: 0, fontSize: 16 }}>
                Habits Tracker
              </h2>
              <p style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                {habits.length === 0
                  ? 'Create daily checklists or timed focus habits'
                  : `${completedCount} of ${habits.length} completed today`}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* 7-day Mini Momentum Strip */}
            {rhythm.length > 0 && (
              <div className="hitlist-rhythm-strip" title="Last 7 days consistency">
                {rhythm.map((pt) => {
                  const bg =
                    pt.completedRatio >= 1
                      ? 'var(--fb-streak)'
                      : pt.completedRatio >= 0.5
                      ? 'var(--fb-heat-2)'
                      : pt.completedRatio > 0
                      ? 'var(--fb-heat-1)'
                      : 'var(--fb-heat-0)';
                  const fg =
                    pt.completedRatio >= 1 ? 'var(--fb-streak-fg)' : 'var(--fb-text-secondary)';
                  return (
                    <span
                      key={pt.dateStr}
                      className="hitlist-rhythm-dot"
                      style={{
                        backgroundColor: bg,
                        color: fg,
                        borderColor: pt.isToday ? 'var(--fb-accent)' : 'var(--fb-border)',
                      }}
                    >
                      {pt.dayShortLabel.slice(0, 1)}
                    </span>
                  );
                })}
              </div>
            )}

            <span
              className="hitlist-num"
              style={{
                padding: '4px 10px',
                borderRadius: 999,
                backgroundColor: allDone ? 'var(--fb-success-soft)' : 'var(--fb-accent-soft)',
                border: allDone ? '1px solid var(--fb-success-border)' : '1px solid var(--fb-accent-soft-border)',
                color: allDone ? 'var(--fb-success-text)' : 'var(--fb-accent-text)',
                fontSize: 12,
                fontWeight: 750,
              }}
            >
              {habits.length === 0 ? (
                '+ Create'
              ) : allDone ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <CheckIcon size={12} />
                  Done
                </span>
              ) : (
                'Open →'
              )}
            </span>
          </div>
        </div>

        {/* Inline Actionable Habit Controls (Up to 3 habits directly operable) */}
        {habits.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} onClick={(e) => e.stopPropagation()}>
            {habits.slice(0, 3).map((habit) => {
              const isTimed = habit.type === 'DURATION';
              const isThisActive = activeTimer?.habitId === habit.id;
              const logged = (sessions[habit.id] || []).reduce((acc, s) => acc + s.duration_seconds, 0);
              const effectiveTotal =
                isTimed && isThisActive ? logged + todayLiveElapsedSeconds : logged;
              const target = habit.target_duration_seconds || 0;
              const isDone = isTimed
                ? target > 0 && logged >= target
                : Boolean(logs[habit.id]?.is_completed);
              const pct = isTimed
                ? Math.min(100, target > 0 ? Math.round((effectiveTotal / target) * 100) : 0)
                : isDone
                ? 100
                : 0;
              const showShortConfirm = pendingConfirmShortStop?.habitId === habit.id;

              return (
                <div
                  key={habit.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--fb-surface-2)',
                    border: isThisActive
                      ? '1px solid var(--fb-accent)'
                      : '1px solid var(--fb-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {habit.name}
                        </span>
                        {isThisActive && (
                          <span className="hitlist-num" style={{ fontSize: 11.5, fontWeight: 750, color: 'var(--fb-accent-text)' }}>
                            {formatTimerClock(liveElapsedSeconds)}
                          </span>
                        )}
                      </div>
                      <div className="hitlist-num" style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
                        {isTimed
                          ? `${formatDuration(effectiveTotal)} / ${formatDuration(target)} (${pct}%)`
                          : isDone
                          ? 'Completed today'
                          : 'Tap to mark done'}
                      </div>
                    </div>

                    {isTimed ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {!isThisActive ? (
                          <button
                            type="button"
                            onClick={() => void handleStart(habit.id)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: 9,
                              border: 'none',
                              background: 'var(--fb-accent)',
                              color: 'var(--fb-accent-on)',
                              fontSize: 12,
                              fontWeight: 750,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                            }}
                          >
                            <PlayIcon size={11} />
                            <span>Start</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                activeTimer?.status === 'running' ? void handlePause() : void handleResume()
                              }
                              aria-label={activeTimer?.status === 'running' ? 'Pause session' : 'Resume session'}
                              style={{
                                padding: '6px 10px',
                                borderRadius: 9,
                                border: '1px solid var(--fb-border-strong)',
                                background: 'var(--fb-surface)',
                                color: 'var(--fb-text)',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              {activeTimer?.status === 'running' ? <PauseIcon size={12} /> : <PlayIcon size={12} />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleStop(false)}
                              style={{
                                padding: '6px 10px',
                                borderRadius: 9,
                                border: 'none',
                                background: 'var(--fb-danger)',
                                color: '#FFFFFF',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                              }}
                            >
                              <StopIcon size={11} />
                              <span>Stop</span>
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleChecklistHabit(userId, habit.id, todayKey, !isDone);
                          onRefresh();
                        }}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 9,
                          border: isDone ? '1px solid var(--fb-success-border)' : '1px solid var(--fb-border-strong)',
                          background: isDone ? 'var(--fb-success)' : 'var(--fb-surface)',
                          color: isDone ? '#FFFFFF' : 'var(--fb-text)',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        {isDone ? (
                          <>
                            <CheckIcon size={12} />
                            <span>Done</span>
                          </>
                        ) : (
                          'Check'
                        )}
                      </button>
                    )}
                  </div>

                  {isTimed && (
                    <div style={{ height: 5, background: 'var(--fb-surface-subtle)', borderRadius: 3, overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${pct}%`,
                          background: pct >= 100 ? 'var(--fb-success)' : 'var(--fb-accent)',
                          transition: 'width 250ms ease',
                        }}
                      />
                    </div>
                  )}

                  {showShortConfirm && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 4, borderTop: '1px solid var(--fb-border)', fontSize: 11.5 }}>
                      <span style={{ color: 'var(--fb-warning-text)', fontWeight: 650 }}>
                        Under 1m ({pendingConfirmShortStop.elapsedSeconds}s) — keep?
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" onClick={() => void discardCurrent()} style={{ border: 'none', background: 'transparent', color: 'var(--fb-danger-text)', fontWeight: 700, cursor: 'pointer' }}>
                          Discard
                        </button>
                        <button type="button" onClick={() => void handleStop(true)} style={{ border: 'none', background: 'var(--fb-accent)', color: 'var(--fb-accent-on)', padding: '3px 8px', borderRadius: 6, fontWeight: 700, cursor: 'pointer' }}>
                          Save
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {habits.length > 3 && (
              <button
                type="button"
                onClick={onOpenWorkspace}
                style={{
                  alignSelf: 'flex-start',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--fb-accent-text)',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                +{habits.length - 3} more habits · Open full Hitlist →
              </button>
            )}
          </div>
        )}
      </div>

      {/* Undo Discard Toast */}
      {discardedToast && (
        <div className="hitlist-toast" role="status">
          <span>Discarded {discardedToast.durationSeconds}s tap</span>
          <button
            type="button"
            onClick={() => void handleKeepDiscarded()}
            style={{ border: 'none', background: 'var(--fb-accent)', color: 'var(--fb-accent-on)', padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
          >
            Keep anyway
          </button>
          <button
            type="button"
            onClick={dismissDiscardedToast}
            style={{ border: 'none', background: 'transparent', color: 'var(--fb-text-muted)', fontSize: 16, cursor: 'pointer' }}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}
    </>
  );
};

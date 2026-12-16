import React, { useState } from 'react';
import { Habit, HabitLog, HabitSession } from '../../../types/database.types';
import {
  deleteHabitSession,
  formatDuration,
  formatDurationShort,
  formatTimeAmPm,
} from '../../../services/habitService';
import { FocusPacerPreset } from './hitlistTypes';
import { ActiveTimerState } from './useActiveTimerController';
import { SessionEditorModal } from './SessionEditorModal';
import {
  CheckIcon,
  CheckSquareIcon,
  FlameIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  StopIcon,
  StopwatchIcon,
  TargetIcon,
  TrashIcon,
} from '../icons/HabitsIcons';

export function formatTimerClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

interface TodayFocusRailProps {
  userId: string;
  todayKey: string;
  habits: Habit[];
  todayLogs: Record<string, HabitLog>;
  todaySessions: Record<string, HabitSession[]>;
  streaksMap: Record<string, number>;
  focusedHabitId: string;
  onSelectHabit: (habitId: string) => void;
  onEditHabit: (habit: Habit) => void;
  onToggleChecklist: (habitId: string) => void;
  activeTimer: ActiveTimerState | null;
  liveElapsedSeconds: number;
  pacerPreset: FocusPacerPreset;
  onChangePacer: (habitId: string, preset: FocusPacerPreset) => void;
  sessionNote: string;
  onChangeSessionNote: (note: string) => void;
  isStartingHabitId: string | null;
  isStoppingHabitId: string | null;
  pendingConfirmShortStop: { habitId: string; elapsedSeconds: number } | null;
  timerError: string | null;
  onStartTimer: (habitId: string) => void;
  onPauseTimer: () => void;
  onResumeTimer: () => void;
  onStopTimer: (forceSave?: boolean) => void;
  onDiscardCurrent: () => void;
  onSessionsMutated: () => void;
}

const PACER_OPTIONS: Array<{ label: string; value: FocusPacerPreset }> = [
  { label: 'Open', value: null },
  { label: '25m', value: 25 },
  { label: '45m', value: 45 },
  { label: '90m', value: 90 },
];

export const TodayFocusRail: React.FC<TodayFocusRailProps> = ({
  userId,
  todayKey,
  habits,
  todayLogs,
  todaySessions,
  streaksMap,
  focusedHabitId,
  onSelectHabit,
  onEditHabit,
  onToggleChecklist,
  activeTimer,
  liveElapsedSeconds,
  pacerPreset,
  onChangePacer,
  sessionNote,
  onChangeSessionNote,
  isStartingHabitId,
  isStoppingHabitId,
  pendingConfirmShortStop,
  timerError,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onStopTimer,
  onDiscardCurrent,
  onSessionsMutated,
}) => {
  const [expandedSessionsHabitId, setExpandedSessionsHabitId] = useState<string | null>(null);
  const [manualEditorHabit, setManualEditorHabit] = useState<Habit | null>(null);
  const [editingSession, setEditingSession] = useState<HabitSession | null>(null);

  return (
    <aside className="hitlist-left-rail" aria-label="Today's Focus & Habit Controls">
      {habits.map((habit) => {
        const isTimed = habit.type === 'DURATION';
        const isFocused = habit.id === focusedHabitId;
        const log = todayLogs[habit.id];
        const sessions = todaySessions[habit.id] || [];
        const loggedDuration = sessions.reduce((acc, s) => acc + s.duration_seconds, 0);
        const targetDuration = habit.target_duration_seconds || 0;
        const streakDays = streaksMap[habit.id] || 0;

        const isThisActive = activeTimer?.habitId === habit.id;
        const liveSec = isThisActive ? liveElapsedSeconds : 0;
        const isTargetReached = isTimed
          ? targetDuration > 0 && loggedDuration >= targetDuration
          : Boolean(log?.is_completed);

        const pacerSeconds = pacerPreset ? pacerPreset * 60 : null;
        const isOvertimePacer =
          isThisActive && pacerSeconds !== null && liveSec >= pacerSeconds;

        const showShortConfirm = pendingConfirmShortStop?.habitId === habit.id;
        const showAllToday = expandedSessionsHabitId === habit.id;
        const visibleSessions = showAllToday ? sessions : sessions.slice(0, 3);

        return (
          <div
            key={habit.id}
            className="hd-card"
            onClick={() => onSelectHabit(habit.id)}
            style={{
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              cursor: 'pointer',
              border: isFocused
                ? '1.5px solid var(--fb-accent)'
                : isTargetReached
                ? '1.5px solid var(--fb-success-border)'
                : '1px solid var(--fb-border)',
              backgroundColor: isTargetReached ? 'var(--fb-success-soft)' : 'var(--fb-surface)',
              transition: 'border-color 160ms ease',
            }}
          >
            {/* Card Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span style={{ color: 'var(--fb-accent-text)', display: 'inline-flex', alignItems: 'center' }}>
                  {isTimed ? <StopwatchIcon size={18} /> : <CheckSquareIcon size={18} />}
                </span>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 750, color: 'var(--fb-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {habit.name}
                  </h3>
                  <p style={{ margin: '1px 0 0', fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                    {isTimed ? `Goal: ${formatDuration(targetDuration)}` : 'Daily checklist'}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span
                  className="hitlist-num"
                  style={{
                    padding: '3px 9px',
                    borderRadius: 999,
                    fontSize: 11.5,
                    fontWeight: 750,
                    background: streakDays > 0 ? 'var(--fb-streak-soft)' : 'var(--fb-surface-subtle)',
                    color: streakDays > 0 ? 'var(--fb-streak)' : 'var(--fb-text-muted)',
                    border: streakDays > 0 ? '1px solid var(--fb-accent-soft-border)' : '1px solid var(--fb-border)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <FlameIcon size={13} />
                  {streakDays}d
                </span>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditHabit(habit);
                  }}
                  title="Edit Habit"
                  aria-label="Edit Habit"
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: 4,
                    color: 'var(--fb-text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  <PencilIcon size={15} />
                </button>
              </div>
            </div>

            {!isTimed ? (
              /* Checklist Toggle */
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleChecklist(habit.id);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: isTargetReached ? 'var(--fb-success-soft)' : 'var(--fb-surface-2)',
                  border: isTargetReached
                    ? '1px solid var(--fb-success-border)'
                    : '1px solid var(--fb-border)',
                }}
              >
                <div
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 6,
                    border: isTargetReached
                      ? '2px solid var(--fb-success)'
                      : '2px solid var(--fb-border-strong)',
                    background: isTargetReached ? 'var(--fb-success)' : 'var(--fb-surface)',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 13,
                    fontWeight: 800,
                  }}
                >
                  {isTargetReached ? <CheckIcon size={13} /> : null}
                </div>
                <span
                  style={{
                    fontSize: 13.5,
                    fontWeight: 650,
                    color: isTargetReached ? 'var(--fb-success-text)' : 'var(--fb-text-secondary)',
                    textDecoration: isTargetReached ? 'line-through' : 'none',
                  }}
                >
                  {isTargetReached ? 'Completed today' : 'Tap to complete today'}
                </span>
              </div>
            ) : (
              /* Timed Focus Console */
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: 11 }}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Today's Total Bar (tabular-nums & no mid-value wrap) */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                    <div className="hitlist-num" style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
                      <span style={{ fontSize: 16.5, fontWeight: 800, color: isTargetReached ? 'var(--fb-success-text)' : 'var(--fb-text)' }}>
                        {formatDuration(loggedDuration)}
                      </span>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fb-text-muted)' }}>
                        / {formatDuration(targetDuration)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingSession(null);
                        setManualEditorHabit(habit);
                      }}
                      style={{
                        padding: '3px 9px',
                        borderRadius: 999,
                        border: '1px solid var(--fb-border)',
                        background: 'var(--fb-surface-2)',
                        color: 'var(--fb-accent-text)',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      + Log Time
                    </button>
                  </div>

                  <div style={{ height: 6, background: 'var(--fb-surface-subtle)', borderRadius: 3, overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.min(100, targetDuration > 0 ? (loggedDuration / targetDuration) * 100 : 0)}%`,
                        background: isTargetReached ? 'var(--fb-success)' : 'var(--fb-accent)',
                        borderRadius: 3,
                        transition: 'width 250ms ease',
                      }}
                    />
                  </div>
                </div>

                {/* Focus Block Pacer + Live Clock Card */}
                <div
                  style={{
                    background: 'var(--fb-surface-2)',
                    borderRadius: 14,
                    padding: '14px 12px',
                    border: isThisActive
                      ? activeTimer?.status === 'running'
                        ? '1.5px solid var(--fb-accent)'
                        : '1.5px solid var(--fb-warning)'
                      : '1px solid var(--fb-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 9,
                  }}
                >
                  {/* Pacer Presets */}
                  <div className="hitlist-pacer-row" aria-label="Focus block pacer presets">
                    {PACER_OPTIONS.map((opt) => {
                      const selected =
                        (isThisActive ? pacerPreset : null) === opt.value ||
                        (!isThisActive && opt.value === pacerPreset);
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          className={`hitlist-pacer-chip${selected ? ' hitlist-pacer-chip--active' : ''}`}
                          onClick={() => onChangePacer(habit.id, opt.value)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Status Pill */}
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 750,
                      letterSpacing: '0.04em',
                      color: isOvertimePacer
                        ? 'var(--fb-success-text)'
                        : isThisActive && activeTimer?.status === 'paused'
                        ? 'var(--fb-warning-text)'
                        : 'var(--fb-accent-text)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {isThisActive ? (
                      isOvertimePacer && pacerSeconds ? (
                        <>
                          <TargetIcon size={13} />
                          <span>
                            {pacerPreset}M BLOCK DONE · +{formatTimerClock(liveSec - pacerSeconds)}
                          </span>
                        </>
                      ) : activeTimer?.status === 'running' ? (
                        <>
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              backgroundColor: 'var(--fb-accent)',
                            }}
                          />
                          <span>{pacerPreset ? `${pacerPreset}M PACER ACTIVE` : 'SESSION RUNNING'}</span>
                        </>
                      ) : (
                        <>
                          <PauseIcon size={11} />
                          <span>PAUSED</span>
                        </>
                      )
                    ) : (
                      'FOCUS TIMER READY'
                    )}
                  </span>

                  {/* Clock */}
                  <div className="hitlist-num" style={{ fontSize: 32, fontWeight: 800, color: isThisActive ? 'var(--fb-text)' : 'var(--fb-text-secondary)', lineHeight: 1.05 }}>
                    {formatTimerClock(liveSec)}
                  </div>

                  {/* Optional Note/Tag Input */}
                  <input
                    type="text"
                    maxLength={80}
                    value={isThisActive ? sessionNote : ''}
                    onChange={(e) => onChangeSessionNote(e.target.value)}
                    disabled={!isThisActive}
                    placeholder={
                      isThisActive
                        ? 'Session tag (e.g., DSA, Mock Test)...'
                        : 'Start timer to add session tag...'
                    }
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '7px 10px',
                      borderRadius: 9,
                      border: '1px solid var(--fb-border)',
                      background: 'var(--fb-input-bg)',
                      color: 'var(--fb-text)',
                      fontSize: 12.5,
                      opacity: isThisActive ? 1 : 0.65,
                    }}
                  />

                  {/* Action Controls OR Short-Stop Confirm */}
                  {showShortConfirm ? (
                    <div
                      style={{
                        width: '100%',
                        padding: '10px',
                        borderRadius: 10,
                        background: 'var(--fb-warning-bg)',
                        border: '1px solid var(--fb-warning-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        textAlign: 'center',
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-warning-text)' }}>
                        Session under 1 min ({pendingConfirmShortStop.elapsedSeconds}s). Keep it?
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          onClick={onDiscardCurrent}
                          style={{
                            flex: 1,
                            padding: '7px',
                            borderRadius: 8,
                            border: '1px solid var(--fb-danger-border)',
                            background: 'var(--fb-danger-bg)',
                            color: 'var(--fb-danger-text)',
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Discard
                        </button>
                        <button
                          type="button"
                          onClick={() => onStopTimer(true)}
                          style={{
                            flex: 1,
                            padding: '7px',
                            borderRadius: 8,
                            border: 'none',
                            background: 'var(--fb-accent)',
                            color: 'var(--fb-accent-on)',
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Save {pendingConfirmShortStop.elapsedSeconds}s
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                      {!isThisActive ? (
                        <button
                          type="button"
                          disabled={Boolean(isStartingHabitId || isStoppingHabitId)}
                          onClick={() => {
                            onSelectHabit(habit.id);
                            onStartTimer(habit.id);
                          }}
                          style={{
                            flex: 1,
                            padding: '10px 14px',
                            borderRadius: 11,
                            border: 'none',
                            background: 'var(--fb-accent)',
                            color: 'var(--fb-accent-on)',
                            fontSize: 13,
                            fontWeight: 750,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6,
                          }}
                        >
                          <PlayIcon size={13} />
                          <span>Start Session</span>
                        </button>
                      ) : (
                        <>
                          {activeTimer?.status === 'running' ? (
                            <button
                              type="button"
                              onClick={onPauseTimer}
                              style={{
                                flex: 1,
                                padding: '10px 12px',
                                borderRadius: 11,
                                border: '1px solid var(--fb-border-strong)',
                                background: 'var(--fb-surface)',
                                color: 'var(--fb-text)',
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                              }}
                            >
                              <PauseIcon size={13} />
                              <span>Pause</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={onResumeTimer}
                              style={{
                                flex: 1,
                                padding: '10px 12px',
                                borderRadius: 11,
                                border: 'none',
                                background: 'var(--fb-accent)',
                                color: 'var(--fb-accent-on)',
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                              }}
                            >
                              <PlayIcon size={13} />
                              <span>Resume</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isStoppingHabitId === habit.id}
                            onClick={() => onStopTimer(false)}
                            style={{
                              padding: '10px 18px',
                              borderRadius: 11,
                              border: 'none',
                              background: 'var(--fb-danger)',
                              color: '#FFFFFF',
                              fontSize: 13,
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6,
                            }}
                          >
                            {isStoppingHabitId === habit.id ? (
                              <span>Saving...</span>
                            ) : (
                              <>
                                <StopIcon size={12} />
                                <span>Stop</span>
                              </>
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {isThisActive && timerError && (
                    <div style={{ fontSize: 12, color: 'var(--fb-danger-text)', textAlign: 'center' }}>
                      {timerError}
                    </div>
                  )}
                </div>

                {/* Compact Today's Sessions List (only rendered when > 0 sessions, with Edit/Delete) */}
                {sessions.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 11, fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
                        Today&apos;s Sessions ({sessions.length})
                      </span>
                    </div>

                    {visibleSessions.map((s, idx) => (
                      <div
                        key={s.id || idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '7px 10px',
                          borderRadius: 9,
                          background: 'var(--fb-surface-2)',
                          border: '1px solid var(--fb-border)',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span className="hitlist-num" style={{ fontSize: 12, fontWeight: 750, color: 'var(--fb-text)' }}>
                              {formatDurationShort(s.duration_seconds) === '0m'
                                ? `${s.duration_seconds}s`
                                : formatDurationShort(s.duration_seconds)}
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--fb-text-secondary)' }}>
                              {formatTimeAmPm(s.started_at)}
                            </span>
                          </div>
                          {s.note && (
                            <div style={{ fontSize: 11, color: 'var(--fb-accent-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {s.note}
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSession(s);
                              setManualEditorHabit(habit);
                            }}
                            title="Edit session"
                            aria-label="Edit session"
                            style={{ border: 'none', background: 'transparent', color: 'var(--fb-text-secondary)', cursor: 'pointer', padding: '4px 5px', display: 'inline-flex', alignItems: 'center' }}
                          >
                            <PencilIcon size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteHabitSession({
                                userId,
                                habit,
                                sessionId: s.id,
                                dateStr: todayKey,
                              });
                              onSessionsMutated();
                            }}
                            title="Delete session"
                            aria-label="Delete session"
                            style={{ border: 'none', background: 'transparent', color: 'var(--fb-danger-text)', cursor: 'pointer', padding: '4px 5px', display: 'inline-flex', alignItems: 'center' }}
                          >
                            <TrashIcon size={13} />
                          </button>
                        </div>
                      </div>
                    ))}

                    {sessions.length > 3 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSessionsHabitId(showAllToday ? null : habit.id)
                        }
                        style={{
                          alignSelf: 'center',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--fb-accent-text)',
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {showAllToday ? 'Collapse' : `Show all ${sessions.length} today`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Manual Log / Edit Modal for Today */}
      {manualEditorHabit && (
        <SessionEditorModal
          isOpen={Boolean(manualEditorHabit)}
          onClose={() => {
            setManualEditorHabit(null);
            setEditingSession(null);
          }}
          userId={userId}
          habit={manualEditorHabit}
          dateStr={todayKey}
          editingSession={editingSession}
          onSaved={() => onSessionsMutated()}
        />
      )}
    </aside>
  );
};

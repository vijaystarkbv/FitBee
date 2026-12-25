import React, { useEffect, useState } from 'react';
import { Habit, HabitSession } from '../../../types/database.types';
import {
  deleteChecklistHabitLog,
  deleteHabitSession,
  formatDuration,
  formatDurationShort,
  formatTimeAmPm,
  toggleChecklistHabit,
} from '../../../services/habitService';
import { DayAnalyticsCell } from './hitlistTypes';
import { SessionEditorModal } from './SessionEditorModal';
import { CheckIcon, PencilIcon, TrashIcon } from '../icons/HabitsIcons';

interface DayInspectorPanelProps {
  userId: string;
  habit: Habit;
  dayCell: DayAnalyticsCell | null;
  liveTodayBonusSeconds?: number;
  onMutated: () => void;
}

function getMinuteOfDay(iso: string): number {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 0;
  return d.getHours() * 60 + d.getMinutes();
}

export const DayInspectorPanel: React.FC<DayInspectorPanelProps> = ({
  userId,
  habit,
  dayCell,
  liveTodayBonusSeconds = 0,
  onMutated,
}) => {
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<HabitSession | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setShowAllSessions(false);
  }, [dayCell?.dateStr, habit.id]);

  if (!dayCell) {
    return (
      <div className="hd-card" style={{ padding: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>
        Select a day on the calendar to inspect sessions.
      </div>
    );
  }

  const isTimed = habit.type === 'DURATION';
  const effectiveActual =
    dayCell.isToday && isTimed && liveTodayBonusSeconds > 0
      ? dayCell.actualSeconds + liveTodayBonusSeconds
      : dayCell.actualSeconds;
  const pct =
    dayCell.targetSeconds > 0
      ? Math.round((effectiveActual / dayCell.targetSeconds) * 100)
      : 0;
  const isCompleted = isTimed
    ? effectiveActual >= dayCell.targetSeconds
    : dayCell.isCompleted;

  const formattedDate = dayCell.date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const handleToggleChecklistDay = async () => {
    setBusyId('checklist');
    try {
      await toggleChecklistHabit(userId, habit.id, dayCell.dateStr, !dayCell.isCompleted);
      onMutated();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteChecklistDay = async () => {
    setBusyId('checklist-del');
    try {
      await deleteChecklistHabitLog(userId, habit.id, dayCell.dateStr);
      onMutated();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSession = async (session: HabitSession) => {
    setBusyId(session.id);
    try {
      await deleteHabitSession({
        userId,
        habit,
        sessionId: session.id,
        dateStr: dayCell.dateStr,
      });
      onMutated();
    } finally {
      setBusyId(null);
    }
  };

  const sessions = dayCell.sessions;
  const visibleSessions = showAllSessions ? sessions : sessions.slice(0, 4);
  const hiddenCount = Math.max(0, sessions.length - 4);

  return (
    <div
      className="hd-card"
      style={{
        padding: '16px 16px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <span style={{ fontSize: 11, fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
            Day Inspector
          </span>
          <h3 style={{ margin: '2px 0 0', fontSize: 15.5, fontWeight: 750, color: 'var(--fb-text)', whiteSpace: 'nowrap' }}>
            {formattedDate}
          </h3>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <span
            className="hitlist-num"
            style={{
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 11.5,
              fontWeight: 750,
              background: isCompleted
                ? 'var(--fb-success-soft)'
                : pct > 0
                ? 'var(--fb-accent-soft)'
                : 'var(--fb-surface-subtle)',
              color: isCompleted
                ? 'var(--fb-success-text)'
                : pct > 0
                ? 'var(--fb-accent-text)'
                : 'var(--fb-text-muted)',
              border: isCompleted
                ? '1px solid var(--fb-success-border)'
                : '1px solid var(--fb-border)',
            }}
          >
            {isTimed ? (
              dayCell.isPaused ? 'Paused' : `${pct}% of goal`
            ) : isCompleted ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <CheckIcon size={12} />
                Done
              </span>
            ) : dayCell.isPaused ? (
              'Paused'
            ) : (
              'Missed'
            )}
          </span>

          {!isTimed && dayCell.log && (
            <button
              type="button"
              disabled={busyId === 'checklist-del'}
              aria-label="Remove checklist log for this day"
              title="Remove accidental log"
              onClick={handleDeleteChecklistDay}
              style={{
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-surface-2)',
                color: 'var(--fb-danger-text)',
                borderRadius: 8,
                padding: '4px 7px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <TrashIcon size={12} />
            </button>
          )}

          {isTimed && !dayCell.isFuture && (
            <button
              type="button"
              onClick={() => {
                setEditingSession(null);
                setEditorOpen(true);
              }}
              style={{
                padding: '5px 10px',
                borderRadius: 999,
                border: '1px solid var(--fb-accent-soft-border)',
                background: 'var(--fb-accent-soft)',
                color: 'var(--fb-accent-text)',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              + Log Time
            </button>
          )}
        </div>
      </div>

      {isTimed ? (
        <>
          {/* Summary Bar + 24h Visual Day-Strip */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span className="hitlist-num" style={{ fontSize: 15, fontWeight: 800, color: 'var(--fb-text)' }}>
                {formatDuration(effectiveActual)}{' '}
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fb-text-muted)' }}>
                  / {formatDuration(dayCell.targetSeconds)}
                </span>
              </span>
              <span style={{ fontSize: 11.5, fontWeight: 650, color: 'var(--fb-text-secondary)' }}>
                {sessions.length} session{sessions.length === 1 ? '' : 's'}
              </span>
            </div>

            {/* 24h Day-Strip */}
            <div>
              <div className="hitlist-day-strip-track" title="24-hour distribution of sessions">
                {sessions.map((s) => {
                  const startMin = getMinuteOfDay(s.started_at);
                  const durMin = Math.max(2, Math.round(s.duration_seconds / 60));
                  const leftPct = Math.min(99, (startMin / 1440) * 100);
                  const widthPct = Math.min(100 - leftPct, Math.max(0.7, (durMin / 1440) * 100));
                  return (
                    <div
                      key={s.id}
                      className="hitlist-day-strip-seg"
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${formatTimeAmPm(s.started_at)} – ${formatTimeAmPm(s.ended_at)} (${formatDurationShort(s.duration_seconds)})`}
                    />
                  );
                })}
              </div>
              <div className="hitlist-day-strip-hours">
                <span>12 AM</span>
                <span>6 AM</span>
                <span>12 PM</span>
                <span>6 PM</span>
                <span>12 AM</span>
              </div>
            </div>
          </div>

          {/* Session Ledger (Collapsible for 8-12 session days) */}
          {sessions.length === 0 ? (
            <div
              style={{
                padding: '16px 12px',
                borderRadius: 12,
                border: '1px dashed var(--fb-border-strong)',
                background: 'var(--fb-surface-2)',
                textAlign: 'center',
                fontSize: 12.5,
                color: 'var(--fb-text-muted)',
              }}
            >
              No sessions logged on this day. Use <strong>+ Log Time</strong> above if you worked offline.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {visibleSessions.map((s, idx) => (
                <div
                  key={s.id || idx}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--fb-surface-2)',
                    border: '1px solid var(--fb-border)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="hitlist-num" style={{ fontSize: 12.5, fontWeight: 750, color: 'var(--fb-text)' }}>
                        {formatDurationShort(s.duration_seconds) === '0m'
                          ? `${s.duration_seconds}s`
                          : formatDurationShort(s.duration_seconds)}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--fb-text-secondary)' }}>
                        {formatTimeAmPm(s.started_at)} – {formatTimeAmPm(s.ended_at)}
                      </span>
                    </div>
                    {s.note && (
                      <div style={{ fontSize: 11.5, color: 'var(--fb-accent-text)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.note}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => {
                        setEditingSession(s);
                        setEditorOpen(true);
                      }}
                      title="Edit session"
                      aria-label="Edit session"
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--fb-text-secondary)',
                        cursor: 'pointer',
                        padding: '5px',
                        borderRadius: 6,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <PencilIcon size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => void handleDeleteSession(s)}
                      title="Delete session"
                      aria-label="Delete session"
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--fb-danger-text)',
                        cursor: 'pointer',
                        padding: '5px',
                        borderRadius: 6,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>
              ))}

              {hiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllSessions((p) => !p)}
                  style={{
                    alignSelf: 'center',
                    padding: '5px 12px',
                    borderRadius: 999,
                    border: '1px solid var(--fb-border)',
                    background: 'var(--fb-surface)',
                    color: 'var(--fb-text-secondary)',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    marginTop: 2,
                  }}
                >
                  {showAllSessions ? 'Show fewer sessions' : `Show all ${sessions.length} sessions (+${hiddenCount})`}
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        /* Checklist Backfill Control */
        <div
          style={{
            padding: '14px',
            borderRadius: 12,
            background: 'var(--fb-surface-2)',
            border: '1px solid var(--fb-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>
              {isCompleted ? 'Habit completed on this day' : 'Not marked completed'}
            </div>
            {dayCell.log?.completed_at && isCompleted && (
              <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)', marginTop: 2 }}>
                Logged at {formatTimeAmPm(dayCell.log.completed_at)}
              </div>
            )}
          </div>

          {!dayCell.isFuture && (
            <button
              type="button"
              disabled={busyId === 'checklist'}
              onClick={handleToggleChecklistDay}
              style={{
                padding: '8px 14px',
                borderRadius: 10,
                border: '1px solid var(--fb-border-strong)',
                background: isCompleted ? 'var(--fb-surface)' : 'var(--fb-accent)',
                color: isCompleted ? 'var(--fb-text)' : 'var(--fb-accent-on)',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {isCompleted ? 'Mark Incomplete' : 'Mark Complete'}
            </button>
          )}
        </div>
      )}

      {/* Manual Log / Edit Session Modal */}
      {isTimed && (
        <SessionEditorModal
          isOpen={editorOpen}
          onClose={() => setEditorOpen(false)}
          userId={userId}
          habit={habit}
          dateStr={dayCell.dateStr}
          editingSession={editingSession}
          onSaved={() => onMutated()}
        />
      )}
    </div>
  );
};

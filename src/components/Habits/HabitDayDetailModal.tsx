import React from 'react';
import { Habit, HabitLog, HabitSession } from '../../types/database.types';
import { formatDuration, formatTimeAmPm } from '../../services/habitService';
import { PortalModal } from '../common/PortalModal';

interface HabitDayDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  date: Date;
  habit: Habit;
  log: HabitLog | null;
  sessions: HabitSession[];
}

export const HabitDayDetailModal: React.FC<HabitDayDetailModalProps> = ({
  isOpen,
  onClose,
  date,
  habit,
  log,
  sessions,
}) => {
  if (!isOpen) return null;

  const formattedDate = date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const isTimed = habit.type === 'DURATION';
  const targetSeconds = log?.target_duration_seconds ?? habit.target_duration_seconds ?? 0;
  const actualSeconds = log?.actual_duration_seconds ?? sessions.reduce((acc, s) => acc + s.duration_seconds, 0);

  const isCompleted = isTimed ? (targetSeconds > 0 && actualSeconds >= targetSeconds) : Boolean(log?.is_completed);

  return (
    <PortalModal isOpen={isOpen} onClose={onClose} ariaLabel="Habit History Log" zIndex={1250} align="center">
      <div
        id="habit-day-detail-modal"
        style={{
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 20,
          padding: '24px 22px',
          maxWidth: 440,
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          boxShadow: 'var(--fb-shadow-lg)',
          border: '1px solid var(--fb-border)',
          position: 'relative',
          fontFamily: "'Inter', sans-serif",
          boxSizing: 'border-box',
          animation: 'scaleIn 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 }}>
          <div>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Habit History Log
            </span>
            <h3 style={{ fontSize: 18, fontWeight: 750, color: 'var(--fb-text)', margin: '2px 0 0' }}>
              {formattedDate}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              fontSize: 24,
              color: 'var(--fb-text-muted)',
              cursor: 'pointer',
              padding: 4,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>

        {/* Habit Card Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 14px',
            borderRadius: 14,
            backgroundColor: 'var(--fb-surface-2)',
            border: '1px solid var(--fb-border)',
            marginBottom: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 18, color: 'var(--fb-accent-text)' }}>{isTimed ? '⏱️' : '✓'}</span>
            <div>
              <h4 style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                {habit.name}
              </h4>
              <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                {isTimed ? `Daily target: ${formatDuration(targetSeconds)}` : 'Checklist task'}
              </p>
            </div>
          </div>

          <div
            style={{
              padding: '4px 10px',
              borderRadius: 999,
              backgroundColor: isCompleted ? 'var(--fb-success-soft)' : 'var(--fb-danger-soft)',
              color: isCompleted ? 'var(--fb-success-text)' : 'var(--fb-danger-text)',
              border: isCompleted ? '1px solid var(--fb-success-border)' : '1px solid var(--fb-danger-border)',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            {isCompleted ? '✓ Target completed' : 'Target not reached'}
          </div>
        </div>

        {/* Timed Habit Sessions */}
        {isTimed ? (
          <div>
            <h4 style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)', margin: '0 0 10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Logged Sessions ({sessions.length})
            </h4>

            {sessions.length === 0 ? (
              <div style={{ padding: '18px', textAlign: 'center', backgroundColor: 'var(--fb-surface-2)', border: '1px dashed var(--fb-border)', borderRadius: 12, color: 'var(--fb-text-muted)', fontSize: 13 }}>
                No timer sessions recorded on this day.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 220, overflowY: 'auto', marginBottom: 14, paddingRight: 2 }}>
                {sessions.map((s, i) => (
                  <div
                    key={s.id || i}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      backgroundColor: 'var(--fb-surface-2)',
                      borderRadius: 12,
                      border: '1px solid var(--fb-border)',
                    }}
                  >
                    <div>
                      <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--fb-text)' }}>
                        Session {s.session_index || i + 1}
                      </span>
                      <p style={{ fontSize: 11, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                        {formatTimeAmPm(s.started_at)} – {formatTimeAmPm(s.ended_at)}
                      </p>
                    </div>

                    <div
                      style={{
                        backgroundColor: 'var(--fb-surface-subtle)',
                        padding: '3px 9px',
                        borderRadius: 8,
                        fontSize: 12,
                        fontWeight: 700,
                        color: 'var(--fb-text)',
                      }}
                    >
                      {formatDuration(s.duration_seconds)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Total Duration Summary */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: 12,
                borderTop: '1px solid var(--fb-border)',
                marginTop: 6,
              }}
            >
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)' }}>
                Total Actual Time
              </span>
              <span style={{ fontSize: 15, fontWeight: 800, color: isCompleted ? 'var(--fb-success-text)' : 'var(--fb-accent-text)' }}>
                {formatDuration(actualSeconds)} / {formatDuration(targetSeconds)}
              </span>
            </div>
          </div>
        ) : (
          /* Checklist Habit Detail */
          <div style={{ padding: '14px', backgroundColor: 'var(--fb-surface-2)', borderRadius: 12, border: '1px solid var(--fb-border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--fb-text)' }}>
                Daily Status
              </span>
              <span style={{ fontSize: 14, fontWeight: 750, color: isCompleted ? 'var(--fb-success-text)' : 'var(--fb-text-muted)' }}>
                {isCompleted ? '✓ Completed' : 'Incomplete'}
              </span>
            </div>
            {log?.completed_at && (
              <p style={{ fontSize: 11, color: 'var(--fb-text-secondary)', margin: '6px 0 0' }}>
                Marked completed at {formatTimeAmPm(log.completed_at)}
              </p>
            )}
          </div>
        )}

        {/* Close Button */}
        <div style={{ marginTop: 18 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              width: '100%',
              padding: '12px',
              borderRadius: 12,
              border: 'none',
              backgroundColor: 'var(--fb-accent)',
              color: 'var(--fb-accent-on)',
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: 'var(--fb-shadow-sm)',
              transition: 'all 150ms ease',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </PortalModal>
  );
};

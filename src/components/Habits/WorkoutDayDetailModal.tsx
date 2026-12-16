import React from 'react';
import { WorkoutDayStatus } from '../../services/workoutHistoryService';
import { PortalModal } from '../common/PortalModal';

interface WorkoutDayDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  date: Date;
  status: WorkoutDayStatus;
  isPlanned: boolean;
  plannedDayName?: string;
  log: any | null;
  isPartiallyCompleted?: boolean;
  completedCount?: number;
  totalCount?: number;
}

export const WorkoutDayDetailModal: React.FC<WorkoutDayDetailModalProps> = ({
  isOpen,
  onClose,
  date,
  status,
  isPlanned,
  plannedDayName,
  log,
  isPartiallyCompleted,
  completedCount,
  totalCount,
}) => {
  if (!isOpen) return null;

  const formattedDate = date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const isExtra = status === 'EXTRA';
  const isCompleted = status === 'COMPLETED';
  const isMissed = status === 'MISSED';
  const isPending = status === 'PENDING';
  const isUpcoming = status === 'UPCOMING';
  const isRest = status === 'REST';

  // Extract exercises from log sets
  const exercisesMap: Record<
    string,
    {
      name: string;
      weight?: number;
      sets: Array<{ weight?: number; reps?: number; seconds?: number }>;
    }
  > = {};

  if (log && log.workout_log_sets) {
    log.workout_log_sets.forEach((s: any) => {
      const name = s.exercise_name || 'Exercise';
      if (!exercisesMap[name]) {
        exercisesMap[name] = { name, sets: [] };
      }
      exercisesMap[name].sets.push({
        weight: Number(s.weight_kg) || undefined,
        reps: s.reps_completed != null ? Number(s.reps_completed) : undefined,
        seconds: s.duration_seconds != null ? Number(s.duration_seconds) : undefined,
      });
    });
  }

  const exerciseList = Object.values(exercisesMap);

  // Status badge details
  const getBadge = () => {
    switch (status) {
      case 'COMPLETED':
        if (isPartiallyCompleted && completedCount && totalCount) {
          return {
            label: `Completed (${completedCount}/${totalCount} - Partially Done)`,
            color: 'var(--fb-success-text)',
            bg: 'var(--fb-success-soft)',
            border: 'var(--fb-success-border)',
          };
        }
        return { label: 'Completed Workout', color: 'var(--fb-success-text)', bg: 'var(--fb-success-soft)', border: 'var(--fb-success-border)' };
      case 'EXTRA':
        return { label: 'Extra Workout', color: 'var(--fb-info)', bg: 'var(--fb-info-soft)', border: 'var(--fb-info-border)' };
      case 'PENDING':
        return { label: 'Pending Today', color: 'var(--fb-warning)', bg: 'var(--fb-warning-soft)', border: 'var(--fb-warning-border)' };
      case 'UPCOMING':
        return { label: 'Upcoming Scheduled', color: 'var(--fb-info)', bg: 'var(--fb-info-soft)', border: 'var(--fb-info-border)' };
      case 'MISSED':
        return { label: 'Missed Workout', color: 'var(--fb-danger-text)', bg: 'var(--fb-danger-soft)', border: 'var(--fb-danger-border)' };
      case 'NONE':
        return { label: 'No Schedule', color: 'var(--fb-text-secondary)', bg: 'var(--fb-surface-2)', border: 'var(--fb-border)' };
      case 'REST':
      default:
        return { label: 'Rest Day', color: 'var(--fb-text-secondary)', bg: 'var(--fb-surface-subtle)', border: 'var(--fb-border)' };
    }
  };

  const badge = getBadge();
  const workoutTitle =
    log?.day_name ||
    (isPlanned
      ? plannedDayName || 'Planned Workout'
      : isExtra
      ? 'Extra Workout'
      : status === 'NONE'
      ? 'No Routine Scheduled'
      : 'Rest Day');

  return (
    <PortalModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="workout-day-modal-title"
      zIndex={1250}
      align="center"
    >
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 20,
          padding: '26px 22px',
          width: '100%',
          maxWidth: 420,
          border: '1px solid var(--fb-border)',
          boxShadow: 'var(--fb-shadow-lg)',
          maxHeight: '85vh',
          overflowY: 'auto',
          animation: 'slideUp 220ms cubic-bezier(0.4, 0, 0.2, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header: Date + Status Badge + Close */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 12 }}>
          <div>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
              {formattedDate}
            </span>
            <h2 id="workout-day-modal-title" style={{ fontSize: 20, fontWeight: 750, color: 'var(--fb-text)', margin: '2px 0 0' }}>
              {workoutTitle}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              backgroundColor: 'var(--fb-surface-2)',
              border: '1px solid var(--fb-border)',
              color: 'var(--fb-text-secondary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              fontSize: 16,
              transition: 'background-color 150ms',
            }}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        {/* Status Badge */}
        <div style={{ marginBottom: 18 }}>
          <span
            style={{
              display: 'inline-block',
              padding: '4px 10px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              color: badge.color,
              backgroundColor: badge.bg,
              border: `1px solid ${badge.border}`,
            }}
          >
            {badge.label}
          </span>
        </div>

        {/* Workout Content */}
        {(isCompleted || isExtra) && (
          <div>
            {exerciseList.length === 0 ? (
              <div
                style={{
                  backgroundColor: 'var(--fb-surface-2)',
                  borderRadius: 14,
                  padding: '20px 16px',
                  textAlign: 'center',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 13,
                  border: '1px dashed var(--fb-border-strong)',
                }}
              >
                Workout marked completed, but no individual sets were recorded.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {exerciseList.map((ex, i) => {
                  // Check if weighted or timer
                  const weights = ex.sets.map((s) => s.weight).filter((w): w is number => w !== undefined && w > 0);
                  const isTimer = ex.sets.some((s) => s.seconds !== undefined);
                  const isWeighted = weights.length > 0;

                  return (
                    <div
                      key={i}
                      style={{
                        backgroundColor: 'var(--fb-surface-2)',
                        borderRadius: 14,
                        padding: '14px 16px',
                        border: '1px solid var(--fb-border)',
                      }}
                    >
                      <h4 style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                        {ex.name}
                      </h4>

                      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                        {isTimer ? (
                          <>
                            <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)', marginRight: 2 }}>
                              {ex.sets.length} sets
                            </span>
                            {ex.sets.map((s, sIdx) => (
                              <span
                                key={sIdx}
                                style={{
                                  padding: '2px 7px',
                                  backgroundColor: 'var(--fb-surface-subtle)',
                                  borderRadius: 4,
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  color: 'var(--fb-text)',
                                  lineHeight: 1.3,
                                }}
                              >
                                {s.seconds ?? 0}s
                              </span>
                            ))}
                          </>
                        ) : isWeighted ? (
                          <>
                            {ex.sets.map((s, sIdx) => (
                              <span
                                key={sIdx}
                                style={{
                                  padding: '2px 7px',
                                  backgroundColor: 'var(--fb-surface-subtle)',
                                  borderRadius: 4,
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  color: 'var(--fb-text)',
                                  lineHeight: 1.3,
                                }}
                              >
                                {s.weight && s.weight > 0 ? `${s.weight} kg × ${s.reps ?? '-'}` : `BW × ${s.reps ?? '-'}`}
                              </span>
                            ))}
                          </>
                        ) : (
                          <>
                            <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)', marginRight: 2 }}>
                              {ex.sets.length} sets
                            </span>
                            {ex.sets.map((s, sIdx) => (
                              <span
                                key={sIdx}
                                style={{
                                  padding: '2px 7px',
                                  backgroundColor: 'var(--fb-surface-subtle)',
                                  borderRadius: 4,
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  color: 'var(--fb-text)',
                                  lineHeight: 1.3,
                                }}
                              >
                                {s.reps ?? '-'}
                              </span>
                            ))}
                            <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)', marginLeft: 2 }}>reps</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {isPending && (
          <div
            style={{
              backgroundColor: 'var(--fb-warning-soft)',
              borderRadius: 14,
              padding: '20px 16px',
              textAlign: 'center',
              border: '1px solid var(--fb-warning-border)',
            }}
          >
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--fb-warning)', margin: 0 }}>
              Workout scheduled for today.
            </p>
            <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '4px 0 0' }}>
              Head to the Workout tab and log your sets before the day ends!
            </p>
          </div>
        )}

        {isUpcoming && (
          <div
            style={{
              backgroundColor: 'var(--fb-info-soft)',
              borderRadius: 14,
              padding: '20px 16px',
              textAlign: 'center',
              border: '1px solid var(--fb-info-border)',
            }}
          >
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--fb-info)', margin: 0 }}>
              Upcoming planned workout.
            </p>
            <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '4px 0 0' }}>
              Scheduled on your routine for this day.
            </p>
          </div>
        )}

        {isMissed && (
          <div
            style={{
              backgroundColor: 'var(--fb-danger-soft)',
              borderRadius: 14,
              padding: '20px 16px',
              textAlign: 'center',
              border: '1px solid var(--fb-danger-border)',
            }}
          >
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--fb-danger-text)', margin: 0 }}>
              Workout not completed.
            </p>
            <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '4px 0 0' }}>
              This was a planned routine day that was missed.
            </p>
          </div>
        )}

        {isRest && (
          <div
            style={{
              backgroundColor: 'var(--fb-surface-2)',
              borderRadius: 14,
              padding: '20px 16px',
              textAlign: 'center',
              border: '1px dashed var(--fb-border-strong)',
            }}
          >
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--fb-text)', margin: 0 }}>
              No workout was scheduled.
            </p>
            <p style={{ fontSize: 12, color: 'var(--fb-text-muted)', margin: '4px 0 0' }}>
              Scheduled recovery day.
            </p>
          </div>
        )}

        {status === 'NONE' && (
          <div
            style={{
              backgroundColor: 'var(--fb-surface-2)',
              borderRadius: 14,
              padding: '20px 16px',
              textAlign: 'center',
              border: '1px dashed var(--fb-border-strong)',
            }}
          >
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--fb-text)', margin: 0 }}>
              No workout template was active.
            </p>
            <p style={{ fontSize: 12, color: 'var(--fb-text-muted)', margin: '4px 0 0' }}>
              This date was prior to creating or scheduling your workout routine.
            </p>
          </div>
        )}

        {/* Done Button */}
        <button
          type="button"
          onClick={onClose}
          style={{
            width: '100%',
            height: 46,
            borderRadius: 14,
            backgroundColor: 'var(--fb-accent)',
            color: 'var(--fb-accent-on)',
            border: 'none',
            fontFamily: 'inherit',
            fontSize: 14,
            fontWeight: 650,
            cursor: 'pointer',
            marginTop: 20,
            transition: 'opacity 150ms',
          }}
        >
          Done
        </button>
      </div>
    </PortalModal>
  );
};

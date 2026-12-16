import React from 'react';
import { WorkoutFinishPayload } from './workoutLogger.types';
import { formatClockTimer } from '../../../services/workoutModeClassifier';

interface WorkoutSummaryModalProps {
  summary: WorkoutFinishPayload;
  submitting?: boolean;
  allowOptionalNotes?: boolean;
  notes?: string;
  onNotesChange?: (notes: string) => void;
  onConfirmFinish: () => void;
  onCancel: () => void;
}

export const WorkoutSummaryModal: React.FC<WorkoutSummaryModalProps> = ({
  summary,
  submitting = false,
  allowOptionalNotes = false,
  notes = '',
  onNotesChange,
  onConfirmFinish,
  onCancel,
}) => {
  const isPartial = summary.completedExercisesCount < summary.totalExercisesCount;

  return (
    <div className="fb-logger-modal-overlay" role="dialog" aria-modal="true" aria-label="Workout Recap">
      <div className="fb-logger-modal">
        <div>
          <span className="fb-meta-chip fb-meta-chip--mode" style={{ marginBottom: 8 }}>
            Session Recap
          </span>
          <h3 style={{ margin: '6px 0 4px', fontSize: 20, fontWeight: 800, color: 'var(--fb-text)' }}>
            {isPartial ? 'Save Workout Progress?' : 'Workout Complete!'}
          </h3>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--fb-text-secondary)' }}>
            {isPartial
              ? `You completed ${summary.completedExercisesCount} of ${summary.totalExercisesCount} exercises.`
              : 'Great consistency — review your session stats before saving.'}
          </p>
        </div>

        <div className="fb-logger-stat-row">
          <div className="fb-logger-stat-box">
            <span className="fb-logger-stat-val">{formatClockTimer(summary.elapsedSeconds)}</span>
            <span className="fb-logger-stat-lbl">Duration</span>
          </div>
          <div className="fb-logger-stat-box">
            <span className="fb-logger-stat-val">{summary.completedSetsCount}</span>
            <span className="fb-logger-stat-lbl">Sets Logged</span>
          </div>
          <div className="fb-logger-stat-box">
            <span className="fb-logger-stat-val">{summary.totalVolumeKg} kg</span>
            <span className="fb-logger-stat-lbl">Total Volume</span>
          </div>
        </div>

        {/* PR Highlights */}
        {summary.achievedPRs.length > 0 && (
          <div
            style={{
              background: 'var(--fb-warning-bg)',
              border: '1px solid var(--fb-warning-border)',
              borderRadius: 'var(--fb-radius-md)',
              padding: '10px 12px',
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 750, color: 'var(--fb-warning-text)', marginBottom: 6 }}>
              New Personal Records Today ({summary.achievedPRs.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {summary.achievedPRs.map((pr) => (
                <div
                  key={pr.exerciseId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12.5,
                    color: 'var(--fb-text)',
                  }}
                >
                  <span style={{ fontWeight: 650 }}>{pr.exerciseName}</span>
                  <span style={{ fontWeight: 750, color: 'var(--fb-warning-text)' }}>{pr.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Optional Notes for Extra Workouts */}
        {allowOptionalNotes && onNotesChange && (
          <div>
            <label
              htmlFor="fb-workout-notes"
              style={{
                display: 'block',
                fontSize: 12.5,
                fontWeight: 700,
                color: 'var(--fb-text-secondary)',
                marginBottom: 6,
              }}
            >
              Session Notes (optional)
            </label>
            <input
              id="fb-workout-notes"
              type="text"
              value={notes}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder="e.g., Morning pump, felt strong..."
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '9px 12px',
                borderRadius: 'var(--fb-radius-sm)',
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-input-bg)',
                color: 'var(--fb-text)',
                fontSize: 14,
              }}
            />
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
          <button
            type="button"
            className="fb-logger-icon-btn"
            onClick={onCancel}
            disabled={submitting}
          >
            Keep Training
          </button>
          <button
            type="button"
            className="fb-logger-finish-btn"
            onClick={onConfirmFinish}
            disabled={submitting}
          >
            {submitting ? 'Saving...' : 'Complete & Save'}
          </button>
        </div>
      </div>
    </div>
  );
};

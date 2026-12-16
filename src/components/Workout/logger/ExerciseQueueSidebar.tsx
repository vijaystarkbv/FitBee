import React, { useMemo } from 'react';
import { ExerciseBenchmark, SessionExercise } from './workoutLogger.types';
import { getExercisePRSetIds, getModeBadgeLabel } from '../../../services/workoutModeClassifier';

interface ExerciseQueueSidebarProps {
  exercises: SessionExercise[];
  selectedExerciseId: string;
  benchmarks: Record<string, ExerciseBenchmark>;
  readOnly?: boolean;
  onSelectExercise: (exerciseId: string) => void;
  restTimerSlot?: React.ReactNode;
}

export const ExerciseQueueSidebar: React.FC<ExerciseQueueSidebarProps> = ({
  exercises,
  selectedExerciseId,
  benchmarks,
  readOnly = false,
  onSelectExercise,
  restTimerSlot,
}) => {
  const { totalSets, completedSets, completedExercises, totalVolumeKg, grouped } = useMemo(() => {
    let totalS = 0;
    let doneS = 0;
    let doneEx = 0;
    let vol = 0;
    const groups: { muscle: string; items: SessionExercise[] }[] = [];

    for (const ex of exercises) {
      const doneForEx = ex.sets.filter((s) => s.completed).length;
      totalS += ex.sets.length;
      doneS += doneForEx;
      if (ex.sets.length > 0 && doneForEx === ex.sets.length) {
        doneEx += 1;
      }
      if (ex.master.tracking_type !== 'timer') {
        for (const s of ex.sets) {
          if (s.completed && s.weightKg > 0 && (s.reps ?? 0) > 0) {
            vol += s.weightKg * (s.reps ?? 0);
          }
        }
      }

      const label = ex.muscleGroupLabel || 'General';
      let g = groups.find((grp) => grp.muscle.toLowerCase() === label.toLowerCase());
      if (!g) {
        g = { muscle: label, items: [] };
        groups.push(g);
      }
      g.items.push(ex);
    }

    return {
      totalSets: totalS,
      completedSets: doneS,
      completedExercises: doneEx,
      totalVolumeKg: Math.round(vol),
      grouped: groups,
    };
  }, [exercises]);

  const progressPct = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;

  return (
    <aside className="fb-logger-sidebar" aria-label="Workout Exercise Queue">
      {/* Live Session Progress Card */}
      {!readOnly && (
        <div className="fb-logger-progress-card">
          <div className="fb-logger-progress-header">
            <span>Session Progress</span>
            <span style={{ color: 'var(--fb-accent-text)' }}>{progressPct}%</span>
          </div>
          <div className="fb-logger-progress-track">
            <div className="fb-logger-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="fb-logger-stat-row">
            <div className="fb-logger-stat-box">
              <span className="fb-logger-stat-val">
                {completedExercises}/{exercises.length}
              </span>
              <span className="fb-logger-stat-lbl">Exercises</span>
            </div>
            <div className="fb-logger-stat-box">
              <span className="fb-logger-stat-val">
                {completedSets}/{totalSets}
              </span>
              <span className="fb-logger-stat-lbl">Sets</span>
            </div>
            <div className="fb-logger-stat-box">
              <span className="fb-logger-stat-val">{totalVolumeKg} kg</span>
              <span className="fb-logger-stat-lbl">Volume</span>
            </div>
          </div>
        </div>
      )}

      {/* Docked Single Rest Timer */}
      {!readOnly && restTimerSlot}

      {/* Muscle-Grouped Queue List */}
      <div className="fb-logger-queue-card">
        <h2 className="fb-logger-queue-title">Exercise Queue ({exercises.length})</h2>
        <div className="fb-logger-queue-scroll">
          {grouped.map((group) => (
            <div key={group.muscle}>
              <div className="fb-queue-group-label">{group.muscle}</div>
              {group.items.map((ex) => {
                const isActive = ex.exerciseId === selectedExerciseId;
                const doneCount = ex.sets.filter((s) => s.completed).length;
                const isDone = ex.sets.length > 0 && doneCount === ex.sets.length;
                const exName = ex.master.exercise_name || ex.master.name || 'Exercise';
                const { bestPRLabel } = getExercisePRSetIds(ex, benchmarks[ex.exerciseId]);

                return (
                  <button
                    key={ex.exerciseId}
                    type="button"
                    className={`fb-queue-item${isActive ? ' fb-queue-item--active' : ''}${
                      isDone ? ' fb-queue-item--done' : ''
                    }`}
                    onClick={() => onSelectExercise(ex.exerciseId)}
                  >
                    <div className="fb-queue-item-left">
                      <span className="fb-queue-status-dot">
                        {isDone ? '✓' : isActive ? '●' : ''}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <span className="fb-queue-name">{exName}</span>
                        <span className="fb-queue-meta">
                          <span>{getModeBadgeLabel(ex.mode)}</span>
                          {bestPRLabel && <span className="fb-pr-badge">PR</span>}
                        </span>
                      </div>
                    </div>
                    <span className="fb-queue-count-pill">
                      {readOnly ? `${ex.sets.length}s` : `${doneCount}/${ex.sets.length}`}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
};

import { MasterExercise } from '../types/database.types';
import { findExerciseDetail } from '../data/exerciseDetailData';
import {
  AchievedPR,
  ExerciseBenchmark,
  ExerciseLoggingMode,
  SessionExercise,
  SessionSet,
  WorkoutFinishPayload,
} from '../components/Workout/logger/workoutLogger.types';

const MOBILITY_CATEGORIES = new Set(['Mobility', 'Stretch', 'Balance']);
const MOBILITY_GROUP_REGEX = /warm[\s-]?up|mobility|stretch|cooldown|flexibility|posture/i;
const BODYWEIGHT_EQUIPMENT_REGEX = /^(none|body\s*weight|bodyweight|mat|yoga mat|floor|wall)?$/i;
const CALISTHENIC_FIXTURE_REGEX = /^(pull[\s-]?up bar|dip bar|parallel bars|bench|box|step|chair|stair)$/i;

/**
 * Classifies an exercise into one of 4 adaptive UI presentation modes
 * while leaving MasterExercise.tracking_type authoritative for DB columns.
 */
export function classifyExerciseMode(master?: MasterExercise | null): ExerciseLoggingMode {
  if (!master) return 'weighted';

  const exName = master.exercise_name || master.name || '';
  const detail = exName ? findExerciseDetail(exName) : null;
  const regCategory = detail?.category;

  if (
    (regCategory && MOBILITY_CATEGORIES.has(regCategory)) ||
    MOBILITY_GROUP_REGEX.test(master.exercise_category || '') ||
    MOBILITY_GROUP_REGEX.test(master.exercise_group || '')
  ) {
    return 'mobility';
  }

  if (master.tracking_type === 'timer') {
    return 'timer';
  }

  const equip = (master.equipment_required || '').trim();
  if (BODYWEIGHT_EQUIPMENT_REGEX.test(equip) || CALISTHENIC_FIXTURE_REGEX.test(equip)) {
    return 'bodyweight';
  }

  return 'weighted';
}

export function getModeBadgeLabel(mode: ExerciseLoggingMode): string {
  switch (mode) {
    case 'weighted':
      return 'Weighted';
    case 'bodyweight':
      return 'Bodyweight';
    case 'timer':
      return 'Timed Hold';
    case 'mobility':
      return 'Warm-up & Mobility';
  }
}

export function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function formatClockTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatLastSetSummary(
  benchmarkSet: { weightKg: number; reps: number | null; durationSeconds: number | null } | undefined,
  trackingType: 'reps' | 'timer'
): string {
  if (!benchmarkSet) return '—';
  if (trackingType === 'timer') {
    const secs = benchmarkSet.durationSeconds ?? 0;
    const base = secs > 0 ? `${secs}s` : '—';
    return benchmarkSet.weightKg > 0 && secs > 0 ? `${benchmarkSet.weightKg}kg × ${secs}s` : base;
  }
  const reps = benchmarkSet.reps ?? 0;
  if (reps <= 0 && benchmarkSet.weightKg <= 0) return '—';
  if (benchmarkSet.weightKg > 0) {
    return `${benchmarkSet.weightKg}kg × ${reps}`;
  }
  return `${reps} reps`;
}

interface PRCheckResult {
  isPR: boolean;
  label: string | null;
}

/**
 * Computes set performance score for Intra-Session PR deduplication.
 */
export function getSetPRScore(set: SessionSet, mode: ExerciseLoggingMode, trackingType: 'reps' | 'timer'): number {
  if (!set.completed || mode === 'mobility') return 0;
  if (trackingType === 'timer') {
    const secs = set.durationSeconds ?? 0;
    if (secs <= 0) return 0;
    return set.weightKg > 0 ? set.weightKg * 1000 + secs : secs;
  }
  const reps = set.reps ?? 0;
  if (reps <= 0) return 0;
  if (set.weightKg > 0) {
    return set.weightKg * 10000 + set.weightKg * reps;
  }
  return reps;
}

/**
 * Evaluates whether a completed set beats the user's prior all-time benchmark for this exercise.
 */
export function doesSetBeatBenchmark(
  set: SessionSet,
  mode: ExerciseLoggingMode,
  trackingType: 'reps' | 'timer',
  benchmark?: ExerciseBenchmark
): PRCheckResult {
  if (!set.completed || mode === 'mobility' || !benchmark || !benchmark.hasHistory) {
    return { isPR: false, label: null };
  }

  if (trackingType === 'timer') {
    const secs = set.durationSeconds ?? 0;
    if (secs <= 0) return { isPR: false, label: null };
    if (set.weightKg > 0 && benchmark.bestWeightKg > 0 && set.weightKg > benchmark.bestWeightKg) {
      return { isPR: true, label: `${set.weightKg} kg × ${secs}s` };
    }
    if (benchmark.bestDurationSeconds > 0 && secs > benchmark.bestDurationSeconds) {
      return { isPR: true, label: formatDurationSeconds(secs) };
    }
    return { isPR: false, label: null };
  }

  const reps = set.reps ?? 0;
  if (reps <= 0) return { isPR: false, label: null };

  if (set.weightKg > 0) {
    if (benchmark.bestWeightKg <= 0) {
      return { isPR: false, label: null };
    }
    const volScore = set.weightKg * reps;
    if (
      set.weightKg > benchmark.bestWeightKg ||
      (set.weightKg === benchmark.bestWeightKg && volScore > benchmark.bestVolumeSetScore)
    ) {
      return { isPR: true, label: `${set.weightKg} kg × ${reps}` };
    }
    return { isPR: false, label: null };
  }

  if (benchmark.bestBodyweightReps > 0 && reps > benchmark.bestBodyweightReps) {
    return { isPR: true, label: `${reps} reps` };
  }

  return { isPR: false, label: null };
}

/**
 * Identifies the single winning PR set per exercise (prevents multi-set PR badge spam for identical sets).
 */
export function getExercisePRSetIds(
  exercise: SessionExercise,
  benchmark?: ExerciseBenchmark
): { prSetLocalIds: Set<string>; bestPRLabel: string | null } {
  const prSetLocalIds = new Set<string>();
  const trackingType = exercise.master.tracking_type || 'reps';
  if (exercise.mode === 'mobility' || !benchmark?.hasHistory) {
    return { prSetLocalIds, bestPRLabel: null };
  }

  let bestSet: SessionSet | null = null;
  let bestScore = -1;
  let bestLabel: string | null = null;

  for (const s of exercise.sets) {
    const check = doesSetBeatBenchmark(s, exercise.mode, trackingType, benchmark);
    if (!check.isPR) continue;
    const score = getSetPRScore(s, exercise.mode, trackingType);
    if (score > bestScore) {
      bestScore = score;
      bestSet = s;
      bestLabel = check.label;
    }
  }

  if (bestSet) {
    prSetLocalIds.add(bestSet.localId);
  }

  return { prSetLocalIds, bestPRLabel: bestLabel };
}

export function buildWorkoutFinishPayload(
  exercises: SessionExercise[],
  benchmarks: Record<string, ExerciseBenchmark>,
  elapsedSeconds: number
): WorkoutFinishPayload {
  let completedSetsCount = 0;
  let completedExercisesCount = 0;
  let totalVolumeKg = 0;
  const achievedPRs: AchievedPR[] = [];

  for (const ex of exercises) {
    const completedSets = ex.sets.filter((s) => s.completed);
    completedSetsCount += completedSets.length;

    if (ex.sets.length > 0 && completedSets.length === ex.sets.length) {
      completedExercisesCount += 1;
    }

    if (ex.master.tracking_type !== 'timer') {
      for (const s of completedSets) {
        if (s.weightKg > 0 && (s.reps ?? 0) > 0) {
          totalVolumeKg += s.weightKg * (s.reps ?? 0);
        }
      }
    }

    const { bestPRLabel } = getExercisePRSetIds(ex, benchmarks[ex.exerciseId]);
    if (bestPRLabel) {
      achievedPRs.push({
        exerciseId: ex.exerciseId,
        exerciseName: ex.master.exercise_name || ex.master.name || 'Exercise',
        label: bestPRLabel,
      });
    }
  }

  return {
    elapsedSeconds: Math.max(1, Math.round(elapsedSeconds)),
    completedSetsCount,
    completedExercisesCount,
    totalExercisesCount: exercises.length,
    totalVolumeKg: Math.round(totalVolumeKg),
    achievedPRs,
    exercises,
  };
}

import { MasterExercise } from '../../../types/database.types';

export type ExerciseLoggingMode = 'weighted' | 'bodyweight' | 'timer' | 'mobility';

export interface SessionSet {
  localId: string;
  dbId?: string;
  setNumber: number;
  weightKg: number;
  reps: number | null;
  durationSeconds: number | null;
  targetReps?: number | null;
  targetDurationSeconds?: number | null;
  completed: boolean;
  isPrefilled?: boolean;
  isSaving?: boolean;
}

export interface LastSessionSetBenchmark {
  setNumber: number;
  weightKg: number;
  reps: number | null;
  durationSeconds: number | null;
}

export interface ExerciseBenchmark {
  exerciseId: string;
  lastPlayedAt: string | null;
  lastSets: LastSessionSetBenchmark[];
  bestWeightKg: number;
  bestVolumeSetScore: number;
  bestBodyweightReps: number;
  bestDurationSeconds: number;
  hasHistory: boolean;
}

export interface SessionExercise {
  exerciseId: string;
  master: MasterExercise;
  mode: ExerciseLoggingMode;
  muscleGroupLabel: string;
  restSeconds: number;
  defaultWeightKg?: number;
  sets: SessionSet[];
}

export interface AchievedPR {
  exerciseId: string;
  exerciseName: string;
  label: string;
}

export interface WorkoutFinishPayload {
  elapsedSeconds: number;
  completedSetsCount: number;
  completedExercisesCount: number;
  totalExercisesCount: number;
  totalVolumeKg: number;
  achievedPRs: AchievedPR[];
  exercises: SessionExercise[];
}

export interface WorkoutPersistenceAdapter {
  readOnly?: boolean;
  sessionTitle: string;
  sessionSubtitle?: string;
  badgeText?: string;
  finishButtonLabel?: string;
  allowOptionalNotes?: boolean;
  notes?: string;
  onNotesChange?: (notes: string) => void;
  initialStartedAtMs: number;
  hasLoggedData?: boolean;
  onToggleSetComplete: (
    exercise: SessionExercise,
    updatedSet: SessionSet,
    allExerciseSets: SessionSet[]
  ) => Promise<{ dbId?: string; error?: string }>;
  onUpdateCompletedSet?: (
    exercise: SessionExercise,
    updatedSet: SessionSet
  ) => Promise<void>;
  onDeleteSet?: (
    exercise: SessionExercise,
    deletedSet: SessionSet,
    renumberedRemainingSets: SessionSet[]
  ) => Promise<void>;
  onResetFirstSet?: (
    exercise: SessionExercise,
    deletedSet: SessionSet,
    resetSet: SessionSet
  ) => Promise<void>;
  onFinishSession: (summary: WorkoutFinishPayload) => Promise<void>;
  onQuitSession: (action: 'save_exit' | 'discard', summary: WorkoutFinishPayload) => Promise<void>;
}

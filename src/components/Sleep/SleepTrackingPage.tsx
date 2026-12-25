import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile, SleepAwakeSegment, SleepSession } from '../../types/database.types';
import {
  buildMonthlySleepSummary,
  computeSleepDurationSeconds,
  computeSleepRhythmStats,
  computeSmartNightDefaults,
  computeWakeDateKey,
  deleteSleepSession,
  deriveAsleepSegments,
  fetchSleepSessionsByWakeDateRange,
  findMergeableSleepPairs,
  findOverlappingSleepSessions,
  formatSleepDateRangeLabel,
  formatSleepDuration,
  formatSleepQuality,
  formatSleepTimeShort,
  getElapsedDaysInMonth,
  getSleepAwakeSeconds,
  getSleepEfficiencyPct,
  getSleepGoalHours,
  getSleepInBedSeconds,
  isNightSleepSession,
  mergeSleepSessionsAtomic,
  normalizeAwakeSegments,
  resolveClockWithinSleepWindow,
  saveSleepSessionAtomic,
  setSleepGoalHours,
  SLEEP_QUALITY_LABELS,
} from '../../services/sleepService';
import { formatDateKey } from '../../services/streakService';
import { ensureAndFetchCategories } from '../../services/timelineService';
import {
  getSavedAutoHarmonize,
  getSavedTimelinePaletteId,
  getSleepColorFromCategories,
  TIMELINE_THEME_EVENT,
} from '../../services/timelineColorService';
import { useTheme } from '../../services/themeService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { PortalModal } from '../common/PortalModal';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoonIcon,
  PencilIcon,
  PlusIcon,
  StarIcon,
  SunIcon,
  TrashIcon,
} from '../Habits/icons/HabitsIcons';
import '../Habits/analysis/macroAnalysis.css';
import './sleep.css';

interface SleepTrackingPageProps {
  profile: Profile;
  onBack: () => void;
}

const WEEK_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function getSleepCellClass(totalSeconds: number, goalHours: number): string {
  if (totalSeconds <= 0) return '';
  const goodSec = goalHours * 0.875 * 3600; // e.g. 7h for 8h goal
  const fairSec = goalHours * 0.6875 * 3600; // e.g. 5.5h for 8h goal
  if (totalSeconds >= goodSec) return 'is-good';
  if (totalSeconds >= fairSec) return 'is-fair';
  return 'is-short';
}

function formatGoalLabel(hours: number): string {
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

function formatShortMonthDay(dateStr: string): string {
  const dt = parseDateKeyLocal(dateStr);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export const SleepTrackingPage: React.FC<SleepTrackingPageProps> = ({ profile, onBack }) => {
  const { now: currentDate, todayKey } = useClock();
  const { resolvedTheme } = useTheme();
  const themeMode: 'dark' | 'light' = resolvedTheme === 'light' ? 'light' : 'dark';
  const [sleepAccent, setSleepAccent] = useState<{ solid: string; soft: string }>(() =>
    getSleepColorFromCategories([], {
      themeMode,
      paletteId: getSavedTimelinePaletteId(profile?.id),
      autoHarmonize: getSavedAutoHarmonize(profile?.id),
    })
  );

  const loadSleepCategoryColor = useCallback(async () => {
    if (!profile?.id) return;
    try {
      const cats = await ensureAndFetchCategories(profile.id);
      const col = getSleepColorFromCategories(cats, {
        themeMode,
        paletteId: getSavedTimelinePaletteId(profile.id),
        autoHarmonize: getSavedAutoHarmonize(profile.id),
      });
      setSleepAccent({ solid: col.solid, soft: col.soft });
    } catch (_) {}
  }, [profile?.id, themeMode]);

  useEffect(() => {
    loadSleepCategoryColor();
    const onSync = () => loadSleepCategoryColor();
    window.addEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, onSync);
    window.addEventListener(TIMELINE_THEME_EVENT, onSync);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, onSync);
      window.removeEventListener(TIMELINE_THEME_EVENT, onSync);
    };
  }, [loadSleepCategoryColor]);

  const [viewMonthDate, setViewMonthDate] = useState<Date>(
    () => new Date(currentDate.getFullYear(), currentDate.getMonth(), 1)
  );
  const [sessions, setSessions] = useState<SleepSession[]>([]);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(todayKey);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sleepGoalHours, setSleepGoalHoursState] = useState<number>(() => getSleepGoalHours(profile?.id));
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth < 640 : false)
  );
  const [pendingMonthSync, setPendingMonthSync] = useState<boolean>(false);
  const [activePreset, setActivePreset] = useState<'night' | 'power' | 'long' | 'custom'>('night');
  const [showNotesField, setShowNotesField] = useState<boolean>(false);

  useEffect(() => {
    setSleepGoalHoursState(getSleepGoalHours(profile?.id));
  }, [profile?.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [startInput, setStartInput] = useState('');
  const [endInput, setEndInput] = useState('');
  const [qualityRating, setQualityRating] = useState<number | null>(null);
  const [notesInput, setNotesInput] = useState('');
  const [showAwakeSection, setShowAwakeSection] = useState(false);
  const [awakeMode, setAwakeMode] = useState<'exact' | 'rough'>('exact');
  const [awakeDrafts, setAwakeDrafts] = useState<Array<{ id: string; startHHMM: string; endHHMM: string }>>([]);
  const [roughAwakeMin, setRoughAwakeMin] = useState<number>(0);
  const [usedRhythmDefaults, setUsedRhythmDefaults] = useState(false);
  const [mergingPairKey, setMergingPairKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const year = viewMonthDate.getFullYear();
  const month = viewMonthDate.getMonth();
  const isCurrentOrFutureMonth =
    year > currentDate.getFullYear() ||
    (year === currentDate.getFullYear() && month >= currentDate.getMonth());

  const loadMonth = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const startStr = formatDateKey(new Date(year, month, 1));
      const endStr = formatDateKey(new Date(year, month + 1, 0));
      const rows = await fetchSleepSessionsByWakeDateRange(profile.id, startStr, endStr);
      setSessions(rows);
      if (pendingMonthSync) {
        const isCurrentMonth =
          year === currentDate.getFullYear() && month === currentDate.getMonth();
        if (isCurrentMonth) {
          setSelectedDateStr(todayKey);
        } else if (rows.length > 0) {
          const latestWake = rows.reduce((max, r) => (r.wake_date > max ? r.wake_date : max), rows[0].wake_date);
          setSelectedDateStr(latestWake);
        } else {
          setSelectedDateStr(startStr);
        }
        setPendingMonthSync(false);
      }
    } catch (err) {
      console.warn('Could not load sleep sessions:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, year, month, pendingMonthSync, currentDate, todayKey]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  useEffect(() => {
    const handler = () => loadMonth();
    window.addEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handler);
    return () => window.removeEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handler);
  }, [loadMonth]);

  const summary = useMemo(
    () => buildMonthlySleepSummary(year, month, sessions),
    [year, month, sessions]
  );

  const elapsedDays = useMemo(
    () => getElapsedDaysInMonth(year, month, currentDate),
    [year, month, currentDate]
  );

  const rhythmStats = useMemo(() => {
    const refKey =
      year === currentDate.getFullYear() && month === currentDate.getMonth()
        ? todayKey
        : formatDateKey(new Date(year, month + 1, 0));
    return computeSleepRhythmStats(sessions, sleepGoalHours, refKey);
  }, [sessions, sleepGoalHours, year, month, currentDate, todayKey]);

  const goodThresholdHrs = Number((sleepGoalHours * 0.875).toFixed(1));
  const fairThresholdHrs = Number((sleepGoalHours * 0.6875).toFixed(1));

  const adjustSleepGoal = (delta: number) => {
    if (!profile?.id) return;
    const next = setSleepGoalHours(profile.id, sleepGoalHours + delta);
    setSleepGoalHoursState(next);
  };

  const handleShiftMonth = (delta: number) => {
    setPendingMonthSync(true);
    setViewMonthDate(new Date(year, month + delta, 1));
  };

  const monthDates = useMemo(() => {
    const count = new Date(year, month + 1, 0).getDate();
    return Array.from({ length: count }, (_, idx) => {
      const d = new Date(year, month, idx + 1);
      return { date: d, dateStr: formatDateKey(d), dayNumber: idx + 1 };
    });
  }, [year, month]);

  const leadingBlanks = (new Date(year, month, 1).getDay() + 6) % 7;
  const monthTitle = viewMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const selectedDaySessions = useMemo(
    () => summary.sessionsByWakeDate[selectedDateStr] || [],
    [summary, selectedDateStr]
  );
  const selectedDayTotalSec = summary.dailyTotalsSeconds[selectedDateStr] || 0;
  const mergeablePairs = useMemo(
    () => findMergeableSleepPairs(selectedDaySessions),
    [selectedDaySessions]
  );

  const applyPresetToForm = (preset: 'night' | 'afternoon' | 'power') => {
    const base = parseDateKeyLocal(selectedDateStr);
    let sDate: Date;
    let eDate: Date;
    if (preset === 'night') {
      const smart = computeSmartNightDefaults(sessions, selectedDateStr, sleepGoalHours);
      sDate = smart.start;
      eDate = smart.end;
      setUsedRhythmDefaults(smart.usedRhythm);
      setActivePreset('night');
    } else if (preset === 'afternoon') {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 14, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 15, 0);
      setUsedRhythmDefaults(false);
      setActivePreset('long');
    } else {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 30);
      setUsedRhythmDefaults(false);
      setActivePreset('power');
    }
    setStartInput(toLocalDateTimeInput(sDate));
    setEndInput(toLocalDateTimeInput(eDate));
    setErrorMsg(null);
  };

  const openNewForm = (preset: 'night' | 'afternoon' | 'power' = 'night') => {
    setEditingId(null);
    applyPresetToForm(preset);
    setQualityRating(null);
    setNotesInput('');
    setShowNotesField(false);
    setShowAwakeSection(false);
    setAwakeMode('exact');
    setAwakeDrafts([]);
    setRoughAwakeMin(0);
    setErrorMsg(null);
    setShowForm(true);
  };

  const openEditForm = (s: SleepSession) => {
    setEditingId(s.id);
    setActivePreset('custom');
    setUsedRhythmDefaults(false);
    setStartInput(toLocalDateTimeInput(new Date(s.started_at)));
    setEndInput(toLocalDateTimeInput(new Date(s.ended_at)));
    setQualityRating(s.quality_rating);
    setNotesInput(s.notes || '');
    setShowNotesField(Boolean(s.notes));

    const exact = normalizeAwakeSegments(s.awake_segments);
    const totalAwake = getSleepAwakeSeconds(s);
    if (exact.length > 0) {
      setShowAwakeSection(true);
      setAwakeMode('exact');
      setAwakeDrafts(
        exact.map((seg, i) => ({
          id: `aw-${Date.now()}-${i}`,
          startHHMM: extractTimeValue(toLocalDateTimeInput(new Date(seg.started_at))),
          endHHMM: extractTimeValue(toLocalDateTimeInput(new Date(seg.ended_at))),
        }))
      );
      setRoughAwakeMin(0);
    } else if (totalAwake > 0) {
      setShowAwakeSection(true);
      setAwakeMode('rough');
      setAwakeDrafts([]);
      setRoughAwakeMin(Math.round(totalAwake / 60));
    } else {
      setShowAwakeSection(false);
      setAwakeMode('exact');
      setAwakeDrafts([]);
      setRoughAwakeMin(0);
    }

    setErrorMsg(null);
    setShowForm(true);
  };

  // Clean HH:MM time setters with automatic overnight date inference
  const extractTimeValue = (dateTimeLocal: string): string => {
    const idx = dateTimeLocal.indexOf('T');
    return idx >= 0 ? dateTimeLocal.slice(idx + 1, idx + 6) : '00:00';
  };

  const updateStartTime = (hhmm: string) => {
    const [hh, mm] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
    const endDt = endInput ? new Date(endInput) : parseDateKeyLocal(selectedDateStr);
    const candidate = new Date(endDt.getFullYear(), endDt.getMonth(), endDt.getDate(), hh, mm);
    // If start clock >= end clock, infer previous night automatically
    if (candidate.getTime() >= endDt.getTime()) {
      candidate.setDate(candidate.getDate() - 1);
    }
    setStartInput(toLocalDateTimeInput(candidate));
    setActivePreset('custom');
    setErrorMsg(null);
  };

  const updateEndTime = (hhmm: string) => {
    const [hh, mm] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
    const wakeBase = parseDateKeyLocal(selectedDateStr);
    const newEnd = new Date(wakeBase.getFullYear(), wakeBase.getMonth(), wakeBase.getDate(), hh, mm);
    const startDt = startInput ? new Date(startInput) : new Date(newEnd.getTime() - sleepGoalHours * 3600 * 1000);
    // Keep same bedtime clock, adjusting bedtime date to stay before wake time
    const sDate = new Date(newEnd.getFullYear(), newEnd.getMonth(), newEnd.getDate(), startDt.getHours(), startDt.getMinutes());
    if (sDate.getTime() >= newEnd.getTime()) {
      sDate.setDate(sDate.getDate() - 1);
    }
    setStartInput(toLocalDateTimeInput(sDate));
    setEndInput(toLocalDateTimeInput(newEnd));
    setActivePreset('custom');
    setErrorMsg(null);
  };

  const nudgeStart = (deltaMin: number) => {
    const dt = startInput ? new Date(startInput) : new Date();
    dt.setMinutes(dt.getMinutes() + deltaMin);
    setStartInput(toLocalDateTimeInput(dt));
    setActivePreset('custom');
  };

  const nudgeEnd = (deltaMin: number | 'now') => {
    if (deltaMin === 'now') {
      setEndInput(toLocalDateTimeInput(new Date()));
      setActivePreset('custom');
      return;
    }
    const dt = endInput ? new Date(endInput) : new Date();
    dt.setMinutes(dt.getMinutes() + deltaMin);
    setEndInput(toLocalDateTimeInput(dt));
    setActivePreset('custom');
  };

  const formatRelativeDayLabel = (dateTimeLocal: string, fallback: string): string => {
    if (!dateTimeLocal) return fallback;
    const dt = new Date(dateTimeLocal);
    const key = formatDateKey(dt);
    const short = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (key === todayKey) return `Today · ${short}`;
    const yDt = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate() - 1);
    if (key === formatDateKey(yDt)) return `Last night · ${short}`;
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  };

  const previewInBedSec = useMemo(() => {
    if (!startInput || !endInput) return 0;
    return computeSleepDurationSeconds(new Date(startInput).toISOString(), new Date(endInput).toISOString());
  }, [startInput, endInput]);

  // Resolve exact awake draft windows against the current [startInput, endInput] sleep envelope
  const resolvedAwakeState = useMemo(() => {
    const empty = {
      rows: [] as Array<{
        id: string;
        startHHMM: string;
        endHHMM: string;
        startIso: string;
        endIso: string;
        startMs: number;
        endMs: number;
        durationSec: number;
        error: string | null;
        overlapsWithId?: string;
        overlapsLabel?: string;
      }>,
      validSegments: [] as SleepAwakeSegment[],
      awakeSeconds: 0,
      hasBlockingError: false,
    };

    if (!startInput || !endInput || previewInBedSec <= 0) return empty;
    const sMs = new Date(startInput).getTime();
    const eMs = new Date(endInput).getTime();

    if (awakeMode === 'rough') {
      return {
        ...empty,
        awakeSeconds: Math.max(0, Math.round(roughAwakeMin * 60)),
      };
    }

    const rows = awakeDrafts.map((d) => {
      const startIso = resolveClockWithinSleepWindow(d.startHHMM, sMs);
      const stMs = new Date(startIso).getTime();
      const endIso = resolveClockWithinSleepWindow(d.endHHMM, sMs, stMs);
      const enMs = new Date(endIso).getTime();
      const durationSec = Math.max(0, Math.round((enMs - stMs) / 1000));
      let error: string | null = null;
      if (enMs <= stMs) {
        error = 'Awake end must be after start.';
      } else if (stMs <= sMs) {
        error = 'Starts before or at bedtime — move bedtime earlier or trim.';
      } else if (enMs >= eMs) {
        error = 'Reaches or passes wake time — move wake time later or trim.';
      }
      return {
        ...d,
        startIso,
        endIso,
        startMs: stMs,
        endMs: enMs,
        durationSec,
        error,
      };
    });

    // Detect overlaps between valid awake windows
    const sortedValid = rows.filter((r) => !r.error).sort((a, b) => a.startMs - b.startMs);
    for (let i = 1; i < sortedValid.length; i++) {
      const prev = sortedValid[i - 1];
      const cur = sortedValid[i];
      if (cur.startMs < prev.endMs) {
        const target = rows.find((r) => r.id === cur.id);
        if (target) {
          target.error = `Overlaps with ${formatSleepTimeShort(prev.startIso)} – ${formatSleepTimeShort(prev.endIso)}.`;
          (target as any).overlapsWithId = prev.id;
          (target as any).overlapsLabel = `${formatSleepTimeShort(Math.min(prev.startMs, cur.startMs) === prev.startMs ? prev.startIso : cur.startIso)} – ${formatSleepTimeShort(Math.max(prev.endMs, cur.endMs) === prev.endMs ? prev.endIso : cur.endIso)}`;
        }
      }
    }

    const validSegments = sortedValid
      .filter((r) => !rows.find((orig) => orig.id === r.id)?.error)
      .map((r) => ({ started_at: r.startIso, ended_at: r.endIso }));
    const awakeSeconds = validSegments.reduce(
      (sum, seg) => sum + Math.round((new Date(seg.ended_at).getTime() - new Date(seg.started_at).getTime()) / 1000),
      0
    );

    return {
      rows,
      validSegments,
      awakeSeconds,
      hasBlockingError: rows.some((r) => Boolean(r.error)),
    };
  }, [awakeMode, awakeDrafts, roughAwakeMin, startInput, endInput, previewInBedSec]);

  const previewAwakeSec = resolvedAwakeState.awakeSeconds;
  const previewDurationSec = Math.max(0, previewInBedSec - previewAwakeSec);

  const addAwakeDraftWindow = () => {
    const sMs = startInput ? new Date(startInput).getTime() : Date.now() - 8 * 3600_000;
    const eMs = endInput ? new Date(endInput).getTime() : Date.now();
    const midMs = Math.round((sMs + eMs) / 2);
    const defaultStart = new Date(midMs - 15 * 60_000);
    const defaultEnd = new Date(Math.min(eMs - 15 * 60_000, midMs + 15 * 60_000));
    setShowAwakeSection(true);
    setAwakeMode('exact');
    setAwakeDrafts((prev) => [
      ...prev,
      {
        id: `aw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        startHHMM: extractTimeValue(toLocalDateTimeInput(defaultStart)),
        endHHMM: extractTimeValue(toLocalDateTimeInput(defaultEnd)),
      },
    ]);
  };

  const nudgeAwakeDraft = (id: string, which: 'startHHMM' | 'endHHMM', deltaMin: number) => {
    setAwakeDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const [h, m] = row[which].split(':').map(Number);
        if (!Number.isFinite(h) || !Number.isFinite(m)) return row;
        const total = (((h * 60 + m + deltaMin) % 1440) + 1440) % 1440;
        const nh = String(Math.floor(total / 60)).padStart(2, '0');
        const nm = String(total % 60).padStart(2, '0');
        return { ...row, [which]: `${nh}:${nm}` };
      })
    );
  };

  const trimAwakeDraftToBounds = (id: string) => {
    if (!startInput || !endInput) return;
    const sMs = new Date(startInput).getTime();
    const eMs = new Date(endInput).getTime();
    const row = resolvedAwakeState.rows.find((r) => r.id === id);
    if (!row) return;
    const clampedStart = Math.max(sMs + 5 * 60_000, Math.min(eMs - 10 * 60_000, row.startMs));
    const clampedEnd = Math.max(clampedStart + 5 * 60_000, Math.min(eMs - 5 * 60_000, row.endMs));
    setAwakeDrafts((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              startHHMM: extractTimeValue(toLocalDateTimeInput(new Date(clampedStart))),
              endHHMM: extractTimeValue(toLocalDateTimeInput(new Date(clampedEnd))),
            }
          : d
      )
    );
  };

  const mergeOverlappingAwakeDraft = (rowId: string, otherId: string) => {
    const a = resolvedAwakeState.rows.find((r) => r.id === rowId);
    const b = resolvedAwakeState.rows.find((r) => r.id === otherId);
    if (!a || !b) return;
    const mergedStart = Math.min(a.startMs, b.startMs);
    const mergedEnd = Math.max(a.endMs, b.endMs);
    setAwakeDrafts((prev) =>
      prev
        .filter((d) => d.id !== rowId)
        .map((d) =>
          d.id === otherId
            ? {
                ...d,
                startHHMM: extractTimeValue(toLocalDateTimeInput(new Date(mergedStart))),
                endHHMM: extractTimeValue(toLocalDateTimeInput(new Date(mergedEnd))),
              }
            : d
        )
    );
  };

  const previewWakeDate = useMemo(() => {
    if (!endInput) return selectedDateStr;
    return computeWakeDateKey(new Date(endInput).toISOString());
  }, [endInput, selectedDateStr]);

  const overlappingSessions = useMemo(() => {
    if (!showForm || !startInput || !endInput || previewInBedSec <= 0) return [];
    return findOverlappingSleepSessions(
      new Date(startInput).toISOString(),
      new Date(endInput).toISOString(),
      sessions,
      editingId
    );
  }, [showForm, startInput, endInput, previewInBedSec, sessions, editingId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.id) return;
    if (previewInBedSec <= 0) {
      setErrorMsg('Wake time must be after sleep start time.');
      return;
    }
    if (previewInBedSec > 20 * 3600) {
      setErrorMsg('Single sleep session cannot exceed 20 hours.');
      return;
    }
    if (awakeMode === 'exact' && resolvedAwakeState.hasBlockingError) {
      setErrorMsg('Fix or remove the highlighted awake window before saving.');
      return;
    }
    if (previewDurationSec < 300) {
      setErrorMsg('Net sleep must be at least 5 minutes.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const startedIso = new Date(startInput).toISOString();
      const endedIso = new Date(endInput).toISOString();
      const replaceIds = !editingId ? overlappingSessions.map((ov) => ov.id) : [];

      await saveSleepSessionAtomic(profile.id, {
        session_id: editingId,
        started_at: startedIso,
        ended_at: endedIso,
        quality_rating: qualityRating,
        notes: notesInput,
        source: 'sleep_tracker',
        awake_segments: awakeMode === 'exact' ? resolvedAwakeState.validSegments : [],
        awake_seconds: awakeMode === 'rough' ? previewAwakeSec : undefined,
        replace_overlapping_ids: replaceIds,
      });

      setShowForm(false);
      setEditingId(null);
      setSelectedDateStr(previewWakeDate);
      const wakeDt = parseDateKeyLocal(previewWakeDate);
      if (wakeDt.getFullYear() !== year || wakeDt.getMonth() !== month) {
        setViewMonthDate(new Date(wakeDt.getFullYear(), wakeDt.getMonth(), 1));
      } else {
        await loadMonth();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save sleep session.');
    } finally {
      setSaving(false);
    }
  };

  const handleMergePair = async (firstId: string, secondId: string) => {
    if (!profile?.id) return;
    const key = `${firstId}:${secondId}`;
    setMergingPairKey(key);
    setErrorMsg(null);
    try {
      await mergeSleepSessionsAtomic(profile.id, firstId, secondId, selectedDateStr);
      await loadMonth();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not merge sleep sessions.');
    } finally {
      setMergingPairKey(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!profile?.id) return;
    try {
      await deleteSleepSession(profile.id, id);
      if (editingId === id) {
        setShowForm(false);
        setEditingId(null);
      }
      await loadMonth();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not delete sleep session.');
    }
  };

  const selectedDateLabel = parseDateKeyLocal(selectedDateStr).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  // Compact bar strip for the last 14 days ending today (or month end for past months)
  const barDays = useMemo(() => {
    const endDay =
      year === currentDate.getFullYear() && month === currentDate.getMonth()
        ? currentDate.getDate()
        : monthDates.length;
    const startIdx = Math.max(0, endDay - 14);
    return monthDates.slice(startIdx, endDay);
  }, [monthDates, year, month, currentDate]);

  return (
    <div className="fb-sleep-page">
      {/* Top Bar */}
      <div className="fb-workspace-topbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <button type="button" className="fb-ghost-pill-btn" onClick={onBack}>
            <ChevronLeftIcon size={15} />
            <span>Back</span>
          </button>

          <div>
            <p className="fb-analysis-eyebrow">Recovery &amp; Rest</p>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--fb-text)' }}>
              Sleep Tracking
            </h1>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <div className="fb-week-switcher">
            <button
              type="button"
              className="fb-week-nav-btn"
              onClick={() => handleShiftMonth(-1)}
              aria-label="Previous month"
            >
              <ChevronLeftIcon size={15} />
            </button>
            <span className="fb-week-label">{monthTitle}</span>
            <button
              type="button"
              className="fb-week-nav-btn"
              onClick={() => handleShiftMonth(1)}
              disabled={isCurrentOrFutureMonth}
              aria-label="Next month"
            >
              <ChevronRightIcon size={15} />
            </button>
          </div>

          <button type="button" className="fb-sleep-primary-btn" onClick={() => openNewForm('night')}>
            <PlusIcon size={14} />
            <span>Log Sleep</span>
          </button>
        </div>
      </div>

      {/* Monthly KPI Ribbon */}
      <div className="fb-kpi-strip" style={{ marginBottom: 18 }}>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Avg Daily Sleep</div>
          <div className="fb-kpi-value">
            {summary.daysLogged > 0 ? formatSleepDuration(summary.avgDailySleepSeconds) : '—'}
          </div>
          <div className="fb-kpi-sub">By wake day (incl. naps)</div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Days Logged</div>
          <div className="fb-kpi-value">
            {summary.daysLogged} / {elapsedDays}
          </div>
          <div className="fb-kpi-sub">
            {year === currentDate.getFullYear() && month === currentDate.getMonth()
              ? 'Elapsed days this month'
              : `Days in ${viewMonthDate.toLocaleDateString('en-US', { month: 'short' })}`}
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Avg Quality</div>
          <div className="fb-kpi-value" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {summary.avgQualityRating !== null ? (
              <>
                <StarIcon size={16} filled style={{ color: 'var(--fb-warning)' }} />
                <span>{summary.avgQualityRating}/5</span>
              </>
            ) : (
              '—'
            )}
          </div>
          <div className="fb-kpi-sub">
            {summary.avgQualityRating !== null
              ? SLEEP_QUALITY_LABELS[Math.round(summary.avgQualityRating)] || 'Self-rating'
              : 'Optional self-rating'}
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Daytime Naps</div>
          <div className="fb-kpi-value">{summary.totalNapsCount}</div>
          <div className="fb-kpi-sub">
            {summary.totalNapSeconds > 0
              ? `${formatSleepDuration(summary.totalNapSeconds)} total`
              : 'No naps logged'}
          </div>
        </div>
      </div>

      {/* 2-Pane Desktop / Stacked Mobile Workspace */}
      <div className="fb-sleep-grid">
        {/* Left Pane: Calendar + 14-Day Duration Strip */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div className="fb-sleep-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
              <div style={{ minWidth: 0 }}>
                <p className="fb-analysis-eyebrow">Monthly Overview</p>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                  Sleep Calendar
                </h2>
                <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
                  Grouped by wake-up date
                </p>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: 'var(--fb-accent-text)',
                  background: 'var(--fb-accent-soft)',
                  padding: '4px 9px',
                  borderRadius: 999,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                Goal {formatGoalLabel(sleepGoalHours)}
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                gap: 6,
                marginBottom: 8,
                textAlign: 'center',
              }}
            >
              {WEEK_HEADERS.map((h) => (
                <div key={h} style={{ fontSize: 11, fontWeight: 700, color: 'var(--fb-text-muted)', textTransform: 'uppercase' }}>
                  {h}
                </div>
              ))}
            </div>

            <div className="fb-sleep-cal-grid">
              {Array.from({ length: leadingBlanks }).map((_, i) => (
                <div key={`sb-${i}`} aria-hidden="true" />
              ))}

              {monthDates.map(({ dateStr, dayNumber }) => {
                const totalSec = summary.dailyTotalsSeconds[dateStr] || 0;
                const isSelected = dateStr === selectedDateStr;
                const isToday = dateStr === todayKey;
                const compactDuration = totalSec > 0 ? formatSleepDuration(totalSec) : '';
                const cls = getSleepCellClass(totalSec, sleepGoalHours);

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => setSelectedDateStr(dateStr)}
                    title={totalSec > 0 ? `${formatShortMonthDay(dateStr)}: ${compactDuration}` : formatShortMonthDay(dateStr)}
                    className={`fb-sleep-cal-cell ${cls} ${isSelected ? 'is-selected' : ''} ${
                      dateStr > todayKey ? 'is-future' : ''
                    }`}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: isToday || isSelected ? 800 : 700,
                        color: isToday ? 'var(--fb-accent)' : 'var(--fb-text)',
                        lineHeight: 1,
                      }}
                    >
                      {dayNumber}
                    </span>
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 700,
                        color: totalSec > 0 ? 'var(--fb-text-secondary)' : 'var(--fb-text-muted)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {compactDuration || '—'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 12,
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--fb-border)',
                fontSize: 11.5,
                color: 'var(--fb-text-secondary)',
              }}
            >
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-success)' }} />
                {goodThresholdHrs}h+ (near {formatGoalLabel(sleepGoalHours)} goal)
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-info)' }} />
                {fairThresholdHrs}–{goodThresholdHrs}h
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-warning)' }} />
                Under {fairThresholdHrs}h
              </span>
            </div>
          </div>

          {/* 14-Day Duration Bar Strip */}
          <div className="fb-sleep-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
              <div>
                <p className="fb-analysis-eyebrow">Recent Trend (14 Days)</p>
                <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                  Daily Total Sleep
                </h3>
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--fb-accent-text)' }}>
                Goal: {formatGoalLabel(sleepGoalHours)}
              </span>
            </div>
            <div className="fb-chart-shell">
              {(() => {
                const maxAxisHrs = Math.max(10, Math.ceil(sleepGoalHours + 2));
                const chartTop = 20;
                const chartBottom = 114;
                const chartH = chartBottom - chartTop;
                const goalY = chartBottom - (Math.min(maxAxisHrs, sleepGoalHours) / maxAxisHrs) * chartH;
                const goodSec = sleepGoalHours * 0.875 * 3600;
                const fairSec = sleepGoalHours * 0.6875 * 3600;
                return (
                  <svg viewBox="0 0 600 148" className="fb-chart-svg is-compact" role="img" aria-label="Daily sleep duration bars">
                    <line x1={38} y1={chartTop} x2={534} y2={chartTop} stroke="var(--fb-border)" strokeDasharray="2 4" />
                    <line x1={38} y1={chartTop + chartH / 2} x2={534} y2={chartTop + chartH / 2} stroke="var(--fb-border)" strokeDasharray="2 4" />
                    <line x1={38} y1={chartBottom} x2={534} y2={chartBottom} stroke="var(--fb-border)" />
                    <text x={30} y={chartTop + 4} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">{maxAxisHrs}h</text>
                    <text x={30} y={chartTop + chartH / 2 + 4} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">{maxAxisHrs / 2}h</text>
                    <text x={30} y={chartBottom + 4} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">0h</text>

                    {/* Labeled configurable sleep goal line in dedicated right-axis gutter */}
                    <line x1={38} y1={goalY} x2={534} y2={goalY} stroke="var(--fb-accent)" strokeDasharray="4 4" opacity={0.75} />
                    <rect x={540} y={goalY - 9} width={56} height={18} rx={5} fill="var(--fb-accent-soft)" />
                    <text x={568} y={goalY + 3.5} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="var(--fb-accent-text)">
                      {formatGoalLabel(sleepGoalHours)} goal
                    </text>

                    {barDays.map((m, idx) => {
                      const slotW = (534 - 38) / Math.max(1, barDays.length);
                      const barW = Math.min(22, slotW * 0.58);
                      const cx = 38 + idx * slotW + slotW / 2;
                      const totalSec = summary.dailyTotalsSeconds[m.dateStr] || 0;
                      const inBedSec = summary.dailyInBedSeconds[m.dateStr] || totalSec;
                      const awakeSec = summary.dailyAwakeSeconds[m.dateStr] || 0;
                      const hrs = totalSec / 3600;
                      const inBedHrs = inBedSec / 3600;
                      const barH = hrs > 0 ? Math.max(4, (Math.min(maxAxisHrs, hrs) / maxAxisHrs) * chartH) : 0;
                      const inBedH = inBedHrs > 0 ? Math.max(barH, (Math.min(maxAxisHrs, inBedHrs) / maxAxisHrs) * chartH) : 0;
                      const effPct = inBedSec > 0 ? Math.round((totalSec / inBedSec) * 100) : null;
                      const isSel = m.dateStr === selectedDateStr;
                      const fill = totalSec >= goodSec ? 'var(--fb-success)' : totalSec >= fairSec ? 'var(--fb-info)' : 'var(--fb-warning)';
                      const showLabel = isSel || idx === barDays.length - 1 || idx % 2 === 0;
                      const shortLbl = m.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                      return (
                        <g
                          key={m.dateStr}
                          className="fb-chart-day-col"
                          onClick={() => setSelectedDateStr(m.dateStr)}
                          style={{ cursor: 'pointer' }}
                        >
                          <title>
                            {shortLbl}: {totalSec > 0
                              ? awakeSec > 0
                                ? `${formatSleepDuration(totalSec)} asleep / ${formatSleepDuration(inBedSec)} in bed · ${effPct}% efficiency`
                                : formatSleepDuration(totalSec)
                              : 'No sleep logged'}
                          </title>
                          <rect x={38 + idx * slotW} y={12} width={slotW} height={128} fill="transparent" />
                          {awakeSec > 0 && inBedH > barH && (
                            <rect
                              x={cx - barW / 2}
                              y={chartBottom - inBedH}
                              width={barW}
                              height={inBedH - barH + 2}
                              rx={4}
                              fill={fill}
                              opacity={isSel ? 0.28 : 0.18}
                            />
                          )}
                          {barH > 0 ? (
                            <rect
                              x={cx - barW / 2}
                              y={chartBottom - barH}
                              width={barW}
                              height={barH}
                              rx={4}
                              fill={fill}
                              opacity={isSel ? 1 : 0.8}
                            />
                          ) : (
                            <rect x={cx - barW / 2} y={chartBottom - 3} width={barW} height={3} rx={1.5} fill="var(--fb-border-strong)" opacity={0.5} />
                          )}
                          {showLabel && (
                            <text
                              x={cx}
                              y={134}
                              textAnchor="middle"
                              fontSize={10}
                              fontWeight={isSel ? 800 : 600}
                              fill={isSel ? 'var(--fb-accent)' : 'var(--fb-text-muted)'}
                            >
                              {idx === barDays.length - 1 || idx === 0 || isSel ? shortLbl : m.dayNumber}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                );
              })()}
            </div>
          </div>
        </div>

        {/* Right Pane: Sticky Day Inspector + Sleep Rhythm Card */}
        <div className="fb-sleep-inspector" style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <aside className="fb-sleep-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 14 }}>
              <div>
                <p className="fb-analysis-eyebrow">Day Inspector</p>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                  {selectedDateLabel}
                </h2>
                <div style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
                  {selectedDayTotalSec > 0
                    ? `${formatSleepDuration(selectedDayTotalSec)} total · ${selectedDaySessions.length} ${selectedDaySessions.length === 1 ? 'session' : 'sessions'}`
                    : 'No sessions recorded yet'}
                </div>
              </div>

              <button type="button" className="fb-ghost-pill-btn" onClick={() => openNewForm('night')}>
                <PlusIcon size={13} />
                <span>Add</span>
              </button>
            </div>

            {/* Quick presets always accessible */}
            <div className="fb-sleep-preset-row" style={{ marginBottom: 14 }}>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => openNewForm('night')}>
                + Night Sleep ({formatGoalLabel(sleepGoalHours)})
              </button>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => openNewForm('afternoon')}>
                + Afternoon Nap
              </button>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => openNewForm('power')}>
                + Evening Nap (30m)
              </button>
            </div>

            {errorMsg && !showForm && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'var(--fb-danger-bg)',
                  border: '1px solid var(--fb-danger-border)',
                  color: 'var(--fb-danger-text)',
                  fontSize: 12.5,
                  marginBottom: 12,
                }}
              >
                {errorMsg}
              </div>
            )}

            {/* Sessions List */}
            {loading && sessions.length === 0 ? (
              <div style={{ padding: '28px 0', textAlign: 'center', fontSize: 13, color: 'var(--fb-text-muted)' }}>
                Loading sleep sessions…
              </div>
            ) : selectedDaySessions.length === 0 ? (
              <div
                style={{
                  padding: '22px 14px',
                  borderRadius: 14,
                  border: '1px dashed var(--fb-border)',
                  background: 'var(--fb-surface-2)',
                  textAlign: 'center',
                  fontSize: 12.5,
                  color: 'var(--fb-text-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <span>Tap a preset above or log a custom sleep window.</span>
                <button type="button" className="fb-sleep-primary-btn" onClick={() => openNewForm('night')}>
                  <PlusIcon size={13} />
                  <span>Log Sleep for {formatShortMonthDay(selectedDateStr)}</span>
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {mergeablePairs.map((pair) => {
                  const pKey = `${pair.first.id}:${pair.second.id}`;
                  const isBusy = mergingPairKey === pKey;
                  return (
                    <div key={pKey} className="fb-sleep-merge-banner">
                      <span>
                        <strong>Split night detected</strong> ({formatSleepDuration(pair.gapSeconds)} gap between logs).
                      </span>
                      <button
                        type="button"
                        className="fb-sleep-primary-btn"
                        style={{ padding: '6px 10px', fontSize: 11.5, minHeight: 30 }}
                        disabled={isBusy}
                        onClick={() => handleMergePair(pair.first.id, pair.second.id)}
                      >
                        {isBusy ? 'Merging…' : 'Merge into 1 night'}
                      </button>
                    </div>
                  );
                })}
                {selectedDaySessions.map((s) => {
                  const isNight = isNightSleepSession(s);
                  const inBedSec = getSleepInBedSeconds(s);
                  const awakeSec = getSleepAwakeSeconds(s);
                  const exactAwake = normalizeAwakeSegments(s.awake_segments);
                  const effPct = getSleepEfficiencyPct(s);
                  const asleepSlices =
                    exactAwake.length > 0 && inBedSec > 0
                      ? deriveAsleepSegments(s.started_at, s.ended_at, exactAwake)
                      : [];
                  const sStartMs = new Date(s.started_at).getTime();
                  return (
                    <div key={s.id} className="fb-sleep-session-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: 9,
                              background: isNight ? sleepAccent.soft : 'var(--fb-accent-soft)',
                              color: isNight ? sleepAccent.solid : 'var(--fb-accent-text)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {isNight ? <MoonIcon size={15} /> : <SunIcon size={15} />}
                          </span>
                          <div>
                            <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--fb-text)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span>{isNight ? 'Night Sleep' : 'Nap'}</span>
                              <span style={{ color: 'var(--fb-accent)', fontVariantNumeric: 'tabular-nums' }}>
                                {formatSleepDuration(s.duration_seconds)}
                              </span>
                              {awakeSec > 0 && (
                                <span className="fb-sleep-chip">
                                  {exactAwake.length > 0
                                    ? `Awake ${formatSleepDuration(awakeSec)} (${exactAwake.length}×)`
                                    : `~${formatSleepDuration(awakeSec)} awake`}
                                </span>
                              )}
                              {s.source === 'timeline' && (
                                <span
                                  style={{
                                    fontSize: 10,
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    background: 'var(--fb-surface)',
                                    border: '1px solid var(--fb-border)',
                                    color: 'var(--fb-text-secondary)',
                                  }}
                                >
                                  From Timeline
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                              {formatSleepDateRangeLabel(s.started_at, s.ended_at)}
                              {awakeSec > 0 && ` · ${formatSleepDuration(inBedSec)} in bed${effPct !== null ? ` (${effPct}%)` : ''}`}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            onClick={() => openEditForm(s)}
                            aria-label="Edit sleep session"
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: 8,
                              border: '1px solid var(--fb-border)',
                              background: 'var(--fb-surface)',
                              color: 'var(--fb-text-secondary)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                            }}
                          >
                            <PencilIcon size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(s.id)}
                            aria-label="Delete sleep session"
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: 8,
                              border: '1px solid var(--fb-border)',
                              background: 'var(--fb-surface)',
                              color: 'var(--fb-danger-text)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                            }}
                          >
                            <TrashIcon size={13} />
                          </button>
                        </div>
                      </div>

                      {asleepSlices.length > 1 && inBedSec > 0 && (
                        <div className="fb-sleep-mini-bar" aria-hidden="true">
                          {asleepSlices.map((sl, idx) => {
                            const leftPct = Math.max(0, ((new Date(sl.started_at).getTime() - sStartMs) / (inBedSec * 1000)) * 100);
                            const widthPct = Math.max(2, ((new Date(sl.ended_at).getTime() - new Date(sl.started_at).getTime()) / (inBedSec * 1000)) * 100);
                            return (
                              <span
                                key={idx}
                                className="fb-sleep-mini-bar-fill"
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${Math.min(100 - leftPct, widthPct)}%`,
                                  background: isNight ? sleepAccent.solid : 'var(--fb-accent)',
                                }}
                              />
                            );
                          })}
                        </div>
                      )}

                      {s.quality_rating !== null && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11.5, color: 'var(--fb-warning-text)', fontWeight: 700 }}>
                          {Array.from({ length: 5 }).map((_, idx) => (
                            <StarIcon key={idx} size={12} filled={idx < (s.quality_rating || 0)} style={{ color: 'var(--fb-warning)' }} />
                          ))}
                          <span style={{ marginLeft: 4 }}>{formatSleepQuality(s.quality_rating)}</span>
                        </div>
                      )}

                      {s.notes && (
                        <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', lineHeight: 1.4 }}>
                          {s.notes}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Sleep Rhythm & Goal Card (balances right column) */}
          <section className="fb-sleep-card">
            <p className="fb-analysis-eyebrow">Consistency &amp; Target</p>
            <h3 style={{ margin: '0 0 12px', fontSize: 15.5, fontWeight: 800, color: 'var(--fb-text)' }}>
              Sleep Rhythm
            </h3>

            <div className="fb-sleep-rhythm-grid">
              <div className="fb-sleep-rhythm-tile">
                <span className="fb-sleep-rhythm-label">Avg Bedtime</span>
                <span className="fb-sleep-rhythm-val">{rhythmStats.avgBedtimeLabel || '—'}</span>
              </div>

              <div className="fb-sleep-rhythm-tile">
                <span className="fb-sleep-rhythm-label">Avg Wake Time</span>
                <span className="fb-sleep-rhythm-val">{rhythmStats.avgWakeTimeLabel || '—'}</span>
              </div>

              <div className="fb-sleep-rhythm-tile">
                <span className="fb-sleep-rhythm-label">Daily Goal</span>
                <div className="fb-sleep-goal-row">
                  <span className="fb-sleep-rhythm-val">{formatGoalLabel(sleepGoalHours)}</span>
                  <div style={{ display: 'inline-flex', gap: 4 }}>
                    <button
                      type="button"
                      className="fb-sleep-goal-btn"
                      onClick={() => adjustSleepGoal(-0.5)}
                      disabled={sleepGoalHours <= 5}
                      aria-label="Decrease sleep goal by 30 minutes"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className="fb-sleep-goal-btn"
                      onClick={() => adjustSleepGoal(0.5)}
                      disabled={sleepGoalHours >= 12}
                      aria-label="Increase sleep goal by 30 minutes"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="fb-sleep-rhythm-tile">
                <span className="fb-sleep-rhythm-label">7-Day Balance</span>
                <span
                  className="fb-sleep-rhythm-val"
                  style={{
                    color:
                      rhythmStats.daysLoggedInWindow === 0
                        ? 'var(--fb-text-muted)'
                        : rhythmStats.weeklyBalanceSeconds >= 0
                        ? 'var(--fb-success-text)'
                        : 'var(--fb-warning-text)',
                  }}
                >
                  {rhythmStats.daysLoggedInWindow === 0
                    ? '—'
                    : `${rhythmStats.weeklyBalanceSeconds >= 0 ? '+' : '−'}${formatSleepDuration(
                        Math.abs(rhythmStats.weeklyBalanceSeconds)
                      )}`}
                </span>
              </div>

              <div className="fb-sleep-rhythm-tile" style={{ gridColumn: '1 / -1', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <span className="fb-sleep-rhythm-label" style={{ display: 'block' }}>Sleep Efficiency (Nights)</span>
                  <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>Actual asleep ÷ time in bed · 85%+ is solid</span>
                </div>
                <span
                  className="fb-sleep-rhythm-val"
                  style={{
                    fontSize: 18,
                    color:
                      rhythmStats.avgSleepEfficiencyPct === null
                        ? 'var(--fb-text-muted)'
                        : rhythmStats.avgSleepEfficiencyPct >= 85
                        ? 'var(--fb-success-text)'
                        : 'var(--fb-warning-text)',
                  }}
                >
                  {rhythmStats.avgSleepEfficiencyPct !== null ? `${rhythmStats.avgSleepEfficiencyPct}%` : '—'}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Redesigned Log / Edit Sleep Composer (Shared 520px desktop / flush 100vw mobile sheet) */}
      {showForm && (
        <PortalModal
          onClose={() => {
            setShowForm(false);
            setEditingId(null);
            setErrorMsg(null);
          }}
          labelledBy="sleep-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
        >
          <form className="fb-sleep-modal" onSubmit={handleSave}>
            <div className="fb-sheet-handle" aria-hidden="true" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <h2 id="sleep-modal-title" style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                {editingId ? 'Edit Sleep' : 'Log Sleep'}
              </h2>
              <button
                type="button"
                className="fb-sheet-close-btn"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setErrorMsg(null);
                }}
                aria-label="Close sleep dialog"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* 3 Equal-Width Preset Cards */}
            <div className="fb-sleep-preset-cards" role="group" aria-label="Sleep presets">
              <button
                type="button"
                className={`fb-sleep-preset-card ${activePreset === 'night' ? 'is-active' : ''}`}
                aria-pressed={activePreset === 'night'}
                onClick={() => applyPresetToForm('night')}
              >
                <span className="fb-sleep-preset-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <MoonIcon size={13} /> Night
                </span>
                <span className="fb-sleep-preset-card-sub">{formatGoalLabel(sleepGoalHours)} default</span>
              </button>
              <button
                type="button"
                className={`fb-sleep-preset-card ${activePreset === 'power' ? 'is-active' : ''}`}
                aria-pressed={activePreset === 'power'}
                onClick={() => applyPresetToForm('power')}
              >
                <span className="fb-sleep-preset-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <SunIcon size={13} /> Power Nap
                </span>
                <span className="fb-sleep-preset-card-sub">30 min</span>
              </button>
              <button
                type="button"
                className={`fb-sleep-preset-card ${activePreset === 'long' ? 'is-active' : ''}`}
                aria-pressed={activePreset === 'long'}
                onClick={() => applyPresetToForm('afternoon')}
              >
                <span className="fb-sleep-preset-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <SunIcon size={13} /> Long Nap
                </span>
                <span className="fb-sleep-preset-card-sub">1 hour</span>
              </button>
            </div>

            {errorMsg && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'var(--fb-danger-bg)',
                  border: '1px solid var(--fb-danger-border)',
                  color: 'var(--fb-danger-text)',
                  fontSize: 12.5,
                }}
              >
                {errorMsg}
              </div>
            )}

            {/* Bedtime → Wake Visual Span Card */}
            <div className="fb-sleep-span-card">
              <div className="fb-sleep-hero-duration">
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums' }}>
                    {previewInBedSec > 0 ? formatSleepDuration(previewDurationSec) : '—'}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-muted)' }}>
                    {previewAwakeSec > 0
                      ? `asleep (${formatSleepDuration(previewInBedSec)} in bed)`
                      : `${formatShortMonthDay(previewWakeDate)} Sleep`}
                  </span>
                </div>
                {previewInBedSec > 0 && (
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 700,
                      padding: '3px 9px',
                      borderRadius: 999,
                      background:
                        previewDurationSec >= sleepGoalHours * 0.875 * 3600
                          ? 'var(--fb-success-bg)'
                          : 'var(--fb-surface)',
                      color:
                        previewDurationSec >= sleepGoalHours * 0.875 * 3600
                          ? 'var(--fb-success-text)'
                          : 'var(--fb-text-secondary)',
                    }}
                  >
                    {previewAwakeSec > 0
                      ? `${Math.round((previewDurationSec / previewInBedSec) * 100)}% eff`
                      : previewDurationSec >= sleepGoalHours * 3600
                      ? `Meets ${formatGoalLabel(sleepGoalHours)} goal`
                      : `${formatSleepDuration(Math.max(0, sleepGoalHours * 3600 - previewDurationSec))} under goal`}
                  </span>
                )}
              </div>

              {usedRhythmDefaults && activePreset === 'night' && !editingId && (
                <div style={{ fontSize: 11, color: 'var(--fb-accent-text)', fontWeight: 600, marginTop: -6 }}>
                  Pre-filled from your 7-day average sleep rhythm
                </div>
              )}

              {/* Live-punched visual span bar showing awake gaps */}
              <div className="fb-sleep-span-bar" aria-hidden="true">
                {(() => {
                  if (!startInput || !endInput || previewInBedSec <= 0) return null;
                  const sMs = new Date(startInput).getTime();
                  const eMs = new Date(endInput).getTime();
                  if (awakeMode === 'exact' && resolvedAwakeState.validSegments.length > 0) {
                    const slices = deriveAsleepSegments(
                      new Date(sMs).toISOString(),
                      new Date(eMs).toISOString(),
                      resolvedAwakeState.validSegments
                    );
                    return slices.map((sl, i) => {
                      const l = Math.max(0, ((new Date(sl.started_at).getTime() - sMs) / (previewInBedSec * 1000)) * 100);
                      const w = Math.max(1.5, ((new Date(sl.ended_at).getTime() - new Date(sl.started_at).getTime()) / (previewInBedSec * 1000)) * 100);
                      return (
                        <span
                          key={i}
                          className="fb-sleep-span-seg"
                          style={{
                            left: `${l}%`,
                            width: `${Math.min(100 - l, w)}%`,
                            background: `linear-gradient(90deg, ${sleepAccent.solid} 0%, var(--fb-accent) 100%)`,
                          }}
                        />
                      );
                    });
                  }
                  const fillPct =
                    previewAwakeSec > 0 ? Math.max(4, Math.min(100, (previewDurationSec / previewInBedSec) * 100)) : 100;
                  return (
                    <span
                      className="fb-sleep-span-seg"
                      style={{
                        left: 0,
                        width: `${fillPct}%`,
                        background: `linear-gradient(90deg, ${sleepAccent.solid} 0%, ${sleepAccent.solid}AA 55%, var(--fb-accent) 100%)`,
                      }}
                    />
                  );
                })()}
              </div>

              <div className="fb-sleep-time-grid">
                <div className="fb-sleep-time-col">
                  <label className="fb-sleep-field-label" htmlFor="sleep-start-time" style={{ marginBottom: 0 }}>
                    Fell Asleep
                  </label>
                  <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>
                    {formatRelativeDayLabel(startInput, 'Start')}
                  </span>
                  <input
                    id="sleep-start-time"
                    name="sleepStartTime"
                    type="time"
                    className="fb-sleep-time-input"
                    value={extractTimeValue(startInput)}
                    onChange={(e) => updateStartTime(e.target.value)}
                    required
                  />
                  <div className="fb-sleep-nudge-row">
                    <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeStart(-30)}>−30m</button>
                    <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeStart(30)}>+30m</button>
                  </div>
                </div>

                <div className="fb-sleep-time-col">
                  <label className="fb-sleep-field-label" htmlFor="sleep-end-time" style={{ marginBottom: 0 }}>
                    Woke Up
                  </label>
                  <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>
                    {formatRelativeDayLabel(endInput, 'Wake')}
                  </span>
                  <input
                    id="sleep-end-time"
                    name="sleepEndTime"
                    type="time"
                    className="fb-sleep-time-input"
                    value={extractTimeValue(endInput)}
                    onChange={(e) => updateEndTime(e.target.value)}
                    required
                  />
                  <div className="fb-sleep-nudge-row">
                    <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeEnd(-30)}>−30m</button>
                    <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeEnd(30)}>+30m</button>
                    <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeEnd('now')}>Now</button>
                  </div>
                </div>
              </div>
            </div>

            {overlappingSessions.length > 0 && !editingId && (
              <div className="fb-sleep-warn-banner" role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span>
                  Overlaps existing sleep ({formatSleepDateRangeLabel(
                    overlappingSessions[0].started_at,
                    overlappingSessions[0].ended_at
                  )}).
                </span>
                <div>
                  <button
                    type="button"
                    className="fb-sleep-preset-btn"
                    onClick={() => openEditForm(overlappingSessions[0])}
                  >
                    Edit Existing Log
                  </button>
                </div>
              </div>
            )}

            {/* Mid-Sleep Awake Time (Collapsible — zero friction on uninterrupted nights) */}
            {!showAwakeSection ? (
              <div>
                <button
                  type="button"
                  className="fb-sleep-nudge-btn"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={addAwakeDraftWindow}
                >
                  + Add awake time (woke up in between)
                </button>
              </div>
            ) : (
              <div className="fb-sleep-awake-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="fb-sleep-field-label" style={{ marginBottom: 0 }}>
                    Time Awake in Between
                  </span>
                  <div className="fb-sleep-awake-tabs" role="tablist" aria-label="Awake time input mode">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={awakeMode === 'exact'}
                      className={`fb-sleep-awake-tab ${awakeMode === 'exact' ? 'is-active' : ''}`}
                      onClick={() => setAwakeMode('exact')}
                    >
                      Exact Window(s)
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={awakeMode === 'rough'}
                      className={`fb-sleep-awake-tab ${awakeMode === 'rough' ? 'is-active' : ''}`}
                      onClick={() => setAwakeMode('rough')}
                    >
                      Rough Total
                    </button>
                  </div>
                </div>

                {awakeMode === 'exact' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {resolvedAwakeState.rows.length === 0 && (
                      <div style={{ fontSize: 12, color: 'var(--fb-text-muted)' }}>
                        No exact awake windows added yet.
                      </div>
                    )}
                    {resolvedAwakeState.rows.map((row) => (
                      <div key={row.id} className={`fb-sleep-awake-row ${row.error ? 'has-error' : ''}`}>
                        <div className="fb-sleep-awake-inputs">
                          <input
                            type="time"
                            className="fb-sleep-time-input"
                            style={{ minHeight: 36, fontSize: 13, padding: '4px 8px' }}
                            value={row.startHHMM}
                            aria-label="Awake start time"
                            onChange={(e) =>
                              setAwakeDrafts((prev) =>
                                prev.map((d) => (d.id === row.id ? { ...d, startHHMM: e.target.value } : d))
                              )
                            }
                          />
                          <span style={{ fontSize: 12, color: 'var(--fb-text-muted)', fontWeight: 700 }}>→</span>
                          <input
                            type="time"
                            className="fb-sleep-time-input"
                            style={{ minHeight: 36, fontSize: 13, padding: '4px 8px' }}
                            value={row.endHHMM}
                            aria-label="Awake end time"
                            onChange={(e) =>
                              setAwakeDrafts((prev) =>
                                prev.map((d) => (d.id === row.id ? { ...d, endHHMM: e.target.value } : d))
                              )
                            }
                          />
                          <button
                            type="button"
                            className="fb-sleep-nudge-btn"
                            style={{ minHeight: 32, padding: '0 8px', color: 'var(--fb-danger-text)' }}
                            aria-label="Remove awake window"
                            onClick={() => setAwakeDrafts((prev) => prev.filter((d) => d.id !== row.id))}
                          >
                            ×
                          </button>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeAwakeDraft(row.id, 'startHHMM', -15)}>Start −15m</button>
                            <button type="button" className="fb-sleep-nudge-btn" onClick={() => nudgeAwakeDraft(row.id, 'endHHMM', 15)}>End +15m</button>
                          </div>
                          {!row.error && (
                            <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--fb-warning-text)', fontVariantNumeric: 'tabular-nums' }}>
                              Awake {formatSleepDuration(row.durationSec)}
                            </span>
                          )}
                        </div>

                        {row.error && (
                          <div style={{ fontSize: 11.5, color: 'var(--fb-danger-text)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                            <span>{row.error}</span>
                            {(row as any).overlapsWithId ? (
                              <button
                                type="button"
                                className="fb-sleep-nudge-btn"
                                onClick={() => mergeOverlappingAwakeDraft(row.id, (row as any).overlapsWithId)}
                              >
                                Merge into {(row as any).overlapsLabel}
                              </button>
                            ) : (
                              <button type="button" className="fb-sleep-nudge-btn" onClick={() => trimAwakeDraftToBounds(row.id)}>
                                Trim to Fit
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" className="fb-sleep-nudge-btn" onClick={addAwakeDraftWindow}>
                        + Add another break
                      </button>
                      <button
                        type="button"
                        className="fb-sleep-nudge-btn"
                        onClick={() => {
                          setAwakeDrafts([]);
                          setRoughAwakeMin(0);
                          setShowAwakeSection(false);
                        }}
                      >
                        Clear awake time
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {[15, 30, 45, 60, 90, 120].map((min) => (
                        <button
                          key={min}
                          type="button"
                          className={`fb-sleep-preset-btn ${roughAwakeMin === min ? 'is-active' : ''}`}
                          style={
                            roughAwakeMin === min
                              ? { borderColor: 'var(--fb-accent)', background: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)' }
                              : undefined
                          }
                          onClick={() => setRoughAwakeMin(min)}
                        >
                          {min >= 60 ? `${min % 60 === 0 ? `${min / 60}h` : `${min / 60}h`}` : `${min}m`}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="fb-sleep-goal-btn"
                          onClick={() => setRoughAwakeMin((m) => Math.max(0, m - 15))}
                        >
                          −
                        </button>
                        <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--fb-text)', minWidth: 68, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                          {roughAwakeMin > 0 ? formatSleepDuration(roughAwakeMin * 60) : '0m'}
                        </span>
                        <button
                          type="button"
                          className="fb-sleep-goal-btn"
                          onClick={() => setRoughAwakeMin((m) => Math.min(Math.max(0, Math.floor((previewInBedSec - 300) / 60)), m + 15))}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        className="fb-sleep-nudge-btn"
                        onClick={() => {
                          setRoughAwakeMin(0);
                          setShowAwakeSection(false);
                        }}
                      >
                        Clear
                      </button>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>
                      Rough total deducts from net sleep without inventing fake clock timestamps on Daily Timeline.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* 5-Step Quality Tiles with Visible Labels */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="fb-sleep-field-label" id="sleep-quality-label" style={{ marginBottom: 0 }}>
                  Sleep Quality
                </span>
                <span style={{ fontSize: 12, fontWeight: 700, color: qualityRating ? 'var(--fb-warning-text)' : 'var(--fb-text-muted)' }}>
                  {qualityRating ? formatSleepQuality(qualityRating) : 'Optional'}
                </span>
              </div>
              <div className="fb-sleep-quality-grid" role="group" aria-labelledby="sleep-quality-label">
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = (qualityRating || 0) >= star;
                  return (
                    <button
                      key={star}
                      type="button"
                      className={`fb-sleep-quality-tile ${active ? 'is-active' : ''}`}
                      onClick={() => setQualityRating(qualityRating === star ? null : star)}
                      aria-label={`Rate ${star} out of 5 — ${SLEEP_QUALITY_LABELS[star]}`}
                      aria-pressed={qualityRating === star}
                    >
                      <StarIcon size={16} filled={active} />
                      <span className="fb-sleep-quality-word">{SLEEP_QUALITY_LABELS[star]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Progressive Disclosure: Notes */}
            {showNotesField ? (
              <div>
                <label className="fb-sleep-field-label" htmlFor="sleep-notes">Sleep Note</label>
                <textarea
                  id="sleep-notes"
                  name="sleepNotes"
                  rows={2}
                  className="fb-sleep-input"
                  style={{ resize: 'none' }}
                  placeholder="How did you feel waking up?"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                />
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  className="fb-sleep-nudge-btn"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={() => setShowNotesField(true)}
                >
                  + Add sleep note
                </button>
              </div>
            )}

            {/* Primary CTA (Amber Replace when overlapping!) */}
            {overlappingSessions.length > 0 && !editingId ? (
              <button
                type="submit"
                className="fb-sleep-replace-btn"
                style={{ width: '100%' }}
                disabled={saving || previewDurationSec <= 0}
              >
                {saving ? 'Replacing…' : `Replace Existing Sleep · ${formatSleepDuration(previewDurationSec)}`}
              </button>
            ) : (
              <button
                type="submit"
                className="fb-sleep-primary-btn"
                style={{ width: '100%', minHeight: 46, fontSize: 14, borderRadius: 12 }}
                disabled={saving || previewDurationSec <= 0}
              >
                {saving
                  ? 'Saving…'
                  : editingId
                  ? `Save Changes · ${formatSleepDuration(previewDurationSec)}`
                  : `Save Sleep · ${formatSleepDuration(previewDurationSec)}`}
              </button>
            )}
          </form>
        </PortalModal>
      )}
    </div>
  );
};

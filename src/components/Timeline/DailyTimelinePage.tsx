import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActiveTimelineSession,
  Habit,
  HabitSession,
  Profile,
  SleepSession,
  TimelineCategory,
  TimelineEntry,
  TimelineEntryKind,
  TimelineLayer,
  TimelinePreset,
} from '../../types/database.types';
import {
  buildTimelineDayView,
  createCustomCategory,
  createTimelinePreset,
  createTimelineRecord,
  deleteTimelineBlock,
  deleteTimelinePreset,
  discardActiveTimelineSession,
  fetchActiveTimelineSessions,
  fetchTimelineDayData,
  formatClockTime,
  formatTimelineDuration,
  getActiveSessionElapsedSeconds,
  getDayLocalBounds,
  pauseActiveTimelineSession,
  ProjectedTimelineBlock,
  resumeActiveTimelineSession,
  startActiveTimelineSession,
  stopActiveTimelineSession,
  updateCategoryColor,
  updateTimelineBlock,
} from '../../services/timelineService';
import {
  getSavedAutoHarmonize,
  getSavedTimelinePaletteId,
  getSleepColorFromCategories,
  isValidHexColor,
  resolveTimelineColor,
  setSavedAutoHarmonize,
  setSavedTimelinePaletteId,
  TIMELINE_PALETTE_PACKS,
  TIMELINE_THEME_EVENT,
  TimelinePaletteId,
} from '../../services/timelineColorService';
import { useTheme } from '../../services/themeService';
import { TimelineColorPicker } from './TimelineColorPicker';
import { formatDateKey } from '../../services/streakService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { PortalModal } from '../common/PortalModal';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  HourglassIcon,
  LayersIcon,
  MoonIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  StopwatchIcon,
  StopIcon,
  TagIcon,
  TargetIcon,
  TrashIcon,
} from '../Habits/icons/HabitsIcons';
import { TimelineAnalyticsView } from './TimelineAnalyticsView';
import '../Habits/analysis/macroAnalysis.css';
import '../Sleep/sleep.css';
import './timeline.css';

interface DailyTimelinePageProps {
  profile: Profile;
  onBack: () => void;
  onOpenAnalytics?: () => void;
  onOpenSleep?: () => void;
  initialViewMode?: 'day' | 'analytics';
  onViewModeChange?: (mode: 'day' | 'analytics') => void;
}

function toLocalDateTimeInput(msOrDate: number | Date): string {
  const d = new Date(msOrDate);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatLiveClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export const DailyTimelinePage: React.FC<DailyTimelinePageProps> = ({
  profile,
  onBack,
  onOpenSleep,
  initialViewMode = 'day',
  onViewModeChange,
}) => {
  const { todayKey } = useClock();
  const { resolvedTheme } = useTheme();
  const themeMode: 'dark' | 'light' = resolvedTheme === 'light' ? 'light' : 'dark';

  const [paletteId, setPaletteId] = useState<TimelinePaletteId>(() => getSavedTimelinePaletteId(profile?.id));
  const [autoHarmonize, setAutoHarmonize] = useState<boolean>(() => getSavedAutoHarmonize(profile?.id));

  useEffect(() => {
    setPaletteId(getSavedTimelinePaletteId(profile?.id));
    setAutoHarmonize(getSavedAutoHarmonize(profile?.id));
  }, [profile?.id]);

  useEffect(() => {
    const onThemeChange = () => {
      setPaletteId(getSavedTimelinePaletteId(profile?.id));
      setAutoHarmonize(getSavedAutoHarmonize(profile?.id));
    };
    window.addEventListener(TIMELINE_THEME_EVENT, onThemeChange);
    return () => window.removeEventListener(TIMELINE_THEME_EVENT, onThemeChange);
  }, [profile?.id]);

  const colorOpts = useMemo(
    () => ({ themeMode, paletteId, autoHarmonize }),
    [themeMode, paletteId, autoHarmonize]
  );

  const resolveColor = useCallback(
    (tokenOrHex?: string | null, nameOrKey?: string | null) =>
      resolveTimelineColor(tokenOrHex, nameOrKey, colorOpts),
    [colorOpts]
  );

  const resolveBlockColor = useCallback(
    (b: ProjectedTimelineBlock) =>
      resolveTimelineColor(b.entryColorToken || b.colorToken, b.categoryName, colorOpts),
    [colorOpts]
  );

  const [selectedDateStr, setSelectedDateStr] = useState<string>(todayKey);
  const [entries, setEntries] = useState<TimelineEntry[]>([]);
  const [sleepSessions, setSleepSessions] = useState<SleepSession[]>([]);
  const [habitSessions, setHabitSessions] = useState<HabitSession[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [categories, setCategories] = useState<TimelineCategory[]>([]);
  const [presets, setPresets] = useState<TimelinePreset[]>([]);
  const [activeTimers, setActiveTimers] = useState<ActiveTimelineSession[]>([]);
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Right-pane inspector / edit form
  const [selectedBlock, setSelectedBlock] = useState<ProjectedTimelineBlock | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editKind, setEditKind] = useState<TimelineEntryKind>('activity');
  const [editLayer, setEditLayer] = useState<TimelineLayer>('primary');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editColorOverride, setEditColorOverride] = useState<string | null>(null);
  const [showEditColorPicker, setShowEditColorPicker] = useState(false);
  const [convertHitlist, setConvertHitlist] = useState(false);

  // Quick Add / Activity Timer / Countdown / Retrospective Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState<'manual' | 'timer' | 'countdown'>('manual');
  const [addTitle, setAddTitle] = useState('');
  const [addCategoryId, setAddCategoryId] = useState('');
  const [addPresetId, setAddPresetId] = useState('');
  const [addKind, setAddKind] = useState<TimelineEntryKind>('activity');
  const [addLayer, setAddLayer] = useState<TimelineLayer>('primary');
  const [addStart, setAddStart] = useState('');
  const [addEnd, setAddEnd] = useState('');
  const [addCountdownMin, setAddCountdownMin] = useState(30);
  const [addNotes, setAddNotes] = useState('');
  const [addColorOverride, setAddColorOverride] = useState<string | null>(null);
  const [showAddColorPicker, setShowAddColorPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  // Stop & Classify Modal (for Quick Stopwatch & Overrun Recovery)
  const [stoppingTimer, setStoppingTimer] = useState<ActiveTimelineSession | null>(null);
  const [stopTitle, setStopTitle] = useState('');
  const [stopCategoryId, setStopCategoryId] = useState('');
  const [stopKind, setStopKind] = useState<TimelineEntryKind>('activity');
  const [stopEndInput, setStopEndInput] = useState('');
  const [stopNotes, setStopNotes] = useState('');

  // Manage Categories & Presets Modal
  const [showManageModal, setShowManageModal] = useState(false);
  const [showAnalytics, setShowAnalyticsState] = useState(initialViewMode === 'analytics');

  const setShowAnalytics = useCallback(
    (next: boolean) => {
      setShowAnalyticsState(next);
      onViewModeChange?.(next ? 'analytics' : 'day');
    },
    [onViewModeChange]
  );

  useEffect(() => {
    setShowAnalyticsState(initialViewMode === 'analytics');
  }, [initialViewMode]);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('purple');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetCatId, setNewPresetCatId] = useState('');
  const [newPresetMin, setNewPresetMin] = useState('');
  const [showAddNotes, setShowAddNotes] = useState(false);
  const [addDateStr, setAddDateStr] = useState<string>(todayKey);
  const [hoveredSeg, setHoveredSeg] = useState<ProjectedTimelineBlock | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth < 640 : false)
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 4000);
  }, []);

  const loadAll = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const [dayData, timers] = await Promise.all([
        fetchTimelineDayData(profile.id, selectedDateStr),
        fetchActiveTimelineSessions(profile.id),
      ]);
      setEntries(dayData.entries);
      setSleepSessions(dayData.sleepSessions);
      setHabitSessions(dayData.habitSessions);
      setHabits(dayData.habits);
      setCategories(dayData.categories);
      setPresets(dayData.presets);
      setActiveTimers(timers);
    } catch (err) {
      console.warn('Error loading timeline:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, selectedDateStr]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const handler = () => loadAll();
    window.addEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, handler);
    window.addEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handler);
    window.addEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handler);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.TIMELINE_UPDATED, handler);
      window.removeEventListener(REALTIME_EVENTS.SLEEP_UPDATED, handler);
      window.removeEventListener(REALTIME_EVENTS.HABIT_SESSIONS_UPDATED, handler);
    };
  }, [loadAll]);

  // Live ticking clock only while at least one timer is RUNNING
  useEffect(() => {
    if (!activeTimers.some((t) => t.status === 'RUNNING')) return;
    const id = setInterval(() => setTickNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeTimers]);

  const dayView = useMemo(
    () =>
      buildTimelineDayView({
        dateStr: selectedDateStr,
        entries,
        sleepSessions,
        habitSessions,
        habits,
        categories,
      }),
    [selectedDateStr, entries, sleepSessions, habitSessions, habits, categories]
  );

  // Interleave Primary blocks + Sleep awake gap connectors + Unknown gaps chronologically
  const chronologicalItems = useMemo(() => {
    const items: Array<
      | { kind: 'block'; sortMs: number; block: ProjectedTimelineBlock }
      | { kind: 'sleep_awake'; sortMs: number; startMs: number; endMs: number; durationSeconds: number; parentBlock: ProjectedTimelineBlock }
      | { kind: 'gap'; sortMs: number; startMs: number; endMs: number; durationSeconds: number }
    > = [];
    dayView.primaryBlocks.forEach((b) => {
      items.push({ kind: 'block', sortMs: b.displayStartMs, block: b });
    });
    const sleepAwakeWindows = dayView.sleepAwakeGaps || [];
    sleepAwakeWindows.forEach((ag) => {
      items.push({
        kind: 'sleep_awake',
        sortMs: ag.startMs,
        startMs: ag.startMs,
        endMs: ag.endMs,
        durationSeconds: ag.durationSeconds,
        parentBlock: ag.parentBlock,
      });
    });
    dayView.gaps.forEach((g) => {
      // Avoid duplicating an Unknown gap directly on top of a recorded mid-sleep awake window
      const coveredByAwake = sleepAwakeWindows.some(
        (ag) => Math.abs(ag.startMs - g.startMs) < 60_000 && Math.abs(ag.endMs - g.endMs) < 60_000
      );
      if (!coveredByAwake) {
        items.push({ kind: 'gap', sortMs: g.startMs, ...g });
      }
    });
    items.sort((a, b) => a.sortMs - b.sortMs);
    return items;
  }, [dayView.primaryBlocks, dayView.gaps, dayView.sleepAwakeGaps]);

  const { startMs: dayStartMs } = useMemo(() => getDayLocalBounds(selectedDateStr), [selectedDateStr]);

  const openBlockInspector = (b: ProjectedTimelineBlock) => {
    setSelectedBlock(b);
    setEditTitle(b.title);
    setEditCategoryId(b.categoryId || '');
    setEditKind(b.entryKind);
    setEditLayer(b.layer);
    setEditStart(toLocalDateTimeInput(new Date(b.originalStartedAt)));
    setEditEnd(toLocalDateTimeInput(new Date(b.originalEndedAt)));
    setEditNotes(b.notes || '');
    setEditColorOverride(b.entryColorToken || null);
    setShowEditColorPicker(false);
    setConvertHitlist(false);
    setErrorMsg(null);
  };

  const openAddModalWithDefaults = (opts: {
    mode?: 'manual' | 'timer' | 'countdown';
    kind?: TimelineEntryKind;
    startMs?: number;
    endMs?: number;
  }) => {
    const nowMs = Date.now();
    const sMs = opts.startMs ?? nowMs - 30 * 60 * 1000;
    const eMs = opts.endMs ?? nowMs;
    const downtimeCat = categories.find((c) => c.system_key === 'downtime');
    const defaultCat = opts.kind === 'downtime' ? downtimeCat : categories.find((c) => c.system_key === 'other') || categories[0];

    setAddMode(opts.mode || 'manual');
    setAddKind(opts.kind || 'activity');
    setAddTitle(opts.kind === 'downtime' ? 'Downtime' : '');
    setAddCategoryId(opts.mode === 'timer' ? '' : (defaultCat?.id || ''));
    setAddPresetId('');
    setAddLayer('primary');
    setAddDateStr(formatDateKey(new Date(sMs)));
    setAddStart(toLocalDateTimeInput(sMs));
    setAddEnd(toLocalDateTimeInput(eMs));
    setAddCountdownMin(30);
    setAddNotes('');
    setShowAddNotes(false);
    setAddColorOverride(null);
    setShowAddColorPicker(false);
    setErrorMsg(null);
    setShowAddModal(true);
  };

  // Activity-only categories for Log Activity (Sleep lives cleanly in Sleep Tracking)
  const activityCategories = useMemo(
    () => categories.filter((c) => c.system_key !== 'sleep' && c.name.toLowerCase() !== 'sleep'),
    [categories]
  );

  const extractHHMM = (dtLocal: string): string => {
    const idx = dtLocal.indexOf('T');
    return idx >= 0 ? dtLocal.slice(idx + 1, idx + 6) : '09:00';
  };

  const applyWhenDateChange = (nextDateStr: string) => {
    setAddDateStr(nextDateStr);
    const sTime = extractHHMM(addStart);
    const eTime = extractHHMM(addEnd);
    const [y, m, d] = nextDateStr.split('-').map(Number);
    const [sh, sm] = sTime.split(':').map(Number);
    const [eh, em] = eTime.split(':').map(Number);
    const sDt = new Date(y, (m || 1) - 1, d || 1, sh || 0, sm || 0);
    const eDt = new Date(y, (m || 1) - 1, d || 1, eh || 0, em || 0);
    if (eDt.getTime() <= sDt.getTime()) {
      eDt.setDate(eDt.getDate() + 1);
    }
    setAddStart(toLocalDateTimeInput(sDt));
    setAddEnd(toLocalDateTimeInput(eDt));
  };

  const applyWhenTimeChange = (which: 'start' | 'end', hhmm: string) => {
    const [hh, mm] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
    const [y, m, d] = addDateStr.split('-').map(Number);
    if (which === 'start') {
      const sDt = new Date(y, (m || 1) - 1, d || 1, hh, mm);
      const prevEnd = addEnd ? new Date(addEnd) : new Date(sDt.getTime() + 30 * 60 * 1000);
      const eDt = new Date(y, (m || 1) - 1, d || 1, prevEnd.getHours(), prevEnd.getMinutes());
      if (eDt.getTime() <= sDt.getTime()) eDt.setDate(eDt.getDate() + 1);
      setAddStart(toLocalDateTimeInput(sDt));
      setAddEnd(toLocalDateTimeInput(eDt));
    } else {
      const sDt = addStart ? new Date(addStart) : new Date(y, (m || 1) - 1, d || 1, 9, 0);
      const eDt = new Date(y, (m || 1) - 1, d || 1, hh, mm);
      if (eDt.getTime() <= sDt.getTime()) eDt.setDate(eDt.getDate() + 1);
      setAddEnd(toLocalDateTimeInput(eDt));
    }
  };

  const isOvernightSpan = useMemo(() => {
    if (!addStart || !addEnd) return false;
    return formatDateKey(new Date(addStart)) !== formatDateKey(new Date(addEnd));
  }, [addStart, addEnd]);

  const titleLooksLikeSleep = /\b(sleep|nap|bedtime|slumber)\b/i.test(addTitle);

  // Quick 1-tap Downtime fill for an Unknown gap
  const handleQuickDowntimeGap = async (startMs: number, endMs: number) => {
    if (!profile?.id) return;
    const downtimeCat = categories.find((c) => c.system_key === 'downtime');
    try {
      await createTimelineRecord(profile.id, {
        category_id: downtimeCat?.id || null,
        category_system_key: 'downtime',
        title: 'Downtime',
        entry_kind: 'downtime',
        layer: 'primary',
        recording_method: 'manual',
        started_at: new Date(startMs).toISOString(),
        ended_at: new Date(endMs).toISOString(),
      });
      showToast('Marked gap as Downtime.');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not fill gap.');
    }
  };

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.id) return;
    setSaving(true);
    setErrorMsg(null);
    const chosenCat = categories.find((c) => c.id === addCategoryId);
    const finalTitle =
      addTitle.trim() ||
      (addMode === 'timer' && !chosenCat
        ? 'Unclassified Activity'
        : addKind === 'downtime'
        ? 'Downtime'
        : chosenCat?.name || 'Activity');

    try {
      if (addMode === 'manual') {
        await createTimelineRecord(profile.id, {
          category_id: chosenCat?.id || null,
          category_system_key: chosenCat?.system_key || null,
          preset_id: addPresetId || null,
          title: finalTitle,
          entry_kind: chosenCat?.system_key === 'downtime' ? 'downtime' : addKind,
          layer: addLayer,
          recording_method: 'manual',
          started_at: new Date(addStart).toISOString(),
          ended_at: new Date(addEnd).toISOString(),
          color_token: addColorOverride || null,
          notes: addNotes || null,
        });
        showToast(chosenCat?.system_key === 'sleep' ? 'Saved to Sleep Tracking & Timeline.' : 'Activity logged.');
      } else {
        const { autoStoppedTitle } = await startActiveTimelineSession(profile.id, {
          category_id: chosenCat?.id || null,
          preset_id: addPresetId || null,
          title: finalTitle,
          entry_kind: chosenCat?.system_key === 'downtime' ? 'downtime' : addKind,
          layer: addLayer,
          recording_method: addMode === 'countdown' ? 'countdown' : 'activity_timer',
          target_countdown_seconds: addMode === 'countdown' ? Math.max(60, addCountdownMin * 60) : null,
          autoStopExistingPrimary: addLayer === 'primary',
        });
        if (autoStoppedTitle) {
          showToast(`Stopped "${autoStoppedTitle}" → started "${finalTitle}".`);
        }
      }
      setShowAddModal(false);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const openStopDialog = (timer: ActiveTimelineSession, suggestedEndMs?: number) => {
    const defaultCat =
      categories.find((c) => c.id === timer.category_id) ||
      categories.find((c) => c.system_key === 'other') ||
      categories[0];
    setStoppingTimer(timer);
    setStopTitle(timer.title || '');
    setStopCategoryId(defaultCat?.id || '');
    setStopKind(timer.entry_kind);
    setStopEndInput(toLocalDateTimeInput(suggestedEndMs ?? Date.now()));
    setStopNotes(timer.notes || '');
  };

  const handleConfirmStop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.id || !stoppingTimer) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const cat = categories.find((c) => c.id === stopCategoryId);
      await stopActiveTimelineSession(profile.id, stoppingTimer, {
        endedAtIso: new Date(stopEndInput).toISOString(),
        title: stopTitle.trim() || (stopKind === 'downtime' ? 'Downtime' : cat?.name || 'Activity'),
        category_id: cat?.id || null,
        category_system_key: cat?.system_key || null,
        entry_kind: cat?.system_key === 'downtime' ? 'downtime' : stopKind,
        layer: stoppingTimer.layer,
        notes: stopNotes || null,
      });
      setStoppingTimer(null);
      showToast(cat?.system_key === 'sleep' ? 'Saved to Sleep Tracking & Timeline.' : 'Saved to Daily Timeline.');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save timer session.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBlockEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.id || !selectedBlock) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const cat = categories.find((c) => c.id === editCategoryId);
      await updateTimelineBlock(profile.id, selectedBlock, {
        title: editTitle,
        category_id: cat?.id || null,
        category_system_key: cat?.system_key || null,
        entry_kind: cat?.system_key === 'downtime' ? 'downtime' : editKind,
        layer: editLayer,
        started_at: new Date(editStart).toISOString(),
        ended_at: new Date(editEnd).toISOString(),
        ...(selectedBlock.source === 'timeline' ? { color_token: editColorOverride } : {}),
        notes: editNotes || null,
        convertHitlistToStandalone: selectedBlock.source === 'hitlist' && convertHitlist,
      });
      showToast('Updated.');
      setSelectedBlock(null);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not update block.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBlock = async () => {
    if (!profile?.id || !selectedBlock) return;
    try {
      await deleteTimelineBlock(profile.id, selectedBlock);
      showToast('Deleted.');
      setSelectedBlock(null);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not delete block.');
    }
  };

  const shiftSelectedDay = (delta: number) => {
    const dt = parseDateKeyLocal(selectedDateStr);
    dt.setDate(dt.getDate() + delta);
    setSelectedDateStr(formatDateKey(dt));
    setSelectedBlock(null);
    setHoveredSeg(null);
  };

  const selectedDateLabel = parseDateKeyLocal(selectedDateStr).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const selectedDateShort = parseDateKeyLocal(selectedDateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });

  const isToday = selectedDateStr === todayKey;
  const activeNonSleepSeconds = Math.max(
    0,
    dayView.totals.recordedActivityPrimarySeconds - dayView.totals.sleepClockSeconds
  );
  const dayLengthSec = Math.max(1, dayView.totals.primaryOccupiedSeconds + dayView.totals.unknownSeconds);
  const nowPct = isToday ? Math.max(0, Math.min(100, ((tickNowMs - dayStartMs) / 86_400_000) * 100)) : null;

  const manualPreviewSec = useMemo(() => {
    if (addMode !== 'manual' || !addStart || !addEnd) return 0;
    const diff = (new Date(addEnd).getTime() - new Date(addStart).getTime()) / 1000;
    return Number.isFinite(diff) && diff > 0 ? Math.round(diff) : 0;
  }, [addMode, addStart, addEnd]);

  const applyQuickManualDuration = (minutes: number | 'now') => {
    if (minutes === 'now') {
      const endMs = Date.now();
      setAddEnd(toLocalDateTimeInput(endMs));
      return;
    }
    const baseMs = addStart ? new Date(addStart).getTime() : Date.now() - minutes * 60 * 1000;
    if (!Number.isFinite(baseMs)) return;
    setAddEnd(toLocalDateTimeInput(baseMs + minutes * 60 * 1000));
  };

  const jumpToBlock = (b: ProjectedTimelineBlock) => {
    openBlockInspector(b);
    const el = document.getElementById(`tl-block-${b.blockId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  if (showAnalytics) {
    return (
      <TimelineAnalyticsView
        profile={profile}
        onBack={() => setShowAnalytics(false)}
        onSelectDate={(dateStr) => {
          setSelectedDateStr(dateStr);
          setSelectedBlock(null);
          setShowAnalytics(false);
        }}
      />
    );
  }

  return (
    <div className="fb-tl-page">
      {/* Top Bar */}
      <div className="fb-workspace-topbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <button type="button" className="fb-ghost-pill-btn" onClick={onBack}>
            <ChevronLeftIcon size={15} />
            <span>Back</span>
          </button>

          <div>
            <p className="fb-analysis-eyebrow">Chronological Day Ledger</p>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--fb-text)' }}>
              Daily Timeline
            </h1>
          </div>
        </div>

        <div className="fb-tl-header-actions">
          <div className="fb-week-switcher">
            <button type="button" className="fb-week-nav-btn" onClick={() => shiftSelectedDay(-1)} aria-label="Previous day">
              <ChevronLeftIcon size={15} />
            </button>
            <span className="fb-week-label">{isToday ? 'Today' : selectedDateLabel}</span>
            <button
              type="button"
              className="fb-week-nav-btn"
              onClick={() => shiftSelectedDay(1)}
              disabled={isToday}
              aria-label="Next day"
            >
              <ChevronRightIcon size={15} />
            </button>
          </div>

          <button type="button" className="fb-ghost-pill-btn" onClick={() => setShowManageModal(true)}>
            <TagIcon size={14} />
            <span>Categories</span>
          </button>

          <button type="button" className="fb-ghost-pill-btn" onClick={() => setShowAnalytics(true)}>
            <ClockIcon size={14} />
            <span>Analytics</span>
          </button>

          <button
            type="button"
            className="fb-ghost-pill-btn"
            onClick={() => openAddModalWithDefaults({ mode: 'timer' })}
          >
            <StopwatchIcon size={14} />
            <span>Start Timer</span>
          </button>

          <button
            type="button"
            className="fb-sleep-primary-btn"
            onClick={() => openAddModalWithDefaults({ mode: 'manual' })}
          >
            <PlusIcon size={14} />
            <span>Log Activity</span>
          </button>
        </div>
      </div>

      {/* Pinned Compact Active Timer Pill when browsing */}
      {activeTimers.length > 0 && !isToday && (() => {
        const primary = activeTimers[0];
        const elapsed = getActiveSessionElapsedSeconds(primary, tickNowMs);
        const isCd = primary.recording_method === 'countdown' && Boolean(primary.target_countdown_seconds);
        const val = isCd ? (primary.target_countdown_seconds || 0) - elapsed : elapsed;
        return (
          <div className="fb-tl-pinned-timer">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span style={{ color: 'var(--fb-accent)', display: 'inline-flex' }}>
                {isCd ? <HourglassIcon size={15} /> : <StopwatchIcon size={15} />}
              </span>
              <strong style={{ color: 'var(--fb-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {primary.title || 'Live Timer'}
              </strong>
              <span style={{ color: 'var(--fb-accent)', fontWeight: 800 }}>
                {val < 0 ? `+${formatLiveClock(Math.abs(val))}` : formatLiveClock(val)}
              </span>
            </div>
            <button
              type="button"
              className="fb-tl-gap-btn"
              onClick={() => setSelectedDateStr(todayKey)}
            >
              Jump to Today
            </button>
          </div>
        );
      })()}

      {toastMsg && (
        <div
          style={{
            padding: '9px 14px',
            borderRadius: 12,
            background: 'var(--fb-accent-soft)',
            border: '1px solid var(--fb-accent-soft-border)',
            color: 'var(--fb-accent-text)',
            fontSize: 12.5,
            fontWeight: 700,
            marginBottom: 14,
          }}
        >
          {toastMsg}
        </div>
      )}

      {/* Active Live Timers (Method A / C Countdown / D Quick Stopwatch) */}
      {activeTimers.map((timer) => {
        const elapsed = getActiveSessionElapsedSeconds(timer, tickNowMs);
        const isCountdown = timer.recording_method === 'countdown' && Boolean(timer.target_countdown_seconds);
        const limitSec = timer.target_countdown_seconds || 0;
        const isOverrun = isCountdown && elapsed > limitSec;
        const remaining = isCountdown ? limitSec - elapsed : 0;
        const plannedEndMs = new Date(timer.started_at).getTime() + limitSec * 1000;

        return (
          <div key={timer.id} className={`fb-tl-live-card ${isOverrun ? 'is-overrun' : ''}`}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    background: isOverrun ? 'var(--fb-warning-bg)' : 'var(--fb-accent-soft)',
                    color: isOverrun ? 'var(--fb-warning-text)' : 'var(--fb-accent-text)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {isCountdown ? <HourglassIcon size={17} /> : <StopwatchIcon size={17} />}
                </span>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--fb-text)' }}>
                    {timer.title || 'Quick Stopwatch (unclassified)'}
                    {timer.layer === 'background' && (
                      <span className="fb-tl-badge" style={{ marginLeft: 8 }}>Background</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                    {timer.status === 'PAUSED' ? 'Paused' : 'Running'} · Started {formatClockTime(timer.started_at)}
                    {isCountdown && ` · Limit ${formatTimelineDuration(limitSec)}`}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: isOverrun ? 'var(--fb-warning-text)' : 'var(--fb-accent)', fontVariantNumeric: 'tabular-nums' }}>
                  {isCountdown
                    ? remaining >= 0
                      ? formatLiveClock(remaining)
                      : `+${formatLiveClock(Math.abs(remaining))}`
                    : formatLiveClock(elapsed)}
                </div>

                {timer.status === 'RUNNING' ? (
                  <button
                    type="button"
                    className="fb-ghost-pill-btn"
                    onClick={() => pauseActiveTimelineSession(profile.id, timer).then(loadAll)}
                  >
                    <PauseIcon size={13} />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="fb-ghost-pill-btn"
                    onClick={() => resumeActiveTimelineSession(profile.id, timer).then(loadAll)}
                  >
                    <PlayIcon size={13} />
                    <span>Resume</span>
                  </button>
                )}

                <button
                  type="button"
                  className="fb-sleep-primary-btn"
                  onClick={() => openStopDialog(timer, isOverrun ? plannedEndMs : Date.now())}
                >
                  <StopIcon size={12} />
                  <span>Stop</span>
                </button>
              </div>
            </div>

            {isOverrun && (
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-warning-text)', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <span>Countdown reached limit — actual elapsed time is still counting.</span>
                <button
                  type="button"
                  className="fb-tl-gap-btn"
                  onClick={() => openStopDialog(timer, plannedEndMs)}
                >
                  End at limit ({formatClockTime(plannedEndMs)})
                </button>
                <button
                  type="button"
                  className="fb-tl-gap-btn"
                  onClick={() => openStopDialog(timer, Date.now())}
                >
                  End now
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* 4 Icon-Accented Summary KPIs (accurate waking vs 24h denominator) */}
      {(() => {
        const hasSleep = dayView.totals.sleepClockSeconds > 0;
        const activeDenom = hasSleep
          ? Math.max(1, dayLengthSec - dayView.totals.sleepClockSeconds)
          : dayLengthSec;
        const activePct = Math.round((activeNonSleepSeconds / activeDenom) * 100);
        const activeDenomLabel = hasSleep ? 'of waking day' : 'of 24h day';
        const sleepColor = getSleepColorFromCategories(categories, colorOpts);
        return (
          <div className="fb-kpi-strip" style={{ marginBottom: 14 }}>
            <div className="fb-kpi-tile">
              <div className="fb-tl-kpi-head">
                <div className="fb-kpi-label">Active Time</div>
                <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)' }}>
                  <ClockIcon size={13} />
                </span>
              </div>
              <div className="fb-kpi-value">{formatTimelineDuration(activeNonSleepSeconds)}</div>
              <div className="fb-kpi-sub">
                {activePct}% {activeDenomLabel}
              </div>
            </div>
            <div className="fb-kpi-tile">
              <div className="fb-tl-kpi-head">
                <div className="fb-kpi-label">Sleep &amp; Downtime</div>
                <span className="fb-tl-kpi-icon" style={{ background: sleepColor.soft, color: sleepColor.solid }}>
                  <MoonIcon size={13} />
                </span>
              </div>
              <div className="fb-kpi-value">
                {formatTimelineDuration(dayView.totals.sleepClockSeconds + dayView.totals.downtimePrimarySeconds)}
              </div>
              <div className="fb-kpi-sub">
                {formatTimelineDuration(dayView.totals.sleepClockSeconds)} sleep ·{' '}
                {formatTimelineDuration(dayView.totals.downtimePrimarySeconds)} downtime
              </div>
            </div>
            <div className="fb-kpi-tile">
              <div className="fb-tl-kpi-head">
                <div className="fb-kpi-label">Untracked Gap</div>
                <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-surface-subtle)', color: 'var(--fb-text-muted)' }}>
                  <HourglassIcon size={13} />
                </span>
              </div>
              <div className="fb-kpi-value">{formatTimelineDuration(dayView.totals.unknownSeconds)}</div>
              <div className="fb-kpi-sub">
                {Math.round((dayView.totals.unknownSeconds / activeDenom) * 100)}% {activeDenomLabel}
              </div>
            </div>
            <div className="fb-kpi-tile">
              <div className="fb-tl-kpi-head">
                <div className="fb-kpi-label">Hitlist Focus</div>
                <span className="fb-tl-kpi-icon" style={{ background: 'var(--fb-success-bg)', color: 'var(--fb-success-text)' }}>
                  <TargetIcon size={13} />
                </span>
              </div>
              <div className="fb-kpi-value">{formatTimelineDuration(dayView.totals.hitlistClockSeconds)}</div>
              <div className="fb-kpi-sub">
                {dayView.totals.backgroundConcurrentSeconds > 0
                  ? `+${formatTimelineDuration(dayView.totals.backgroundConcurrentSeconds)} background`
                  : 'Synced from Hitlist'}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 24-Hour Crisp Segmented Overview Ribbon (uses dynamic theme/category/entry colors) */}
      {(() => {
        const sleepColor = getSleepColorFromCategories(categories, colorOpts);
        const downtimeCatObj = categories.find((c) => c.system_key === 'downtime' || c.name.toLowerCase() === 'downtime');
        const downtimeColor = resolveColor(downtimeCatObj?.color_token || 'brown', 'downtime');
        const hoveredBlockColor = hoveredSeg ? resolveBlockColor(hoveredSeg).solid : null;

        return (
          <div className="fb-tl-card" style={{ marginBottom: 18, padding: '14px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, color: 'var(--fb-text-muted)', marginBottom: isToday ? 18 : 6, fontVariantNumeric: 'tabular-nums' }}>
              {[
                { label: '12 AM', pct: 0 },
                { label: '6 AM', pct: 25 },
                { label: '12 PM', pct: 50 },
                { label: '6 PM', pct: 75 },
                { label: '12 AM', pct: 100 },
              ].map((tick) => {
                const hidesForNow = nowPct !== null && Math.abs(nowPct - tick.pct) < (isMobileViewport ? 14 : 7);
                return (
                  <span key={`${tick.label}-${tick.pct}`} style={{ opacity: hidesForNow ? 0 : 1, transition: 'opacity 140ms ease' }}>
                    {tick.label}
                  </span>
                );
              })}
            </div>
            <div className="fb-tl-ribbon-wrap">
              <div className="fb-tl-ribbon" role="group" aria-label="24-hour day distribution ribbon">
                {dayView.primaryBlocks.map((b) => {
                  const leftPct = Math.max(0, Math.min(100, ((b.displayStartMs - dayStartMs) / 86_400_000) * 100));
                  const widthPct = Math.max(0.7, Math.min(100 - leftPct, ((b.displayEndMs - b.displayStartMs) / 86_400_000) * 100));
                  const bColor = resolveBlockColor(b).solid;
                  return (
                    <button
                      key={b.blockId}
                      type="button"
                      title={`${b.title} · ${formatClockTime(b.displayStartMs)} – ${formatClockTime(b.displayEndMs)} (${formatTimelineDuration(b.durationSeconds)})`}
                      aria-label={`${b.title}, ${formatClockTime(b.displayStartMs)} to ${formatClockTime(b.displayEndMs)}`}
                      className="fb-tl-ribbon-seg"
                      onMouseEnter={() => setHoveredSeg(b)}
                      onMouseLeave={() => setHoveredSeg(null)}
                      onFocus={() => setHoveredSeg(b)}
                      onBlur={() => setHoveredSeg(null)}
                      onClick={() => jumpToBlock(b)}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: bColor,
                        opacity: b.entryKind === 'downtime' ? 0.78 : 0.94,
                      }}
                    />
                  );
                })}
              </div>
              {nowPct !== null && (
                <div className="fb-tl-ribbon-now" style={{ left: `${nowPct}%` }} aria-hidden="true" />
              )}
            </div>
            <div className="fb-tl-ribbon-tooltip">
              {hoveredSeg ? (
                <span style={{ fontWeight: 700, color: 'var(--fb-text)', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: hoveredBlockColor || 'var(--fb-accent)' }} />
                  {hoveredSeg.title} · {formatClockTime(hoveredSeg.displayStartMs)} – {formatClockTime(hoveredSeg.displayEndMs)} ({formatTimelineDuration(hoveredSeg.durationSeconds)})
                </span>
              ) : (
                <span>
                  {dayView.primaryBlocks.length > 0
                    ? 'Tap any block to edit. Colors match each category.'
                    : 'No blocks logged yet — the full 24h ribbon is open.'}
                </span>
              )}
              <div style={{ display: 'flex', gap: 10, fontSize: 11 }}>
                <span className="fb-dot-legend">
                  <span className="fb-dot" style={{ background: sleepColor.solid }} />
                  Sleep
                </span>
                <span className="fb-dot-legend">
                  <span className="fb-dot" style={{ background: downtimeColor.solid }} />
                  Downtime
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Unplaced Duration-Only Hitlist Sessions */}
      {dayView.unplacedHitlistSessions.length > 0 && (
        <div className="fb-tl-unplaced-box">
          <div style={{ fontWeight: 800, color: 'var(--fb-text)', marginBottom: 6 }}>
            Unplaced Today (duration-only Hitlist logs)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {dayView.unplacedHitlistSessions.map(({ session, habitName, categoryName }) => (
              <span key={session.id} className="fb-tl-badge">
                <TargetIcon size={11} />
                {habitName} · {formatTimelineDuration(session.duration_seconds)} ({categoryName})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 2-Pane Main Timeline Workspace */}
      <div className="fb-tl-grid">
        {/* Left Pane: Chronological Day Stream */}
        <div className="fb-tl-card">
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <div>
              <p className="fb-analysis-eyebrow">24-Hour Clock</p>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                {selectedDateLabel}
              </h2>
            </div>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--fb-text-muted)' }}>
              {dayView.primaryBlocks.length} {dayView.primaryBlocks.length === 1 ? 'block' : 'blocks'}
            </span>
          </div>

          {loading && chronologicalItems.length === 0 ? (
            <div style={{ padding: '28px 0', textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>
              Loading timeline…
            </div>
          ) : dayView.primaryBlocks.length === 0 ? (
            <div
              style={{
                padding: '28px 18px',
                borderRadius: 16,
                border: '1px dashed var(--fb-border-strong)',
                background: 'var(--fb-surface-2)',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <ClockIcon size={24} style={{ color: 'var(--fb-text-muted)' }} />
              <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--fb-text)' }}>
                Full Day Untracked
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', maxWidth: 320 }}>
                12:00 AM – 11:59 PM (24h). Log an activity, start a live timer, or leave open time unlogged.
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 4 }}>
                <button
                  type="button"
                  className="fb-sleep-primary-btn"
                  onClick={() => openAddModalWithDefaults({ mode: 'manual' })}
                >
                  <PlusIcon size={14} />
                  <span>Log Activity</span>
                </button>
                <button
                  type="button"
                  className="fb-tl-gap-btn"
                  onClick={() => openAddModalWithDefaults({ mode: 'timer' })}
                >
                  <PlayIcon size={12} /> Start Timer
                </button>
              </div>
            </div>
          ) : (
            <div className="fb-tl-stream">
              {chronologicalItems.map((item) => {
                if (item.kind === 'sleep_awake') {
                  return (
                    <div key={`aw-${item.parentBlock.sourceId}-${item.startMs}`} className="fb-tl-sleep-awake-row">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontVariantNumeric: 'tabular-nums' }}>
                        <MoonIcon size={12} />
                        <strong>Awake in bed · {formatTimelineDuration(item.durationSeconds)}</strong>
                        <span>{formatClockTime(item.startMs)} – {formatClockTime(item.endMs)}</span>
                      </span>
                      <div className="fb-tl-gap-actions">
                        <button
                          type="button"
                          className="fb-tl-gap-btn"
                          onClick={() => openBlockInspector(item.parentBlock)}
                        >
                          Edit Sleep
                        </button>
                        <button
                          type="button"
                          className="fb-tl-gap-btn"
                          onClick={() =>
                            openAddModalWithDefaults({
                              mode: 'manual',
                              kind: 'activity',
                              startMs: item.startMs,
                              endMs: item.endMs,
                            })
                          }
                        >
                          + Log Activity
                        </button>
                      </div>
                    </div>
                  );
                }

                if (item.kind === 'gap') {
                  const isFullDay = item.durationSeconds >= 86000;
                  return (
                    <div key={`gap-${item.startMs}`} className="fb-tl-gap-row">
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {isFullDay
                          ? `Full Day Untracked · 12:00 AM – 11:59 PM (${formatTimelineDuration(item.durationSeconds)})`
                          : `${formatClockTime(item.startMs)} – ${formatClockTime(item.endMs)} · Unknown (${formatTimelineDuration(item.durationSeconds)})`}
                      </span>
                      <div className="fb-tl-gap-actions">
                        <button
                          type="button"
                          className="fb-tl-gap-btn"
                          onClick={() => handleQuickDowntimeGap(item.startMs, item.endMs)}
                        >
                          Mark Downtime
                        </button>
                        <button
                          type="button"
                          className="fb-tl-gap-btn"
                          onClick={() =>
                            openAddModalWithDefaults({
                              mode: 'manual',
                              kind: 'activity',
                              startMs: item.startMs,
                              endMs: item.endMs,
                            })
                          }
                        >
                          + Fill Gap
                        </button>
                      </div>
                    </div>
                  );
                }

                const b = item.block;
                const colors = resolveBlockColor(b);
                const isSelected = selectedBlock?.blockId === b.blockId;
                const showSleepSourceBadge =
                  b.source === 'sleep' &&
                  b.categoryName.toLowerCase() !== 'sleep';

                return (
                  <button
                    key={b.blockId}
                    id={`tl-block-${b.blockId}`}
                    type="button"
                    className={`fb-tl-block ${isSelected ? 'is-selected' : ''} ${b.entryKind === 'downtime' ? 'is-downtime' : ''}`}
                    style={{ borderLeftColor: colors.solid }}
                    onClick={() => openBlockInspector(b)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--fb-text)' }}>{b.title}</span>
                        <span className="fb-tl-badge" style={{ color: colors.text, background: colors.soft, borderColor: 'transparent' }}>
                          {b.source === 'sleep' && <MoonIcon size={10} />}
                          {b.categoryName}
                        </span>
                        {b.source === 'hitlist' && (
                          <span className="fb-tl-badge">
                            <TargetIcon size={10} /> Hitlist
                          </span>
                        )}
                        {showSleepSourceBadge && (
                          <span className="fb-tl-badge">
                            <MoonIcon size={10} /> Sleep
                          </span>
                        )}
                        {b.isSegmentOfPausedSession && (
                          <span className="fb-tl-badge">{b.source === 'sleep' ? 'Asleep segment' : 'Active segment'}</span>
                        )}
                        {b.source === 'sleep' && !b.sleepHasExactAwakeWindows && (b.sleepAwakeSeconds || 0) > 0 && (
                          <span className="fb-tl-badge">
                            ~{formatTimelineDuration(b.sleepAwakeSeconds || 0)} awake
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                        {formatClockTime(b.displayStartMs)} – {formatClockTime(b.displayEndMs)}
                        {b.source === 'sleep' && !b.sleepHasExactAwakeWindows && (b.sleepAwakeSeconds || 0) > 0 && b.sleepInBedSeconds
                          ? ` · ${formatTimelineDuration(b.sleepInBedSeconds)} in bed`
                          : ''}
                        {b.continuedFromPrevDay && ' · Continued from previous day'}
                        {b.continuesToNextDay && ' · Continues past midnight'}
                      </div>
                    </div>

                    <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {formatTimelineDuration(b.durationSeconds)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Background / Concurrent Layer */}
          {dayView.backgroundBlocks.length > 0 && (
            <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--fb-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, color: 'var(--fb-text-secondary)', marginBottom: 8 }}>
                <LayersIcon size={14} />
                <span>Concurrent / Background Layer</span>
              </div>
              <div className="fb-tl-stream">
                {dayView.backgroundBlocks.map((b) => {
                  const colors = resolveBlockColor(b);
                  return (
                    <button
                      key={b.blockId}
                      type="button"
                      className="fb-tl-block"
                      style={{ borderLeftColor: colors.solid, borderStyle: 'dashed' }}
                      onClick={() => openBlockInspector(b)}
                    >
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)' }}>
                          {b.title} · {b.categoryName}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
                          {formatClockTime(b.displayStartMs)} – {formatClockTime(b.displayEndMs)}
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--fb-text)' }}>
                        {formatTimelineDuration(b.durationSeconds)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Pane: Sticky Inspector & Category Breakdown */}
        <aside className="fb-tl-card fb-tl-sticky">
          {selectedBlock ? (
            <form onSubmit={handleSaveBlockEdit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <p className="fb-analysis-eyebrow">
                    Edit {selectedBlock.source === 'sleep' ? 'Sleep Session' : selectedBlock.source === 'hitlist' ? 'Hitlist Session' : 'Entry'}
                  </p>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                    {selectedBlock.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBlock(null)}
                  style={{ border: 'none', background: 'transparent', color: 'var(--fb-text-muted)', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                >
                  Close
                </button>
              </div>

              {errorMsg && (
                <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--fb-danger-bg)', color: 'var(--fb-danger-text)', fontSize: 12 }}>
                  {errorMsg}
                </div>
              )}

              {selectedBlock.source !== 'sleep' && (
                <div>
                  <label className="fb-sleep-field-label" htmlFor="tl-edit-title">Title</label>
                  <input id="tl-edit-title" name="tlEditTitle" className="fb-sleep-input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
                </div>
              )}

              {selectedBlock.source !== 'sleep' && (
                <div>
                  <label className="fb-sleep-field-label" htmlFor="tl-edit-category">Category</label>
                  <select
                    id="tl-edit-category"
                    name="tlEditCategory"
                    className="fb-sleep-input"
                    value={editCategoryId}
                    onChange={(e) => {
                      setEditCategoryId(e.target.value);
                      if (selectedBlock.source === 'hitlist') {
                        setConvertHitlist(true);
                      }
                    }}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedBlock.source === 'hitlist' && (
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: 'var(--fb-text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={convertHitlist}
                    onChange={(e) => setConvertHitlist(e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    Unlink from Daily Hitlist and convert to standalone Timeline activity (adjusts Hitlist goal total).
                  </span>
                </label>
              )}

              {selectedBlock.source === 'sleep' && onOpenSleep && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '9px 11px', borderRadius: 11, background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                  <span>
                    {(selectedBlock.sleepAwakeSeconds || 0) > 0
                      ? `Includes ${formatTimelineDuration(selectedBlock.sleepAwakeSeconds || 0)} awake time.`
                      : 'Need to log mid-sleep awakenings?'}
                  </span>
                  <button
                    type="button"
                    className="fb-tl-gap-btn"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => onOpenSleep()}
                  >
                    Manage awake breaks in Sleep →
                  </button>
                </div>
              )}

              <div>
                <label className="fb-sleep-field-label" htmlFor="tl-edit-start">Start Time</label>
                <input id="tl-edit-start" name="tlEditStart" type="datetime-local" className="fb-sleep-input" value={editStart} onChange={(e) => setEditStart(e.target.value)} required />
              </div>

              <div>
                <label className="fb-sleep-field-label" htmlFor="tl-edit-end">End Time</label>
                <input id="tl-edit-end" name="tlEditEnd" type="datetime-local" className="fb-sleep-input" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} required />
              </div>

              {selectedBlock.source === 'timeline' && (
                <div className="fb-tl-modal-grid">
                  <div>
                    <label className="fb-sleep-field-label" htmlFor="tl-edit-kind">Classification</label>
                    <select id="tl-edit-kind" name="tlEditKind" className="fb-sleep-input" value={editKind} onChange={(e) => setEditKind(e.target.value as TimelineEntryKind)}>
                      <option value="activity">Recorded Activity</option>
                      <option value="downtime">Downtime / Time Pass</option>
                    </select>
                  </div>
                  <div>
                    <label className="fb-sleep-field-label" htmlFor="tl-edit-layer">Layer</label>
                    <select id="tl-edit-layer" name="tlEditLayer" className="fb-sleep-input" value={editLayer} onChange={(e) => setEditLayer(e.target.value as TimelineLayer)}>
                      <option value="primary">Primary (24h)</option>
                      <option value="background">Background</option>
                    </select>
                  </div>
                </div>
              )}

              {selectedBlock.source === 'timeline' && (
                <div>
                  <button
                    type="button"
                    className={`fb-tl-toggle-pill ${showEditColorPicker ? 'is-active' : ''}`}
                    onClick={() => setShowEditColorPicker((v) => !v)}
                  >
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: resolveColor(
                          editColorOverride || categories.find((c) => c.id === editCategoryId)?.color_token || selectedBlock.colorToken,
                          categories.find((c) => c.id === editCategoryId)?.name || selectedBlock.categoryName
                        ).solid,
                      }}
                    />
                    <span>{editColorOverride ? 'Custom entry color' : 'Customize entry color'}</span>
                  </button>
                  {showEditColorPicker && (
                    <div style={{ marginTop: 8, padding: 10, borderRadius: 12, background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)' }}>
                      <TimelineColorPicker
                        value={editColorOverride || categories.find((c) => c.id === editCategoryId)?.color_token || selectedBlock.colorToken}
                        onChange={(tok) => setEditColorOverride(tok)}
                        themeMode={themeMode}
                        paletteId={paletteId}
                        autoHarmonize={autoHarmonize}
                        compact
                        onReset={editColorOverride ? () => setEditColorOverride(null) : undefined}
                      />
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="fb-sleep-field-label" htmlFor="tl-edit-notes">Notes</label>
                <textarea id="tl-edit-notes" name="tlEditNotes" rows={2} style={{ resize: 'none' }} className="fb-sleep-input" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="fb-sleep-primary-btn" style={{ flex: 1 }} disabled={saving}>
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={handleDeleteBlock}
                  className="fb-ghost-pill-btn"
                  style={{ color: 'var(--fb-danger-text)' }}
                  aria-label="Delete block"
                >
                  <TrashIcon size={14} />
                </button>
              </div>
            </form>
          ) : (
            <div>
              <p className="fb-analysis-eyebrow">
                {isToday ? "Today’s Breakdown" : `${selectedDateShort.toUpperCase()} Breakdown`}
              </p>
              <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                Category Distribution
              </h3>

              {dayView.totals.categoryBreakdown.length === 0 ? (
                <p style={{ fontSize: 12.5, color: 'var(--fb-text-muted)', margin: 0 }}>
                  Select any block to edit it, or tap an open gap to fill in {isToday ? 'your day' : selectedDateShort}.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {(() => {
                    const maxCatSec = Math.max(
                      1,
                      ...dayView.totals.categoryBreakdown.map((r) => r.dedicatedSeconds + r.concurrentSeconds)
                    );
                    return dayView.totals.categoryBreakdown.map((row) => {
                      const colors = resolveColor(row.colorToken, row.name);
                      const total = row.dedicatedSeconds + row.concurrentSeconds;
                      const barPct = Math.max(4, Math.round((total / maxCatSec) * 100));
                      return (
                        <div key={row.key}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
                            <span style={{ fontWeight: 700, color: 'var(--fb-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ width: 9, height: 9, borderRadius: 3, background: colors.solid }} />
                              {row.name}
                            </span>
                            <span style={{ color: 'var(--fb-text-secondary)', fontWeight: 700 }}>
                              {formatTimelineDuration(total)}
                              {row.concurrentSeconds > 0 && ` (${formatTimelineDuration(row.concurrentSeconds)} bg)`}
                            </span>
                          </div>
                          <div className="fb-progress-track">
                            <div className="fb-progress-fill" style={{ width: `${barPct}%`, background: colors.solid }} />
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}

              {/* Quick Preset Launchers */}
              {presets.length > 0 && (
                <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--fb-border)' }}>
                  <p className="fb-analysis-eyebrow" style={{ marginBottom: 8 }}>1-Tap Presets</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {presets.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="fb-tl-gap-btn"
                        onClick={() => {
                          setAddMode(p.default_duration_seconds ? 'countdown' : 'timer');
                          setAddTitle(p.name);
                          setAddCategoryId(p.category_id || '');
                          setAddPresetId(p.id);
                          setAddLayer(p.default_layer);
                          setAddCountdownMin(p.default_duration_seconds ? Math.round(p.default_duration_seconds / 60) : 30);
                          setAddKind('activity');
                          setShowAddModal(true);
                        }}
                      >
                        <PlayIcon size={10} /> {p.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Redesigned Log Activity / Unified Timer Composer (520px desktop / flush 100vw mobile sheet) */}
      {showAddModal && (
        <PortalModal
          onClose={() => setShowAddModal(false)}
          labelledBy="tl-add-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
        >
          <form className="fb-tl-modal" onSubmit={handleSubmitAdd}>
            <div className="fb-sheet-handle" aria-hidden="true" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="tl-add-modal-title" style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                {addMode === 'manual' ? 'Log Activity' : addMode === 'countdown' ? 'Start Countdown' : 'Start Timer'}
              </h2>
              <button
                type="button"
                className="fb-sheet-close-btn"
                onClick={() => setShowAddModal(false)}
                aria-label="Close activity dialog"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <div className="fb-segmented-pills" style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {[
                { id: 'manual' as const, label: 'Log Time' },
                { id: 'timer' as const, label: 'Stopwatch' },
                { id: 'countdown' as const, label: 'Countdown' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`fb-segmented-pill ${addMode === m.id ? 'is-active' : ''}`}
                  onClick={() => setAddMode(m.id)}
                  style={{ width: '100%', textAlign: 'center', minHeight: 34 }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* 1-Tap Presets Strip */}
            {presets.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {presets.map((p) => {
                  const pCat = categories.find((c) => c.id === p.category_id);
                  const col = resolveColor(pCat?.color_token, pCat?.name);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`fb-tl-chip-btn ${addPresetId === p.id ? 'is-active' : ''}`}
                      onClick={() => {
                        setAddPresetId(p.id);
                        setAddTitle(p.name);
                        setAddCategoryId(p.category_id || '');
                        setAddLayer(p.default_layer);
                        if (p.default_duration_seconds) {
                          if (addMode === 'countdown') {
                            setAddCountdownMin(Math.max(1, Math.round(p.default_duration_seconds / 60)));
                          } else if (addMode === 'manual') {
                            applyQuickManualDuration(Math.round(p.default_duration_seconds / 60));
                          }
                        }
                      }}
                    >
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: col.solid }} />
                      {p.name}
                      {p.default_duration_seconds ? ` · ${formatTimelineDuration(p.default_duration_seconds)}` : ''}
                    </button>
                  );
                })}
              </div>
            )}

            {errorMsg && (
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--fb-danger-bg)', color: 'var(--fb-danger-text)', fontSize: 12 }}>
                {errorMsg}
              </div>
            )}

            <div>
              <input
                id="tl-add-title"
                name="tlAddTitle"
                aria-label="Activity title"
                className="fb-tl-title-input"
                placeholder={addMode === 'timer' ? 'What are you starting? (Optional)' : 'What did you do?'}
                value={addTitle}
                onChange={(e) => setAddTitle(e.target.value)}
              />
              {titleLooksLikeSleep && onOpenSleep && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    onOpenSleep();
                  }}
                  style={{
                    marginTop: 6,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--fb-accent-text)',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Logging sleep? Open Log Sleep →
                </button>
              )}
            </div>

            {addMode === 'timer' && (
              <div
                style={{
                  fontSize: 12.5,
                  color: 'var(--fb-text-secondary)',
                  background: 'var(--fb-surface-2)',
                  border: '1px solid var(--fb-border)',
                  borderRadius: 12,
                  padding: '10px 12px',
                  lineHeight: 1.45,
                }}
              >
                Starts right away — title and category are optional and can be filled in while running or when you stop.
              </div>
            )}

            {/* Zero-truncation flex-wrap Category Pills (Sleep excluded) */}
            <div>
              <span className="fb-sleep-field-label" id="tl-add-cat-label" style={{ marginBottom: 6 }}>
                Category {addMode === 'timer' ? '(Optional)' : ''}
              </span>
              <div className="fb-tl-cat-picker" role="group" aria-labelledby="tl-add-cat-label">
                {activityCategories.map((c) => {
                  const col = resolveColor(c.color_token, c.name);
                  const active = addCategoryId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`fb-tl-cat-option ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => setAddCategoryId(active && addMode === 'timer' ? '' : c.id)}
                    >
                      <span style={{ width: 9, height: 9, borderRadius: '50%', background: col.solid, flexShrink: 0 }} />
                      <span>{c.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mode-Adaptive Timing Card */}
            {addMode === 'manual' && (
              <div className="fb-tl-when-card">
                <div className="fb-tl-when-head">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="fb-sleep-field-label" style={{ marginBottom: 0 }}>When</span>
                    <input
                      id="tl-add-date"
                      name="tlAddDate"
                      aria-label="Activity date"
                      type="date"
                      className="fb-sleep-input"
                      style={{ width: 'auto', padding: '5px 8px', fontSize: 12.5, fontWeight: 700 }}
                      value={addDateStr}
                      onChange={(e) => applyWhenDateChange(e.target.value)}
                    />
                    <button
                      type="button"
                      className="fb-sleep-nudge-btn"
                      onClick={() => {
                        const y = new Date();
                        y.setDate(y.getDate() - 1);
                        applyWhenDateChange(formatDateKey(y));
                      }}
                    >
                      Yesterday
                    </button>
                    <button
                      type="button"
                      className="fb-sleep-nudge-btn"
                      onClick={() => applyWhenDateChange(todayKey)}
                    >
                      Today
                    </button>
                  </div>
                  {manualPreviewSec > 0 && (
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 800,
                        color: 'var(--fb-accent-text)',
                        background: 'var(--fb-accent-soft)',
                        padding: '3px 9px',
                        borderRadius: 999,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatTimelineDuration(manualPreviewSec)}
                      {isOvernightSpan ? ' · +1d' : ''}
                    </span>
                  )}
                </div>

                <div className="fb-tl-time-row">
                  <input
                    id="tl-add-start-time"
                    name="tlAddStartTime"
                    aria-label="Start time"
                    type="time"
                    className="fb-tl-time-input"
                    value={extractHHMM(addStart)}
                    onChange={(e) => applyWhenTimeChange('start', e.target.value)}
                    required
                  />
                  <span style={{ color: 'var(--fb-text-muted)', fontWeight: 800, fontSize: 13 }}>→</span>
                  <input
                    id="tl-add-end-time"
                    name="tlAddEndTime"
                    aria-label="End time"
                    type="time"
                    className="fb-tl-time-input"
                    value={extractHHMM(addEnd)}
                    onChange={(e) => applyWhenTimeChange('end', e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  {[15, 30, 45, 60, 90, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="fb-sleep-nudge-btn"
                      style={{ minHeight: 30, padding: '4px 10px', fontSize: 11.5 }}
                      onClick={() => applyQuickManualDuration(m)}
                    >
                      {m === 60 ? '1h' : m === 90 ? '1.5h' : m === 120 ? '2h' : `${m}m`}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="fb-sleep-nudge-btn"
                    style={{ minHeight: 30, padding: '4px 10px', fontSize: 11.5, marginLeft: 'auto' }}
                    onClick={() => applyQuickManualDuration('now')}
                  >
                    End = Now
                  </button>
                </div>
              </div>
            )}

            {addMode === 'countdown' && (
              <div className="fb-tl-when-card">
                <div className="fb-tl-when-head">
                  <span className="fb-sleep-field-label" style={{ marginBottom: 0 }}>Countdown Duration</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-accent-text)' }}>
                    Finishes {formatClockTime(Date.now() + addCountdownMin * 60 * 1000)}
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {[15, 25, 45, 60, 90].map((min) => (
                    <button
                      key={min}
                      type="button"
                      className={`fb-tl-chip-btn ${addCountdownMin === min ? 'is-active' : ''}`}
                      onClick={() => setAddCountdownMin(min)}
                    >
                      {min === 60 ? '1h' : min === 90 ? '1.5h' : `${min}m`}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id="tl-add-countdown"
                    name="tlAddCountdown"
                    aria-label="Custom countdown minutes"
                    type="number"
                    min={1}
                    max={480}
                    className="fb-sleep-input"
                    style={{ maxWidth: 120 }}
                    value={addCountdownMin}
                    onChange={(e) => setAddCountdownMin(Math.max(1, Number(e.target.value) || 30))}
                  />
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>minutes</span>
                </div>
              </div>
            )}

            {/* Progressive Disclosure: Notes, Background Layer & Optional Entry Color */}
            <div className="fb-tl-toggle-row">
              {addMode === 'manual' && (
                <button
                  type="button"
                  className={`fb-tl-toggle-pill ${showAddColorPicker || addColorOverride ? 'is-active' : ''}`}
                  aria-pressed={showAddColorPicker}
                  onClick={() => setShowAddColorPicker((v) => !v)}
                >
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: resolveColor(
                        addColorOverride || categories.find((c) => c.id === addCategoryId)?.color_token,
                        categories.find((c) => c.id === addCategoryId)?.name
                      ).solid,
                    }}
                  />
                  <span>{addColorOverride ? 'Custom color' : 'Color'}</span>
                </button>
              )}
              <button
                type="button"
                className={`fb-tl-toggle-pill ${showAddNotes ? 'is-active' : ''}`}
                aria-pressed={showAddNotes}
                onClick={() => setShowAddNotes((v) => !v)}
              >
                {showAddNotes ? '− Hide note' : '+ Add note'}
              </button>
              <button
                type="button"
                className={`fb-tl-toggle-pill ${addLayer === 'background' ? 'is-active' : ''}`}
                aria-pressed={addLayer === 'background'}
                onClick={() => setAddLayer((l) => (l === 'background' ? 'primary' : 'background'))}
              >
                <LayersIcon size={13} />
                <span>Track in background</span>
              </button>
            </div>
            {showAddColorPicker && addMode === 'manual' && (
              <div style={{ padding: 11, borderRadius: 13, background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)' }}>
                <TimelineColorPicker
                  value={addColorOverride || categories.find((c) => c.id === addCategoryId)?.color_token || 'blue'}
                  onChange={(tok) => setAddColorOverride(tok)}
                  themeMode={themeMode}
                  paletteId={paletteId}
                  autoHarmonize={autoHarmonize}
                  compact
                  onReset={addColorOverride ? () => setAddColorOverride(null) : undefined}
                />
              </div>
            )}
            {addLayer === 'background' && (
              <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)', marginTop: -6 }}>
                Runs alongside a primary activity (e.g., podcast while commuting).
              </div>
            )}

            {showAddNotes && (
              <textarea
                id="tl-add-notes"
                name="tlAddNotes"
                aria-label="Activity note"
                rows={2}
                style={{ resize: 'none' }}
                className="fb-sleep-input"
                placeholder="Optional note or details…"
                value={addNotes}
                onChange={(e) => setAddNotes(e.target.value)}
              />
            )}

            <button
              type="submit"
              className="fb-sleep-primary-btn"
              style={{ width: '100%', minHeight: 48, fontSize: 14.5, borderRadius: 13 }}
              disabled={saving}
            >
              {saving
                ? 'Saving…'
                : addMode === 'manual'
                ? manualPreviewSec > 0
                  ? `Save Activity · ${formatTimelineDuration(manualPreviewSec)}`
                  : 'Save Activity'
                : addMode === 'countdown'
                ? `Start ${formatTimelineDuration(addCountdownMin * 60)} Countdown`
                : 'Start Timer'}
            </button>
          </form>
        </PortalModal>
      )}

      {/* Stop & Classify Modal (portaled above mobile bottom nav) */}
      {stoppingTimer && (
        <PortalModal
          onClose={() => setStoppingTimer(null)}
          labelledBy="tl-stop-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
        >
          <form className="fb-tl-modal" onSubmit={handleConfirmStop}>
            <div className="fb-sheet-handle" aria-hidden="true" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="tl-stop-modal-title" style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                Finish &amp; Classify Activity
              </h2>
              <button
                type="button"
                className="fb-sheet-close-btn"
                onClick={() => setStoppingTimer(null)}
                aria-label="Close stop dialog"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--fb-text-secondary)' }}>
              Started {formatClockTime(stoppingTimer.started_at)} · adjust the end time if you finished earlier.
            </p>

            <div>
              <label className="fb-sleep-field-label" htmlFor="tl-stop-title">Title</label>
              <input id="tl-stop-title" name="tlStopTitle" className="fb-sleep-input" value={stopTitle} onChange={(e) => setStopTitle(e.target.value)} placeholder="What were you doing?" />
            </div>

            <div className="fb-tl-modal-grid">
              <div>
                <label className="fb-sleep-field-label" htmlFor="tl-stop-cat">Category</label>
                <select id="tl-stop-cat" name="tlStopCategory" className="fb-sleep-input" value={stopCategoryId} onChange={(e) => setStopCategoryId(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="fb-sleep-field-label" htmlFor="tl-stop-kind">Type</label>
                <select id="tl-stop-kind" name="tlStopKind" className="fb-sleep-input" value={stopKind} onChange={(e) => setStopKind(e.target.value as TimelineEntryKind)}>
                  <option value="activity">Recorded Activity</option>
                  <option value="downtime">Downtime / Time Pass</option>
                </select>
              </div>
            </div>

            <div>
              <label className="fb-sleep-field-label" htmlFor="tl-stop-end">End Time</label>
              <input id="tl-stop-end" name="tlStopEnd" type="datetime-local" className="fb-sleep-input" value={stopEndInput} onChange={(e) => setStopEndInput(e.target.value)} required />
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="fb-sleep-primary-btn" style={{ flex: 1 }} disabled={saving}>
                {saving ? 'Saving…' : 'Save to Timeline'}
              </button>
              <button
                type="button"
                className="fb-ghost-pill-btn"
                style={{ color: 'var(--fb-danger-text)' }}
                onClick={async () => {
                  await discardActiveTimelineSession(profile.id, stoppingTimer.id);
                  setStoppingTimer(null);
                  await loadAll();
                }}
              >
                Discard
              </button>
            </div>
          </form>
        </PortalModal>
      )}

      {/* Categories & Reusable Presets Modal (Name → Color → Add, tap existing to recolor) */}
      {showManageModal && (
        <PortalModal
          onClose={() => {
            setShowManageModal(false);
            setEditingCatId(null);
          }}
          labelledBy="tl-manage-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
        >
          <div className="fb-tl-modal">
            <div className="fb-sheet-handle" aria-hidden="true" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="tl-manage-modal-title" style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                Categories &amp; Presets
              </h2>
              <button
                type="button"
                className="fb-sheet-close-btn"
                onClick={() => {
                  setShowManageModal(false);
                  setEditingCatId(null);
                }}
                aria-label="Close categories dialog"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* Theme Pack Selector + Auto-Harmonize Toggle */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="fb-sleep-field-label" style={{ marginBottom: 0 }}>
                  Timeline Palette Theme
                </span>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: 'var(--fb-text-secondary)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={autoHarmonize}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoHarmonize(next);
                      setSavedAutoHarmonize(profile.id, next);
                    }}
                  />
                  Auto-harmonize custom hex
                </label>
              </div>
              <div className="fb-tl-palette-grid" role="group" aria-label="Timeline color theme packs">
                {TIMELINE_PALETTE_PACKS.map((pack) => {
                  const active = paletteId === pack.id;
                  const swatches = themeMode === 'dark' ? pack.dark : pack.light;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      className={`fb-tl-palette-card ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => {
                        setPaletteId(pack.id);
                        setSavedTimelinePaletteId(profile.id, pack.id);
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                        {pack.name}
                      </div>
                      <div className="fb-tl-palette-strip">
                        {(['indigo', 'teal', 'green', 'yellow', 'orange', 'purple'] as const).map((tok) => (
                          <span key={tok} style={{ flex: 1, background: swatches[tok], borderRadius: 999 }} />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
              <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>
                Switching theme remaps preset categories and keeps custom hex colors untouched.
              </span>
            </div>

            {/* Active Categories (tap ANY pill — including Sleep & Downtime — to recolor!) */}
            <div style={{ paddingTop: 12, borderTop: '1px solid var(--fb-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="fb-sleep-field-label" style={{ marginBottom: 0 }}>
                  Active Categories ({categories.length})
                </span>
                <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>Tap any to recolor</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {categories.map((c) => {
                  const col = resolveColor(c.color_token, c.name);
                  const isEditing = editingCatId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`fb-tl-cat-edit-pill ${isEditing ? 'is-editing' : ''}`}
                      style={{ background: col.soft, color: col.text }}
                      onClick={() => setEditingCatId(isEditing ? null : c.id)}
                    >
                      <span style={{ width: 9, height: 9, borderRadius: '50%', background: col.solid }} />
                      {c.name}
                      {isValidHexColor(c.color_token) && (
                        <span style={{ fontSize: 9.5, opacity: 0.7 }}>•</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {editingCatId && (() => {
                const target = categories.find((c) => c.id === editingCatId);
                if (!target) return null;
                return (
                  <div
                    style={{
                      marginTop: 10,
                      padding: 12,
                      borderRadius: 13,
                      background: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text)', marginBottom: 8 }}>
                      Recolor “{target.name}”
                    </div>
                    <TimelineColorPicker
                      value={target.color_token}
                      previewLabel={target.name}
                      themeMode={themeMode}
                      paletteId={paletteId}
                      autoHarmonize={autoHarmonize}
                      onChange={async (tok) => {
                        await updateCategoryColor(profile.id, target.id, tok);
                        await loadAll();
                      }}
                    />
                  </div>
                );
              })()}
            </div>

            {/* Add Custom Category: Name → Color → + Add Category */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fb-border)' }}>
              <label className="fb-sleep-field-label" htmlFor="tl-new-cat-name" style={{ marginBottom: 0 }}>
                Add Custom Category
              </label>
              <input
                id="tl-new-cat-name"
                name="tlNewCatName"
                className="fb-sleep-input"
                placeholder="e.g., Hobbies, Errands, Reading"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
              />

              <TimelineColorPicker
                value={newCatColor}
                previewLabel={newCatName.trim() || 'Preview'}
                themeMode={themeMode}
                paletteId={paletteId}
                autoHarmonize={autoHarmonize}
                onChange={(tok) => setNewCatColor(tok)}
              />

              <button
                type="button"
                className="fb-sleep-primary-btn"
                style={{ alignSelf: 'flex-start' }}
                disabled={!newCatName.trim()}
                onClick={async () => {
                  if (!newCatName.trim()) return;
                  await createCustomCategory(profile.id, newCatName, newCatColor);
                  setNewCatName('');
                  await loadAll();
                }}
              >
                <PlusIcon size={14} /> Add Category
              </button>
            </div>

            {/* Add Reusable Preset */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 12, borderTop: '1px solid var(--fb-border)' }}>
              <label className="fb-sleep-field-label" htmlFor="tl-new-preset-name" style={{ marginBottom: 0 }}>
                Add Activity Preset
              </label>
              <input
                id="tl-new-preset-name"
                name="tlNewPresetName"
                className="fb-sleep-input"
                placeholder="e.g., Badminton, Cooking, Evening Walk"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
              />
              <div className="fb-tl-preset-row-form">
                <select
                  id="tl-new-preset-cat"
                  name="tlNewPresetCat"
                  aria-label="Preset category"
                  className="fb-sleep-input"
                  value={newPresetCatId}
                  onChange={(e) => setNewPresetCatId(e.target.value)}
                >
                  <option value="">Category…</option>
                  {activityCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  id="tl-new-preset-min"
                  name="tlNewPresetMin"
                  aria-label="Default duration in minutes"
                  type="number"
                  min={1}
                  className="fb-sleep-input"
                  placeholder="Default min (opt)"
                  value={newPresetMin}
                  onChange={(e) => setNewPresetMin(e.target.value)}
                />
                <button
                  type="button"
                  className="fb-sleep-primary-btn"
                  disabled={!newPresetName.trim()}
                  onClick={async () => {
                    if (!newPresetName.trim()) return;
                    await createTimelinePreset(profile.id, {
                      name: newPresetName,
                      category_id: newPresetCatId || null,
                      default_duration_seconds: newPresetMin ? Math.max(60, Number(newPresetMin) * 60) : null,
                    });
                    setNewPresetName('');
                    setNewPresetMin('');
                    await loadAll();
                  }}
                >
                  + Save Preset
                </button>
              </div>

              {presets.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {presets.map((p) => (
                    <span key={p.id} className="fb-tl-badge" style={{ padding: '4px 9px' }}>
                      {p.name}
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteTimelinePreset(profile.id, p.id);
                          await loadAll();
                        }}
                        style={{ border: 'none', background: 'transparent', color: 'var(--fb-danger-text)', cursor: 'pointer', padding: 0, fontWeight: 800, marginLeft: 4 }}
                        aria-label={`Delete preset ${p.name}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </PortalModal>
      )}
    </div>
  );
};

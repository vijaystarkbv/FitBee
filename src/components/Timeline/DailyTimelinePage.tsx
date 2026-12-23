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
  CATEGORY_COLOR_SWATCHES,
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
  resolveCategoryColorVar,
  resumeActiveTimelineSession,
  startActiveTimelineSession,
  stopActiveTimelineSession,
  updateTimelineBlock,
} from '../../services/timelineService';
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
  initialViewMode = 'day',
  onViewModeChange,
}) => {
  const { todayKey } = useClock();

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
  const [newCatColor, setNewCatColor] = useState('accent');
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetCatId, setNewPresetCatId] = useState('');
  const [newPresetMin, setNewPresetMin] = useState('');
  const [hoveredSeg, setHoveredSeg] = useState<ProjectedTimelineBlock | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth <= 520 : false)
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobileViewport(window.innerWidth <= 520);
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

  // Interleave Primary blocks + Unknown gaps chronologically
  const chronologicalItems = useMemo(() => {
    const items: Array<
      | { kind: 'block'; sortMs: number; block: ProjectedTimelineBlock }
      | { kind: 'gap'; sortMs: number; startMs: number; endMs: number; durationSeconds: number }
    > = [];
    dayView.primaryBlocks.forEach((b) => {
      items.push({ kind: 'block', sortMs: b.displayStartMs, block: b });
    });
    dayView.gaps.forEach((g) => {
      items.push({ kind: 'gap', sortMs: g.startMs, ...g });
    });
    items.sort((a, b) => a.sortMs - b.sortMs);
    return items;
  }, [dayView.primaryBlocks, dayView.gaps]);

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
    setAddCategoryId(defaultCat?.id || '');
    setAddPresetId('');
    setAddLayer('primary');
    setAddStart(toLocalDateTimeInput(sMs));
    setAddEnd(toLocalDateTimeInput(eMs));
    setAddCountdownMin(30);
    setAddNotes('');
    setErrorMsg(null);
    setShowAddModal(true);
  };

  // Method D: Capture-First 1-tap Quick Stopwatch (no upfront picking!)
  const handleQuickStopwatch = async () => {
    if (!profile?.id) return;
    try {
      const { autoStoppedTitle } = await startActiveTimelineSession(profile.id, {
        category_id: null,
        title: null,
        entry_kind: 'activity',
        layer: 'primary',
        recording_method: 'stopwatch',
        autoStopExistingPrimary: true,
      });
      if (autoStoppedTitle) {
        showToast(`Stopped "${autoStoppedTitle}" and started Quick Stopwatch.`);
      } else {
        showToast('Quick Stopwatch started — categorize when you stop.');
      }
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start Quick Stopwatch.');
    }
  };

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
    const finalTitle = addTitle.trim() || (addKind === 'downtime' ? 'Downtime' : chosenCat?.name || 'Activity');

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

          <button type="button" className="fb-ghost-pill-btn" onClick={handleQuickStopwatch}>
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

      {/* 4 Icon-Accented Summary KPIs (separating Active Time from Sleep) */}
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
            {Math.round((activeNonSleepSeconds / dayLengthSec) * 100)}% of day (excl. sleep)
          </div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-tl-kpi-head">
            <div className="fb-kpi-label">Sleep &amp; Downtime</div>
            <span className="fb-tl-kpi-icon" style={{ background: 'rgba(108, 122, 224, 0.17)', color: 'var(--fb-text)' }}>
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
            {Math.round((dayView.totals.unknownSeconds / dayLengthSec) * 100)}% open canvas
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

      {/* 24-Hour Interactive Overview Ribbon */}
      <div className="fb-tl-card" style={{ marginBottom: 18, padding: '14px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, color: 'var(--fb-text-muted)', marginBottom: isToday ? 16 : 6, fontVariantNumeric: 'tabular-nums' }}>
          <span>12 AM</span>
          <span>6 AM</span>
          <span>12 PM</span>
          <span>6 PM</span>
          <span>12 AM</span>
        </div>
        <div className="fb-tl-ribbon-wrap">
          <div className="fb-tl-ribbon" role="group" aria-label="24-hour day distribution ribbon">
            {dayView.primaryBlocks.map((b) => {
              const leftPct = Math.max(0, Math.min(100, ((b.displayStartMs - dayStartMs) / 86_400_000) * 100));
              const widthPct = Math.max(0.7, Math.min(100 - leftPct, ((b.displayEndMs - b.displayStartMs) / 86_400_000) * 100));
              const colors = resolveCategoryColorVar(b.colorToken, b.categoryName);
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
                    background: b.entryKind === 'downtime' ? '#7C8A82' : colors.solid,
                    opacity: b.entryKind === 'downtime' ? 0.6 : 0.94,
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
            <span style={{ fontWeight: 700, color: 'var(--fb-text)' }}>
              {hoveredSeg.title} · {formatClockTime(hoveredSeg.displayStartMs)} – {formatClockTime(hoveredSeg.displayEndMs)} ({formatTimelineDuration(hoveredSeg.durationSeconds)})
            </span>
          ) : (
            <span>
              {dayView.primaryBlocks.length > 0
                ? 'Tap any colored block to inspect or edit it below.'
                : 'No blocks logged yet — the full 24h ribbon is open.'}
            </span>
          )}
          <div style={{ display: 'flex', gap: 10, fontSize: 11 }}>
            <span className="fb-dot-legend">
              <span className="fb-dot" style={{ background: 'var(--fb-accent)' }} />
              Activity
            </span>
            <span className="fb-dot-legend">
              <span className="fb-dot" style={{ background: '#6C7AE0' }} />
              Sleep
            </span>
            <span className="fb-dot-legend">
              <span className="fb-dot" style={{ background: '#7C8A82' }} />
              Downtime
            </span>
          </div>
        </div>
      </div>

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
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="fb-tl-gap-btn"
                onClick={() => openAddModalWithDefaults({ mode: 'timer' })}
              >
                + Activity Timer
              </button>
              <button
                type="button"
                className="fb-tl-gap-btn"
                onClick={() => openAddModalWithDefaults({ mode: 'countdown' })}
              >
                + Countdown
              </button>
            </div>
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
                const colors = resolveCategoryColorVar(b.colorToken, b.categoryName);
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
                        {b.isSegmentOfPausedSession && <span className="fb-tl-badge">Active segment</span>}
                      </div>

                      <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                        {formatClockTime(b.displayStartMs)} – {formatClockTime(b.displayEndMs)}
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
                  const colors = resolveCategoryColorVar(b.colorToken);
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
                  {dayView.totals.categoryBreakdown.map((row) => {
                    const colors = resolveCategoryColorVar(row.colorToken, row.name);
                    const total = row.dedicatedSeconds + row.concurrentSeconds;
                    const pct = Math.min(100, Math.round((row.dedicatedSeconds / 86400) * 100));
                    return (
                      <div key={row.key}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
                          <span style={{ fontWeight: 700, color: 'var(--fb-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ width: 8, height: 8, borderRadius: 2, background: colors.solid }} />
                            {row.name}
                          </span>
                          <span style={{ color: 'var(--fb-text-secondary)', fontWeight: 700 }}>
                            {formatTimelineDuration(total)}
                            {row.concurrentSeconds > 0 && ` (${formatTimelineDuration(row.concurrentSeconds)} bg)`}
                          </span>
                        </div>
                        <div className="fb-progress-track">
                          <div className="fb-progress-fill" style={{ width: `${Math.max(2, pct)}%`, background: colors.solid }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Open Gaps Quick-Fill */}
              {dayView.gaps.length > 0 && dayView.primaryBlocks.length > 0 && (
                <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--fb-border)' }}>
                  <p className="fb-analysis-eyebrow" style={{ marginBottom: 8 }}>Open Gaps Quick-Fill</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {dayView.gaps.slice(0, 2).map((g) => (
                      <div
                        key={`qf-${g.startMs}`}
                        style={{
                          padding: '9px 11px',
                          borderRadius: 11,
                          background: 'var(--fb-surface-2)',
                          border: '1px solid var(--fb-border)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <div style={{ fontWeight: 700, color: 'var(--fb-text)', fontVariantNumeric: 'tabular-nums' }}>
                          {formatClockTime(g.startMs)} – {formatClockTime(g.endMs)} ({formatTimelineDuration(g.durationSeconds)})
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="fb-tl-gap-btn"
                            onClick={() => handleQuickDowntimeGap(g.startMs, g.endMs)}
                          >
                            Downtime
                          </button>
                          <button
                            type="button"
                            className="fb-tl-gap-btn"
                            onClick={() =>
                              openAddModalWithDefaults({
                                mode: 'manual',
                                kind: 'activity',
                                startMs: g.startMs,
                                endMs: g.endMs,
                              })
                            }
                          >
                            + Log Activity
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Preset Launchers */}
              {presets.length > 0 && (
                <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--fb-border)' }}>
                  <p className="fb-analysis-eyebrow" style={{ marginBottom: 8 }}>Reusable Presets</p>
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

      {/* Add Activity / Start Timer / Countdown Modal (portaled above mobile bottom nav) */}
      {showAddModal && (
        <PortalModal
          onClose={() => setShowAddModal(false)}
          labelledBy="tl-add-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
        >
          <form className="fb-tl-modal" onSubmit={handleSubmitAdd}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="tl-add-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                {addMode === 'manual' ? 'Log Activity' : addMode === 'countdown' ? 'Start Countdown' : 'Start Stopwatch'}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close activity dialog"
                style={{
                  border: '1px solid var(--fb-border)',
                  background: 'var(--fb-surface-2)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: 9,
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>

            <div className="fb-segmented-pills" style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {[
                { id: 'manual' as const, label: 'Log Past' },
                { id: 'timer' as const, label: 'Stopwatch' },
                { id: 'countdown' as const, label: 'Countdown' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`fb-segmented-pill ${addMode === m.id ? 'is-active' : ''}`}
                  onClick={() => setAddMode(m.id)}
                  style={{ width: '100%', textAlign: 'center' }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {errorMsg && (
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--fb-danger-bg)', color: 'var(--fb-danger-text)', fontSize: 12 }}>
                {errorMsg}
              </div>
            )}

            <div>
              <label className="fb-sleep-field-label" htmlFor="tl-add-title">Activity Title</label>
              <input
                id="tl-add-title"
                name="tlAddTitle"
                className="fb-sleep-input"
                placeholder="e.g., Badminton, Cooking, Deep Work"
                value={addTitle}
                onChange={(e) => setAddTitle(e.target.value)}
              />
            </div>

            <div>
              <span className="fb-sleep-field-label" id="tl-add-cat-label">Category</span>
              <div className="fb-tl-cat-picker" role="group" aria-labelledby="tl-add-cat-label">
                {categories.map((c) => {
                  const col = resolveCategoryColorVar(c.color_token, c.name);
                  const active = addCategoryId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`fb-tl-cat-option ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => setAddCategoryId(c.id)}
                    >
                      <span style={{ width: 9, height: 9, borderRadius: '50%', background: col.solid, flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="fb-sleep-field-label" htmlFor="tl-add-layer">Layer</label>
              <select
                id="tl-add-layer"
                name="tlAddLayer"
                className="fb-sleep-input"
                value={addLayer}
                onChange={(e) => setAddLayer(e.target.value as TimelineLayer)}
              >
                <option value="primary">Primary (24h clock)</option>
                <option value="background">Background (concurrent)</option>
              </select>
            </div>

            {addMode === 'manual' && (
              <>
                <div className="fb-tl-modal-grid">
                  <div>
                    <label className="fb-sleep-field-label" htmlFor="tl-add-start">Start Time</label>
                    <input id="tl-add-start" name="tlAddStart" type="datetime-local" className="fb-sleep-input" value={addStart} onChange={(e) => setAddStart(e.target.value)} required />
                  </div>
                  <div>
                    <label className="fb-sleep-field-label" htmlFor="tl-add-end">End Time</label>
                    <input id="tl-add-end" name="tlAddEnd" type="datetime-local" className="fb-sleep-input" value={addEnd} onChange={(e) => setAddEnd(e.target.value)} required />
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {[15, 30, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="fb-tl-chip-btn"
                        onClick={() => applyQuickManualDuration(m)}
                      >
                        +{m === 60 ? '1h' : `${m}m`}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="fb-tl-chip-btn"
                      onClick={() => applyQuickManualDuration('now')}
                    >
                      End Now
                    </button>
                  </div>
                  {manualPreviewSec > 0 && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-accent-text)', fontVariantNumeric: 'tabular-nums' }}>
                      Duration: {formatTimelineDuration(manualPreviewSec)}
                    </span>
                  )}
                </div>
              </>
            )}

            {addMode === 'countdown' && (
              <div>
                <label className="fb-sleep-field-label" htmlFor="tl-add-countdown">Countdown Limit (minutes)</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                  {[15, 30, 45, 60].map((min) => (
                    <button
                      key={min}
                      type="button"
                      className={`fb-tl-chip-btn ${addCountdownMin === min ? 'is-active' : ''}`}
                      onClick={() => setAddCountdownMin(min)}
                    >
                      {min}m
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id="tl-add-countdown"
                    name="tlAddCountdown"
                    type="number"
                    min={1}
                    max={480}
                    className="fb-sleep-input"
                    value={addCountdownMin}
                    onChange={(e) => setAddCountdownMin(Math.max(1, Number(e.target.value) || 30))}
                  />
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)', whiteSpace: 'nowrap' }}>
                    min · finishes {formatClockTime(Date.now() + addCountdownMin * 60 * 1000)}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label className="fb-sleep-field-label" htmlFor="tl-add-notes">Notes (Optional)</label>
              <textarea
                id="tl-add-notes"
                name="tlAddNotes"
                rows={2}
                style={{ resize: 'none' }}
                className="fb-sleep-input"
                value={addNotes}
                onChange={(e) => setAddNotes(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="fb-ghost-pill-btn" onClick={() => setShowAddModal(false)}>
                Cancel
              </button>
              <button type="submit" className="fb-sleep-primary-btn" disabled={saving}>
                {saving ? 'Saving…' : addMode === 'manual' ? 'Save Activity' : 'Start Now'}
              </button>
            </div>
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="tl-stop-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                Finish &amp; Classify Activity
              </h2>
              <button
                type="button"
                onClick={() => setStoppingTimer(null)}
                aria-label="Close stop dialog"
                style={{
                  border: '1px solid var(--fb-border)',
                  background: 'var(--fb-surface-2)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: 9,
                  cursor: 'pointer',
                }}
              >
                Close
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

      {/* Categories & Reusable Presets Modal (portaled above mobile bottom nav) */}
      {showManageModal && (
        <PortalModal
          onClose={() => setShowManageModal(false)}
          labelledBy="tl-manage-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
        >
          <div className="fb-tl-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="tl-manage-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                Categories &amp; Presets
              </h2>
              <button
                type="button"
                onClick={() => setShowManageModal(false)}
                style={{
                  border: '1px solid var(--fb-border)',
                  background: 'var(--fb-surface-2)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: 9,
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>

            {/* Built-in & Existing Categories List */}
            <div>
              <div className="fb-sleep-field-label">Active Categories ({categories.length})</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {categories.map((c) => {
                  const col = resolveCategoryColorVar(c.color_token, c.name);
                  return (
                    <span
                      key={c.id}
                      className="fb-tl-badge"
                      style={{ background: col.soft, borderColor: 'transparent', color: col.text, padding: '4px 9px' }}
                    >
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: col.solid }} />
                      {c.name}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Add Custom Category with 10-color Botanical Swatch Picker */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--fb-border)' }}>
              <label className="fb-sleep-field-label" htmlFor="tl-new-cat-name">Add Custom Category</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="tl-new-cat-name"
                  name="tlNewCatName"
                  className="fb-sleep-input"
                  placeholder="e.g., Hobbies, Errands"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                />
                <button
                  type="button"
                  className="fb-sleep-primary-btn"
                  disabled={!newCatName.trim()}
                  onClick={async () => {
                    if (!newCatName.trim()) return;
                    await createCustomCategory(profile.id, newCatName, newCatColor);
                    setNewCatName('');
                    await loadAll();
                  }}
                >
                  Save
                </button>
              </div>
              <div className="fb-tl-swatch-grid" role="group" aria-label="Category color swatches">
                {CATEGORY_COLOR_SWATCHES.map((sw) => {
                  const active = newCatColor === sw.token;
                  return (
                    <button
                      key={sw.token}
                      type="button"
                      className={`fb-tl-swatch-btn ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => setNewCatColor(sw.token)}
                      title={sw.label}
                    >
                      <span style={{ width: 10, height: 10, borderRadius: '50%', background: sw.solid, flexShrink: 0 }} />
                      <span>{sw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Add Reusable Preset */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--fb-border)' }}>
              <label className="fb-sleep-field-label" htmlFor="tl-new-preset-name">Add Activity Preset</label>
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
                  {categories.map((c) => (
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
                  Save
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

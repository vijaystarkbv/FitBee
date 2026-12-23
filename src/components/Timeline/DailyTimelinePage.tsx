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
  resolveCategoryColorVar,
  resumeActiveTimelineSession,
  startActiveTimelineSession,
  stopActiveTimelineSession,
  updateTimelineBlock,
} from '../../services/timelineService';
import { formatDateKey } from '../../services/streakService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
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

const COLOR_OPTIONS = ['accent', 'protein', 'carbs', 'fat', 'success', 'info', 'warning', 'danger', 'streak', 'muted'];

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
  };

  const selectedDateLabel = parseDateKeyLocal(selectedDateStr).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const isToday = selectedDateStr === todayKey;

  if (showAnalytics) {
    return <TimelineAnalyticsView profile={profile} onBack={() => setShowAnalytics(false)} />;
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

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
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
            <span>Quick Stopwatch</span>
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

      {/* 3-Classification Summary KPI Ribbon */}
      <div className="fb-kpi-strip" style={{ marginBottom: 14 }}>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Recorded Activity</div>
          <div className="fb-kpi-value">{formatTimelineDuration(dayView.totals.recordedActivityPrimarySeconds)}</div>
          <div className="fb-kpi-sub">
            Incl. {formatTimelineDuration(dayView.totals.sleepClockSeconds)} sleep ·{' '}
            {formatTimelineDuration(dayView.totals.hitlistClockSeconds)} hitlist
          </div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Downtime</div>
          <div className="fb-kpi-value">{formatTimelineDuration(dayView.totals.downtimePrimarySeconds)}</div>
          <div className="fb-kpi-sub">Explicit unstructured rest</div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Unknown / Unlogged</div>
          <div className="fb-kpi-value">{formatTimelineDuration(dayView.totals.unknownSeconds)}</div>
          <div className="fb-kpi-sub">Open canvas (no judgment)</div>
        </div>
        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Concurrent Layer</div>
          <div className="fb-kpi-value">{formatTimelineDuration(dayView.totals.backgroundConcurrentSeconds)}</div>
          <div className="fb-kpi-sub">Background overlaps</div>
        </div>
      </div>

      {/* 24-Hour Visual Overview Ribbon */}
      <div className="fb-tl-card" style={{ marginBottom: 18, padding: '14px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, color: 'var(--fb-text-muted)', marginBottom: 6, fontVariantNumeric: 'tabular-nums' }}>
          <span>12 AM</span>
          <span>6 AM</span>
          <span>12 PM</span>
          <span>6 PM</span>
          <span>12 AM</span>
        </div>
        <div className="fb-tl-ribbon" role="img" aria-label="24-hour day distribution ribbon">
          {dayView.primaryBlocks.map((b) => {
            const leftPct = Math.max(0, Math.min(100, ((b.displayStartMs - dayStartMs) / 86_400_000) * 100));
            const widthPct = Math.max(0.4, Math.min(100 - leftPct, ((b.displayEndMs - b.displayStartMs) / 86_400_000) * 100));
            const colors = resolveCategoryColorVar(b.colorToken);
            return (
              <div
                key={b.blockId}
                title={`${b.title}: ${formatClockTime(b.displayStartMs)} – ${formatClockTime(b.displayEndMs)}`}
                className="fb-tl-ribbon-seg"
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  background: b.entryKind === 'downtime' ? 'var(--fb-border-strong)' : colors.solid,
                  opacity: b.entryKind === 'downtime' ? 0.65 : 0.92,
                }}
              />
            );
          })}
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
          ) : (
            <div className="fb-tl-stream">
              {chronologicalItems.map((item) => {
                if (item.kind === 'gap') {
                  return (
                    <div key={`gap-${item.startMs}`} className="fb-tl-gap-row">
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {formatClockTime(item.startMs)} – {formatClockTime(item.endMs)} · Unknown (
                        {formatTimelineDuration(item.durationSeconds)})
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
                const colors = resolveCategoryColorVar(b.colorToken);
                const isSelected = selectedBlock?.blockId === b.blockId;

                return (
                  <button
                    key={b.blockId}
                    type="button"
                    className={`fb-tl-block ${isSelected ? 'is-selected' : ''} ${b.entryKind === 'downtime' ? 'is-downtime' : ''}`}
                    style={{ borderLeftColor: colors.solid }}
                    onClick={() => openBlockInspector(b)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--fb-text)' }}>{b.title}</span>
                        <span className="fb-tl-badge" style={{ color: colors.text, background: colors.soft, borderColor: 'transparent' }}>
                          {b.categoryName}
                        </span>
                        {b.source === 'hitlist' && (
                          <span className="fb-tl-badge">
                            <TargetIcon size={10} /> Hitlist
                          </span>
                        )}
                        {b.source === 'sleep' && (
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
                  <label className="fb-sleep-field-label">Title</label>
                  <input className="fb-sleep-input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
                </div>
              )}

              {selectedBlock.source !== 'sleep' && (
                <div>
                  <label className="fb-sleep-field-label">Category</label>
                  <select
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
                <label className="fb-sleep-field-label">Start Time</label>
                <input type="datetime-local" className="fb-sleep-input" value={editStart} onChange={(e) => setEditStart(e.target.value)} required />
              </div>

              <div>
                <label className="fb-sleep-field-label">End Time</label>
                <input type="datetime-local" className="fb-sleep-input" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} required />
              </div>

              {selectedBlock.source === 'timeline' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label className="fb-sleep-field-label">Classification</label>
                    <select className="fb-sleep-input" value={editKind} onChange={(e) => setEditKind(e.target.value as TimelineEntryKind)}>
                      <option value="activity">Recorded Activity</option>
                      <option value="downtime">Downtime / Time Pass</option>
                    </select>
                  </div>
                  <div>
                    <label className="fb-sleep-field-label">Layer</label>
                    <select className="fb-sleep-input" value={editLayer} onChange={(e) => setEditLayer(e.target.value as TimelineLayer)}>
                      <option value="primary">Primary (24h)</option>
                      <option value="background">Background</option>
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="fb-sleep-field-label">Notes</label>
                <textarea rows={2} className="fb-sleep-input" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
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
              <p className="fb-analysis-eyebrow">Today’s Breakdown</p>
              <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                Category Distribution
              </h3>

              {dayView.totals.categoryBreakdown.length === 0 ? (
                <p style={{ fontSize: 12.5, color: 'var(--fb-text-muted)', margin: 0 }}>
                  Select any block to edit it, or tap an open gap to fill in your day.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {dayView.totals.categoryBreakdown.map((row) => {
                    const colors = resolveCategoryColorVar(row.colorToken);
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

      {/* Add Activity / Start Timer / Countdown Modal */}
      {showAddModal && (
        <div className="fb-tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Log or track activity">
          <form className="fb-tl-modal" onSubmit={handleSubmitAdd}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                {addMode === 'manual' ? 'Log Activity' : addMode === 'countdown' ? 'Start Countdown' : 'Start Activity Timer'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                style={{ border: 'none', background: 'transparent', color: 'var(--fb-text-muted)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
              >
                Close
              </button>
            </div>

            <div className="fb-segmented-pills">
              {[
                { id: 'manual' as const, label: 'Manual Log' },
                { id: 'timer' as const, label: 'Activity Timer' },
                { id: 'countdown' as const, label: 'Countdown' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`fb-segmented-pill ${addMode === m.id ? 'is-active' : ''}`}
                  onClick={() => setAddMode(m.id)}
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
              <label className="fb-sleep-field-label">Activity Title</label>
              <input
                className="fb-sleep-input"
                placeholder="e.g., Badminton, Watching a Movie, Cooking"
                value={addTitle}
                onChange={(e) => setAddTitle(e.target.value)}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label className="fb-sleep-field-label">Category</label>
                <select className="fb-sleep-input" value={addCategoryId} onChange={(e) => setAddCategoryId(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="fb-sleep-field-label">Layer</label>
                <select className="fb-sleep-input" value={addLayer} onChange={(e) => setAddLayer(e.target.value as TimelineLayer)}>
                  <option value="primary">Primary (24h clock)</option>
                  <option value="background">Background (concurrent)</option>
                </select>
              </div>
            </div>

            {addMode === 'manual' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <label className="fb-sleep-field-label">Start Time</label>
                  <input type="datetime-local" className="fb-sleep-input" value={addStart} onChange={(e) => setAddStart(e.target.value)} required />
                </div>
                <div>
                  <label className="fb-sleep-field-label">End Time</label>
                  <input type="datetime-local" className="fb-sleep-input" value={addEnd} onChange={(e) => setAddEnd(e.target.value)} required />
                </div>
              </div>
            )}

            {addMode === 'countdown' && (
              <div>
                <label className="fb-sleep-field-label">Countdown Limit (minutes)</label>
                <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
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
                <input
                  type="number"
                  min={1}
                  max={480}
                  className="fb-sleep-input"
                  value={addCountdownMin}
                  onChange={(e) => setAddCountdownMin(Math.max(1, Number(e.target.value) || 30))}
                />
              </div>
            )}

            <div>
              <label className="fb-sleep-field-label">Notes (Optional)</label>
              <textarea rows={2} className="fb-sleep-input" value={addNotes} onChange={(e) => setAddNotes(e.target.value)} />
            </div>

            <button type="submit" className="fb-sleep-primary-btn" disabled={saving}>
              {saving ? 'Saving…' : addMode === 'manual' ? 'Save Activity' : 'Start Now'}
            </button>
          </form>
        </div>
      )}

      {/* Stop & Classify Modal (Method D Quick Stopwatch / Method C Overrun) */}
      {stoppingTimer && (
        <div className="fb-tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Save timer session">
          <form className="fb-tl-modal" onSubmit={handleConfirmStop}>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
              Finish &amp; Classify Activity
            </h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--fb-text-secondary)' }}>
              Started {formatClockTime(stoppingTimer.started_at)} · adjust the end time if you finished earlier.
            </p>

            <div>
              <label className="fb-sleep-field-label">Title</label>
              <input className="fb-sleep-input" value={stopTitle} onChange={(e) => setStopTitle(e.target.value)} placeholder="What were you doing?" />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label className="fb-sleep-field-label">Category</label>
                <select className="fb-sleep-input" value={stopCategoryId} onChange={(e) => setStopCategoryId(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="fb-sleep-field-label">Type</label>
                <select className="fb-sleep-input" value={stopKind} onChange={(e) => setStopKind(e.target.value as TimelineEntryKind)}>
                  <option value="activity">Recorded Activity</option>
                  <option value="downtime">Downtime / Time Pass</option>
                </select>
              </div>
            </div>

            <div>
              <label className="fb-sleep-field-label">End Time</label>
              <input type="datetime-local" className="fb-sleep-input" value={stopEndInput} onChange={(e) => setStopEndInput(e.target.value)} required />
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
        </div>
      )}

      {/* Categories & Reusable Presets Modal */}
      {showManageModal && (
        <div className="fb-tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Manage categories and presets">
          <div className="fb-tl-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                Categories &amp; Presets
              </h3>
              <button
                type="button"
                onClick={() => setShowManageModal(false)}
                style={{ border: 'none', background: 'transparent', color: 'var(--fb-text-muted)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
              >
                Done
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="fb-sleep-field-label">Add Custom Category</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="fb-sleep-input"
                  placeholder="e.g., Hobbies, Errands"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                />
                <select className="fb-sleep-input" style={{ width: 110 }} value={newCatColor} onChange={(e) => setNewCatColor(e.target.value)}>
                  {COLOR_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="fb-sleep-primary-btn"
                  onClick={async () => {
                    if (!newCatName.trim()) return;
                    await createCustomCategory(profile.id, newCatName, newCatColor);
                    setNewCatName('');
                    await loadAll();
                  }}
                >
                  Add
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--fb-border)' }}>
              <div className="fb-sleep-field-label">Add Reusable Activity Preset (Not a Habit)</div>
              <input
                className="fb-sleep-input"
                placeholder="e.g., Badminton, Cooking, Evening Walk"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px auto', gap: 8 }}>
                <select className="fb-sleep-input" value={newPresetCatId} onChange={(e) => setNewPresetCatId(e.target.value)}>
                  <option value="">Category…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  className="fb-sleep-input"
                  placeholder="Min (opt)"
                  value={newPresetMin}
                  onChange={(e) => setNewPresetMin(e.target.value)}
                />
                <button
                  type="button"
                  className="fb-sleep-primary-btn"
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
                    <span key={p.id} className="fb-tl-badge">
                      {p.name}
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteTimelinePreset(profile.id, p.id);
                          await loadAll();
                        }}
                        style={{ border: 'none', background: 'transparent', color: 'var(--fb-danger-text)', cursor: 'pointer', padding: 0, fontWeight: 800 }}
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
        </div>
      )}
    </div>
  );
};

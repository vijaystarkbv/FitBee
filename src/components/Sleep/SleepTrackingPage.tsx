import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile, SleepSession } from '../../types/database.types';
import {
  buildMonthlySleepSummary,
  computeSleepDurationSeconds,
  computeSleepRhythmStats,
  computeWakeDateKey,
  createSleepSession,
  deleteSleepSession,
  fetchSleepSessionsByWakeDateRange,
  findOverlappingSleepSessions,
  formatSleepDateRangeLabel,
  formatSleepDuration,
  formatSleepQuality,
  getElapsedDaysInMonth,
  getSleepGoalHours,
  isNightSleepSession,
  setSleepGoalHours,
  SLEEP_QUALITY_LABELS,
  updateSleepSession,
} from '../../services/sleepService';
import { formatDateKey } from '../../services/streakService';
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

  const [viewMonthDate, setViewMonthDate] = useState<Date>(
    () => new Date(currentDate.getFullYear(), currentDate.getMonth(), 1)
  );
  const [sessions, setSessions] = useState<SleepSession[]>([]);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(todayKey);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sleepGoalHours, setSleepGoalHoursState] = useState<number>(() => getSleepGoalHours(profile?.id));
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth <= 520 : false)
  );
  const [pendingMonthSync, setPendingMonthSync] = useState<boolean>(false);

  useEffect(() => {
    setSleepGoalHoursState(getSleepGoalHours(profile?.id));
  }, [profile?.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobileViewport(window.innerWidth <= 520);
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

  const applyPresetToForm = (preset: 'night' | 'afternoon' | 'power') => {
    const base = parseDateKeyLocal(selectedDateStr);
    let sDate: Date;
    let eDate: Date;
    if (preset === 'night') {
      const startHour = 23;
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1, startHour, 0);
      eDate = new Date(sDate.getTime() + sleepGoalHours * 3600 * 1000);
    } else if (preset === 'afternoon') {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 14, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 15, 0);
    } else {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 30);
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
    setErrorMsg(null);
    setShowForm(true);
  };

  const openEditForm = (s: SleepSession) => {
    setEditingId(s.id);
    setStartInput(toLocalDateTimeInput(new Date(s.started_at)));
    setEndInput(toLocalDateTimeInput(new Date(s.ended_at)));
    setQualityRating(s.quality_rating);
    setNotesInput(s.notes || '');
    setErrorMsg(null);
    setShowForm(true);
  };

  const previewDurationSec = useMemo(() => {
    if (!startInput || !endInput) return 0;
    return computeSleepDurationSeconds(new Date(startInput).toISOString(), new Date(endInput).toISOString());
  }, [startInput, endInput]);

  const previewWakeDate = useMemo(() => {
    if (!endInput) return selectedDateStr;
    return computeWakeDateKey(new Date(endInput).toISOString());
  }, [endInput, selectedDateStr]);

  const overlappingSessions = useMemo(() => {
    if (!showForm || !startInput || !endInput || previewDurationSec <= 0) return [];
    return findOverlappingSleepSessions(
      new Date(startInput).toISOString(),
      new Date(endInput).toISOString(),
      sessions,
      editingId
    );
  }, [showForm, startInput, endInput, previewDurationSec, sessions, editingId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.id) return;
    if (previewDurationSec <= 0) {
      setErrorMsg('Wake time must be after sleep start time.');
      return;
    }
    if (previewDurationSec > 20 * 3600) {
      setErrorMsg('Single sleep session cannot exceed 20 hours.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const startedIso = new Date(startInput).toISOString();
      const endedIso = new Date(endInput).toISOString();
      if (editingId) {
        await updateSleepSession(profile.id, editingId, {
          started_at: startedIso,
          ended_at: endedIso,
          quality_rating: qualityRating,
          notes: notesInput,
        });
      } else {
        await createSleepSession(profile.id, {
          started_at: startedIso,
          ended_at: endedIso,
          quality_rating: qualityRating,
          notes: notesInput,
          source: 'sleep_tracker',
        });
      }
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
            <span>{showForm && !editingId ? 'Logging…' : 'Log Sleep'}</span>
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <div>
                <p className="fb-analysis-eyebrow">Monthly Overview</p>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                  Wake-Day Calendar
                </h2>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--fb-text-muted)', textAlign: 'right' }}>
                Night sleep counts on wake day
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
                    <line x1={38} y1={chartTop} x2={586} y2={chartTop} stroke="var(--fb-border)" strokeDasharray="2 4" />
                    <line x1={38} y1={chartTop + chartH / 2} x2={586} y2={chartTop + chartH / 2} stroke="var(--fb-border)" strokeDasharray="2 4" />
                    <line x1={38} y1={chartBottom} x2={586} y2={chartBottom} stroke="var(--fb-border)" />
                    <text x={30} y={chartTop + 4} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">{maxAxisHrs}h</text>
                    <text x={30} y={chartTop + chartH / 2 + 4} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">{maxAxisHrs / 2}h</text>
                    <text x={30} y={chartBottom + 4} textAnchor="end" fontSize={10.5} fill="var(--fb-text-muted)">0h</text>

                    {/* Labeled configurable sleep goal line */}
                    <line x1={38} y1={goalY} x2={586} y2={goalY} stroke="var(--fb-accent)" strokeDasharray="4 4" opacity={0.75} />
                    <rect x={516} y={goalY - 14} width={68} height={15} rx={4} fill="var(--fb-surface)" opacity={0.92} />
                    <text x={550} y={goalY - 3.5} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="var(--fb-accent-text)">
                      {formatGoalLabel(sleepGoalHours)} goal
                    </text>

                    {barDays.map((m, idx) => {
                      const slotW = (586 - 38) / Math.max(1, barDays.length);
                      const barW = Math.min(22, slotW * 0.58);
                      const cx = 38 + idx * slotW + slotW / 2;
                      const totalSec = summary.dailyTotalsSeconds[m.dateStr] || 0;
                      const hrs = totalSec / 3600;
                      const barH = hrs > 0 ? Math.max(4, (Math.min(maxAxisHrs, hrs) / maxAxisHrs) * chartH) : 0;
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
                            {shortLbl}: {totalSec > 0 ? formatSleepDuration(totalSec) : 'No sleep logged'}
                          </title>
                          <rect x={38 + idx * slotW} y={12} width={slotW} height={128} fill="transparent" />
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
                {selectedDaySessions.map((s) => {
                  const isNight = isNightSleepSession(s);
                  return (
                    <div key={s.id} className="fb-sleep-session-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: 9,
                              background: isNight ? 'var(--fb-info-soft)' : 'var(--fb-accent-soft)',
                              color: isNight ? 'var(--fb-info-text)' : 'var(--fb-accent-text)',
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
            </div>
          </section>
        </div>
      </div>

      {/* Log / Edit Sleep Modal Sheet (portaled above mobile bottom nav) */}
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="sleep-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                {editingId ? 'Edit Sleep Session' : 'Log Sleep Session'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setErrorMsg(null);
                }}
                aria-label="Close sleep dialog"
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

            {/* Presets remain visible inside the composer */}
            <div className="fb-sleep-preset-row">
              <button type="button" className="fb-sleep-preset-btn" onClick={() => applyPresetToForm('night')}>
                Night ({formatGoalLabel(sleepGoalHours)})
              </button>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => applyPresetToForm('afternoon')}>
                Afternoon Nap (1h)
              </button>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => applyPresetToForm('power')}>
                Evening Nap (30m)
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

            <div className="fb-sleep-modal-grid">
              <div>
                <label className="fb-sleep-field-label" htmlFor="sleep-start">Went to Sleep</label>
                <input
                  id="sleep-start"
                  name="sleepStart"
                  type="datetime-local"
                  className="fb-sleep-input"
                  value={startInput}
                  onChange={(e) => setStartInput(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="fb-sleep-field-label" htmlFor="sleep-end">Woke Up</label>
                <input
                  id="sleep-end"
                  name="sleepEnd"
                  type="datetime-local"
                  className="fb-sleep-input"
                  value={endInput}
                  onChange={(e) => setEndInput(e.target.value)}
                  required
                />
              </div>
            </div>

            {previewDurationSec > 0 && (
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '8px 11px',
                  borderRadius: 10,
                  background: 'var(--fb-surface-2)',
                  border: '1px solid var(--fb-border)',
                  color: 'var(--fb-accent-text)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                Duration: {formatSleepDuration(previewDurationSec)} • Counted in{' '}
                {formatShortMonthDay(previewWakeDate)} Sleep
              </div>
            )}

            {overlappingSessions.length > 0 && (
              <div className="fb-sleep-warn-banner" role="alert">
                Overlaps with an existing session ({formatSleepDateRangeLabel(
                  overlappingSessions[0].started_at,
                  overlappingSessions[0].ended_at
                )}). Adjust times or edit that session instead to avoid double-counting.
              </div>
            )}

            <div>
              <span className="fb-sleep-field-label" id="sleep-quality-label">Quality Rating (Optional)</span>
              <div
                role="group"
                aria-labelledby="sleep-quality-label"
                style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = (qualityRating || 0) >= star;
                  return (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setQualityRating(qualityRating === star ? null : star)}
                      aria-label={`Rate ${star} out of 5 — ${SLEEP_QUALITY_LABELS[star]}`}
                      aria-pressed={qualityRating === star}
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 10,
                        border: `1px solid ${active ? 'var(--fb-warning-border)' : 'var(--fb-border)'}`,
                        background: active ? 'var(--fb-warning-bg)' : 'var(--fb-surface-2)',
                        color: active ? 'var(--fb-warning)' : 'var(--fb-text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <StarIcon size={17} filled={active} />
                    </button>
                  );
                })}
                {qualityRating && (
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--fb-text-secondary)', marginLeft: 4 }}>
                    {formatSleepQuality(qualityRating)}
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="fb-sleep-field-label" htmlFor="sleep-notes">Notes (Optional)</label>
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

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 2 }}>
              <button
                type="button"
                className="fb-ghost-pill-btn"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setErrorMsg(null);
                }}
              >
                Cancel
              </button>
              <button type="submit" className="fb-sleep-primary-btn" disabled={saving || previewDurationSec <= 0}>
                {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Sleep'}
              </button>
            </div>
          </form>
        </PortalModal>
      )}
    </div>
  );
};

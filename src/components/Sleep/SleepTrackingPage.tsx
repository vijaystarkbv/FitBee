import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Profile, SleepSession } from '../../types/database.types';
import {
  buildMonthlySleepSummary,
  computeSleepDurationSeconds,
  computeWakeDateKey,
  createSleepSession,
  deleteSleepSession,
  fetchSleepSessionsByWakeDateRange,
  formatSleepDateRangeLabel,
  formatSleepDuration,
  isNightSleepSession,
  updateSleepSession,
} from '../../services/sleepService';
import { formatDateKey } from '../../services/streakService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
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

function getSleepCellClass(totalSeconds: number): string {
  if (totalSeconds <= 0) return '';
  if (totalSeconds >= 7 * 3600) return 'is-good';
  if (totalSeconds >= 5.5 * 3600) return 'is-fair';
  return 'is-short';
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
    } catch (err) {
      console.warn('Could not load sleep sessions:', err);
    } finally {
      setLoading(false);
    }
  }, [profile?.id, year, month]);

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

  const openNewForm = (preset: 'night' | 'afternoon' | 'power' = 'night') => {
    const base = parseDateKeyLocal(selectedDateStr);
    let sDate: Date;
    let eDate: Date;
    if (preset === 'night') {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1, 23, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 7, 0);
    } else if (preset === 'afternoon') {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 14, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 15, 0);
    } else {
      sDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 0);
      eDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 30);
    }
    setEditingId(null);
    setStartInput(toLocalDateTimeInput(sDate));
    setEndInput(toLocalDateTimeInput(eDate));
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
              onClick={() => setViewMonthDate(new Date(year, month - 1, 1))}
              aria-label="Previous month"
            >
              <ChevronLeftIcon size={15} />
            </button>
            <span className="fb-week-label">{monthTitle}</span>
            <button
              type="button"
              className="fb-week-nav-btn"
              onClick={() => setViewMonthDate(new Date(year, month + 1, 1))}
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
            {summary.daysLogged} / {monthDates.length}
          </div>
          <div className="fb-kpi-sub">Manual sleep records</div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-kpi-label">Avg Quality</div>
          <div className="fb-kpi-value" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {summary.avgQualityRating !== null ? (
              <>
                <StarIcon size={16} filled style={{ color: 'var(--fb-warning)' }} />
                <span>{summary.avgQualityRating} / 5</span>
              </>
            ) : (
              '—'
            )}
          </div>
          <div className="fb-kpi-sub">Optional self-rating</div>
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <p className="fb-analysis-eyebrow">Wake-Day Calendar</p>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                  {monthTitle}
                </h2>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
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
                const hrs = totalSec > 0 ? (totalSec / 3600).toFixed(1) : '';
                const cls = getSleepCellClass(totalSec);

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => setSelectedDateStr(dateStr)}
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
                        fontSize: 10,
                        fontWeight: 700,
                        color: totalSec > 0 ? 'var(--fb-text-secondary)' : 'var(--fb-text-muted)',
                      }}
                    >
                      {hrs ? `${hrs}h` : '—'}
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
                7h+
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-info)' }} />
                5.5–7h
              </span>
              <span className="fb-dot-legend">
                <span className="fb-dot" style={{ background: 'var(--fb-warning)' }} />
                Under 5.5h
              </span>
            </div>
          </div>

          {/* 14-Day Duration Bar Strip */}
          <div className="fb-sleep-card">
            <p className="fb-analysis-eyebrow">Recent Trend</p>
            <h3 style={{ margin: '0 0 10px', fontSize: 15.5, fontWeight: 800, color: 'var(--fb-text)' }}>
              Daily Total Sleep
            </h3>
            <div className="fb-chart-shell">
              <svg viewBox="0 0 600 135" className="fb-chart-svg is-compact" role="img" aria-label="Daily sleep duration bars">
                <line x1={38} y1={18} x2={586} y2={18} stroke="var(--fb-border)" strokeDasharray="2 4" />
                <line x1={38} y1={62} x2={586} y2={62} stroke="var(--fb-border)" strokeDasharray="2 4" />
                <line x1={38} y1={106} x2={586} y2={106} stroke="var(--fb-border)" />
                <text x={30} y={22} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">10h</text>
                <text x={30} y={66} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">5h</text>
                <text x={30} y={110} textAnchor="end" fontSize={10} fill="var(--fb-text-muted)">0h</text>

                {/* 8h subtle guide line */}
                <line x1={38} y1={106 - 0.8 * 88} x2={586} y2={106 - 0.8 * 88} stroke="var(--fb-accent)" strokeDasharray="4 4" opacity={0.65} />

                {barDays.map((m, idx) => {
                  const slotW = (586 - 38) / Math.max(1, barDays.length);
                  const barW = Math.min(22, slotW * 0.58);
                  const cx = 38 + idx * slotW + slotW / 2;
                  const hrs = (summary.dailyTotalsSeconds[m.dateStr] || 0) / 3600;
                  const barH = hrs > 0 ? Math.max(4, Math.min(10, hrs) / 10 * 88) : 0;
                  const isSel = m.dateStr === selectedDateStr;
                  return (
                    <g
                      key={m.dateStr}
                      className="fb-chart-day-col"
                      onClick={() => setSelectedDateStr(m.dateStr)}
                    >
                      <rect x={38 + idx * slotW} y={12} width={slotW} height={116} fill="transparent" />
                      {barH > 0 ? (
                        <rect
                          x={cx - barW / 2}
                          y={106 - barH}
                          width={barW}
                          height={barH}
                          rx={4}
                          fill={hrs >= 7 ? 'var(--fb-success)' : hrs >= 5.5 ? 'var(--fb-info)' : 'var(--fb-warning)'}
                          opacity={isSel ? 1 : 0.78}
                        />
                      ) : (
                        <rect x={cx - barW / 2} y={103} width={barW} height={3} rx={1.5} fill="var(--fb-border-strong)" opacity={0.55} />
                      )}
                      <text
                        x={cx}
                        y={124}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={isSel ? 800 : 600}
                        fill={isSel ? 'var(--fb-accent)' : 'var(--fb-text-muted)'}
                      >
                        {m.dayNumber}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        </div>

        {/* Right Pane: Sticky Day Inspector & Log/Edit Form */}
        <aside className="fb-sleep-card fb-sleep-inspector">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 14 }}>
            <div>
              <p className="fb-analysis-eyebrow">Day Inspector</p>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                {selectedDateLabel}
              </h2>
              <div style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
                {selectedDayTotalSec > 0
                  ? `${formatSleepDuration(selectedDayTotalSec)} total · ${selectedDaySessions.length} ${selectedDaySessions.length === 1 ? 'session' : 'sessions'}`
                  : 'No sleep logged for this wake day'}
              </div>
            </div>

            {!showForm && (
              <button type="button" className="fb-ghost-pill-btn" onClick={() => openNewForm('night')}>
                <PlusIcon size={13} />
                <span>Add</span>
              </button>
            )}
          </div>

          {/* Quick presets */}
          {!showForm && (
            <div className="fb-sleep-preset-row" style={{ marginBottom: 14 }}>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => openNewForm('night')}>
                + Night Sleep (11 PM–7 AM)
              </button>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => openNewForm('afternoon')}>
                + Afternoon Nap
              </button>
              <button type="button" className="fb-sleep-preset-btn" onClick={() => openNewForm('power')}>
                + Evening Nap (30m)
              </button>
            </div>
          )}

          {errorMsg && (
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

          {showForm && (
            <form className="fb-sleep-form" onSubmit={handleSave}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                  {editingId ? 'Edit Sleep Session' : 'Log Sleep Session'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingId(null);
                    setErrorMsg(null);
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--fb-text-muted)',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>

              <div>
                <label className="fb-sleep-field-label" htmlFor="sleep-start">Went to Sleep</label>
                <input
                  id="sleep-start"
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
                  type="datetime-local"
                  className="fb-sleep-input"
                  value={endInput}
                  onChange={(e) => setEndInput(e.target.value)}
                  required
                />
              </div>

              {previewDurationSec > 0 && (
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '7px 10px',
                    borderRadius: 9,
                    background: 'var(--fb-surface)',
                    border: '1px solid var(--fb-border)',
                    color: 'var(--fb-accent-text)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  Duration: {formatSleepDuration(previewDurationSec)} • Counted in{' '}
                  {parseDateKeyLocal(previewWakeDate).toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })}{' '}
                  Sleep
                </div>
              )}

              <div>
                <label className="fb-sleep-field-label">Quality Rating (Optional)</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = (qualityRating || 0) >= star;
                    return (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setQualityRating(qualityRating === star ? null : star)}
                        aria-label={`Rate ${star} out of 5`}
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 9,
                          border: `1px solid ${active ? 'var(--fb-warning-border)' : 'var(--fb-border)'}`,
                          background: active ? 'var(--fb-warning-bg)' : 'var(--fb-surface)',
                          color: active ? 'var(--fb-warning)' : 'var(--fb-text-muted)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                        }}
                      >
                        <StarIcon size={16} filled={active} />
                      </button>
                    );
                  })}
                  {qualityRating && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)', marginLeft: 4 }}>
                      {qualityRating}/5
                    </span>
                  )}
                </div>
              </div>

              <div>
                <label className="fb-sleep-field-label" htmlFor="sleep-notes">Notes (Optional)</label>
                <textarea
                  id="sleep-notes"
                  rows={2}
                  className="fb-sleep-input"
                  placeholder="How did you feel waking up?"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                />
              </div>

              <button type="submit" className="fb-sleep-primary-btn" disabled={saving || previewDurationSec <= 0}>
                {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Sleep Session'}
              </button>
            </form>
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
              }}
            >
              No sleep sessions recorded for {selectedDateLabel}.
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
                            width: 28,
                            height: 28,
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
                            width: 28,
                            height: 28,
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
                        <span style={{ marginLeft: 4 }}>{s.quality_rating}/5 quality</span>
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
      </div>
    </div>
  );
};

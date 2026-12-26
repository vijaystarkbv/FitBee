import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Profile, Task, TaskDayOccurrence } from '../../types/database.types';
import {
  carryForwardTask,
  createTask,
  deleteTaskPermanently,
  dropTask,
  fetchTaskLineage,
  fetchTasksDayBundle,
  fetchTasksMonthSummary,
  formatTaskShortDate,
  JoinedTaskOccurrence,
  MonthDayTaskSummary,
  scheduleDeadlineTaskForDate,
  shiftTaskDateKey,
  TasksDayBundle,
  toggleCompleteTaskOccurrence,
  undoCarryForwardTask,
  unscheduleTaskToDeadlineOnly,
  updateTask,
} from '../../services/taskService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { useClock } from '../../hooks/useClock';
import { PortalModal } from '../common/PortalModal';
import { TasksMonthCalendar } from './TasksMonthCalendar';
import { getNextMondayKey, TaskDatePicker } from './TaskDatePicker';
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, TrashIcon } from '../Habits/icons/HabitsIcons';
import './tasks.css';

interface DailyTasksPageProps {
  profile: Profile;
  onBack: () => void;
}

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatHumanDate(dateStr: string, todayKey: string, tomorrowKey: string): string {
  const dt = parseDateKeyLocal(dateStr);
  const short = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  if (dateStr === todayKey) return `Today · ${short}`;
  if (dateStr === tomorrowKey) return `Tomorrow · ${short}`;
  return short;
}

const CalendarSmallIcon: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="18" rx="3" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);

const ArrowRightSmallIcon: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="5" y1="12" x2="19" y2="12" />
    <polyline points="12 5 19 12 12 19" />
  </svg>
);

export const DailyTasksPage: React.FC<DailyTasksPageProps> = ({ profile, onBack }) => {
  const { todayKey } = useClock();
  const tomorrowKey = useMemo(() => shiftTaskDateKey(todayKey, 1), [todayKey]);
  const threeDaysKey = useMemo(() => shiftTaskDateKey(todayKey, 3), [todayKey]);
  const nextMonKey = useMemo(() => getNextMondayKey(todayKey), [todayKey]);

  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [selectedDateStr, setSelectedDateStr] = useState<string>(todayKey);
  const [viewMonth, setViewMonth] = useState<Date>(() => {
    const dt = parseDateKeyLocal(todayKey);
    return new Date(dt.getFullYear(), dt.getMonth(), 1);
  });

  const [bundle, setBundle] = useState<TasksDayBundle | null>(null);
  const [monthSummaries, setMonthSummaries] = useState<Record<string, MonthDayTaskSummary>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showTriage, setShowTriage] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Inline Quick-Add (Scheduled Tasks)
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);

  // Inline Quick-Add (Deadlines)
  const [quickDueTitle, setQuickDueTitle] = useState('');
  const [quickDueDate, setQuickDueDate] = useState<string>(shiftTaskDateKey(todayKey, 2));
  const [quickDueSaving, setQuickDueSaving] = useState(false);
  const [showQuickDuePicker, setShowQuickDuePicker] = useState(false);

  // Quick Side-Action: Add / Change Deadline directly from any task row
  const [deadlinePickerTask, setDeadlinePickerTask] = useState<Task | null>(null);

  // Compact Task Composer Sheet (Edit Task or Rich Add from Quick-Add)
  const [showSheet, setShowSheet] = useState<boolean>(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formWhenDate, setFormWhenDate] = useState<string | null>(todayKey);
  const [formDueDate, setFormDueDate] = useState<string | null>(null);
  const [showDueSection, setShowDueSection] = useState(false);
  const [showNoteSection, setShowNoteSection] = useState(false);
  const [showWhenPicker, setShowWhenPicker] = useState(false);
  const [showSheetDuePicker, setShowSheetDuePicker] = useState(false);
  const [saving, setSaving] = useState(false);

  // Carry Forward Sheet (1-tap Tomorrow / Next Mon / Custom themed picker)
  const [carryItem, setCarryItem] = useState<JoinedTaskOccurrence | null>(null);
  const [showCarryPicker, setShowCarryPicker] = useState(false);

  // Lineage Audit Trail Modal
  const [lineageTask, setLineageTask] = useState<Task | null>(null);
  const [lineageRows, setLineageRows] = useState<TaskDayOccurrence[]>([]);

  const isViewingToday = selectedDateStr === todayKey;

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((curr) => (curr === msg ? null : curr)), 3200);
  };

  // Press 'N' anywhere outside inputs to jump straight into quick-add
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showSheet || carryItem || deadlinePickerTask || lineageTask) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        quickInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSheet, carryItem, deadlinePickerTask, lineageTask]);

  const loadAll = useCallback(async () => {
    if (!profile?.id) return;
    setLoading(true);
    try {
      const [dayData, monthData] = await Promise.all([
        fetchTasksDayBundle(profile.id, selectedDateStr, todayKey),
        fetchTasksMonthSummary(profile.id, viewMonth.getFullYear(), viewMonth.getMonth(), todayKey),
      ]);
      setBundle(dayData);
      setMonthSummaries(monthData);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load tasks.');
    } finally {
      setLoading(false);
    }
  }, [profile?.id, selectedDateStr, todayKey, viewMonth]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const sync = () => void loadAll();
    window.addEventListener(REALTIME_EVENTS.TASKS_UPDATED, sync);
    return () => window.removeEventListener(REALTIME_EVENTS.TASKS_UPDATED, sync);
  }, [loadAll]);

  const handleSelectDate = (dateStr: string) => {
    setSelectedDateStr(dateStr);
    const dt = parseDateKeyLocal(dateStr);
    if (dt.getFullYear() !== viewMonth.getFullYear() || dt.getMonth() !== viewMonth.getMonth()) {
      setViewMonth(new Date(dt.getFullYear(), dt.getMonth(), 1));
    }
  };

  // ── Inline Quick-Add: Scheduled Task (1 tap type + Enter) ──
  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickTitle.trim();
    if (!text || quickSaving) return;
    setQuickSaving(true);
    setErrorMsg(null);
    try {
      await createTask(profile.id, {
        title: text,
        scheduledDate: selectedDateStr,
        dueDate: null,
      });
      setQuickTitle('');
      await loadAll();
      quickInputRef.current?.focus();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not add task.');
    } finally {
      setQuickSaving(false);
    }
  };

  // ── Inline Quick-Add: Deadline Task ──
  const handleQuickAddDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickDueTitle.trim();
    if (!text || quickDueSaving) return;
    setQuickDueSaving(true);
    setErrorMsg(null);
    try {
      await createTask(profile.id, {
        title: text,
        scheduledDate: null,
        dueDate: quickDueDate,
      });
      setQuickDueTitle('');
      flashToast(`Added deadline for ${formatTaskShortDate(quickDueDate)} ✓`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not add deadline.');
    } finally {
      setQuickDueSaving(false);
    }
  };

  // Promote typed quick-add title cleanly into the compact sheet
  const promoteQuickAddToSheet = (expandDue: boolean) => {
    setEditingTask(null);
    setFormTitle(quickTitle.trim());
    setFormNotes('');
    setFormWhenDate(selectedDateStr);
    setFormDueDate(null);
    setShowDueSection(expandDue);
    setShowNoteSection(!expandDue);
    setErrorMsg(null);
    setShowSheet(true);
  };

  const openEditSheet = (task: Task) => {
    setEditingTask(task);
    setFormTitle(task.title);
    setFormNotes(task.notes || '');
    setFormWhenDate(task.current_scheduled_date || null);
    setFormDueDate(task.due_date || null);
    setShowDueSection(Boolean(task.due_date));
    setShowNoteSection(Boolean(task.notes));
    setErrorMsg(null);
    setShowSheet(true);
  };

  const orphanError = !editingTask && !formWhenDate && !formDueDate;

  const handleSubmitSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitle.trim();
    if (!cleanTitle) {
      setErrorMsg('Enter a task title.');
      return;
    }
    if (orphanError) {
      setErrorMsg('Pick a day or add a deadline so this task does not disappear.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      if (editingTask) {
        await updateTask(profile.id, editingTask.id, {
          title: cleanTitle,
          notes: showNoteSection ? formNotes : editingTask.notes,
          dueDate: formDueDate || null,
        });
        flashToast('Task updated ✓');
      } else {
        await createTask(profile.id, {
          title: cleanTitle,
          notes: showNoteSection ? formNotes : null,
          scheduledDate: formWhenDate,
          dueDate: formDueDate,
        });
        setQuickTitle('');
        flashToast(
          formWhenDate
            ? `Added to ${formatTaskShortDate(formWhenDate)} ✓`
            : 'Added deadline task ✓'
        );
      }
      setShowSheet(false);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save task.');
    } finally {
      setSaving(false);
    }
  };

  const handleSetRowDeadline = async (task: Task, nextDue: string | null) => {
    setBusyId(task.id);
    try {
      await updateTask(profile.id, task.id, { dueDate: nextDue });
      flashToast(nextDue ? `Deadline set to ${formatTaskShortDate(nextDue)} ✓` : 'Deadline removed');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not update deadline.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleComplete = async (
    task: Task,
    scheduledDate: string | null,
    nextDone: boolean
  ) => {
    setBusyId(task.id);
    try {
      await toggleCompleteTaskOccurrence(profile.id, task.id, scheduledDate, nextDone, todayKey);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not update task.');
    } finally {
      setBusyId(null);
    }
  };

  const executeCarryForward = async (item: JoinedTaskOccurrence, toDate: string) => {
    setBusyId(item.task.id);
    setErrorMsg(null);
    try {
      await carryForwardTask(profile.id, item.task.id, item.occurrence.scheduled_date, toDate);
      setCarryItem(null);
      setShowCarryPicker(false);
      flashToast(`Carried forward to ${formatTaskShortDate(toDate)} ✓`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not carry task forward.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUndoCarry = async (taskId: string, targetDate: string) => {
    setBusyId(taskId);
    try {
      await undoCarryForwardTask(profile.id, taskId, targetDate);
      flashToast('Carry-forward undone ✓');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not undo carry-forward.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDropTask = async (taskId: string, occDate?: string | null) => {
    setBusyId(taskId);
    try {
      await dropTask(profile.id, taskId, occDate);
      flashToast('Task dropped (past history preserved)');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not drop task.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    const ok = window.confirm(
      `Delete "${task.title}"? This removes it from all days (use Drop to keep history).`
    );
    if (!ok) return;
    setBusyId(task.id);
    try {
      await deleteTaskPermanently(profile.id, task.id);
      flashToast('Task deleted');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not delete task.');
    } finally {
      setBusyId(null);
    }
  };

  const openLineage = async (task: Task) => {
    setLineageTask(task);
    setLineageRows([]);
    const rows = await fetchTaskLineage(profile.id, task.id);
    setLineageRows(rows);
  };

  const selectedDateHeading = useMemo(() => {
    const dt = parseDateKeyLocal(selectedDateStr);
    const label = dt.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    return isViewingToday ? `Today · ${label}` : label;
  }, [selectedDateStr, isViewingToday]);

  const stats = bundle?.stats;
  const unresolvedPast = bundle?.unresolvedPast || [];

  return (
    <div className="fb-tasks-page fitbee-page-enter">
      {/* Clean Header (Zero Duplicate "+ New Task" Button!) */}
      <div className="fb-tasks-topbar">
        <div>
          <button
            type="button"
            className="fb-ghost-pill-btn"
            style={{ marginBottom: 8 }}
            onClick={onBack}
          >
            <ChevronLeftIcon size={15} />
            <span>Back to Routine</span>
          </button>
          <h1 style={{ margin: 0, fontSize: 25, fontWeight: 800, color: 'var(--fb-text)', letterSpacing: '-0.02em' }}>
            Daily Tasks
          </h1>
          <p style={{ margin: '3px 0 0', fontSize: 13, color: 'var(--fb-text-secondary)', fontWeight: 500 }}>
            {selectedDateHeading}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <div className="fb-week-switcher">
            <button
              type="button"
              className="fb-week-nav-btn"
              aria-label="Previous day"
              onClick={() => handleSelectDate(shiftTaskDateKey(selectedDateStr, -1))}
            >
              <ChevronLeftIcon size={15} />
            </button>
            <span className="fb-week-label">{formatTaskShortDate(selectedDateStr)}</span>
            <button
              type="button"
              className="fb-week-nav-btn"
              aria-label="Next day"
              onClick={() => handleSelectDate(shiftTaskDateKey(selectedDateStr, 1))}
            >
              <ChevronRightIcon size={15} />
            </button>
          </div>

          {!isViewingToday && (
            <button type="button" className="fb-ghost-pill-btn" onClick={() => handleSelectDate(todayKey)}>
              Today
            </button>
          )}
        </div>
      </div>

      {errorMsg && !showSheet && !carryItem && (
        <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 12, background: 'var(--fb-danger-soft)', border: '1px solid var(--fb-danger-border)', color: 'var(--fb-danger-text)', fontSize: 13, fontWeight: 600 }}>
          {errorMsg}
        </div>
      )}

      {/* Mutually Exclusive Daily Breakdown KPI Row */}
      <div className="fb-tasks-stat-row">
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Completed</div>
          <div className="fb-tasks-stat-val">
            {stats ? stats.completedScheduled + stats.unscheduledCompletedOnDay : 0}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
            of {stats ? stats.totalScheduled + stats.unscheduledCompletedOnDay : 0} counted
          </div>
        </div>
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Carried Forward</div>
          <div className="fb-tasks-stat-val">{stats?.carriedForward || 0}</div>
          <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>Not counted done</div>
        </div>
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Remaining</div>
          <div className="fb-tasks-stat-val">{stats?.pending || 0}</div>
          <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>Pending this day</div>
        </div>
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Completion Rate</div>
          <div className="fb-tasks-stat-val">
            {stats && stats.completionPct !== null ? `${stats.completionPct}%` : '—'}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>Strict daily ratio</div>
        </div>
      </div>

      {/* Collapsible "Unfinished from Previous Days" Manual Triage Banner */}
      {isViewingToday && unresolvedPast.length > 0 && (
        <div className="fb-tasks-triage-banner">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--fb-warning-text)' }}>
              Unfinished from previous days ({unresolvedPast.length}) — Carry over to today?
            </span>
            <button type="button" className="fb-task-chip-btn" onClick={() => setShowTriage((v) => !v)}>
              {showTriage ? 'Hide' : 'Review'}
            </button>
          </div>
          {showTriage && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {unresolvedPast.map((item) => (
                <div key={item.occurrence.id} className="fb-tasks-triage-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>{item.task.title}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
                      From {formatTaskShortDate(item.occurrence.scheduled_date)}
                      {item.task.due_date ? ` · Due ${formatTaskShortDate(item.task.due_date)}` : ''}
                      {item.task.carry_count > 0 ? ` · ↪ ${item.task.carry_count}×` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className="fb-task-chip-btn is-accent"
                      disabled={busyId === item.task.id}
                      onClick={() => executeCarryForward(item, todayKey)}
                    >
                      Carry to Today
                    </button>
                    <button
                      type="button"
                      className="fb-task-chip-btn"
                      onClick={() => handleToggleComplete(item.task, item.occurrence.scheduled_date, true)}
                    >
                      Done That Day
                    </button>
                    <button
                      type="button"
                      className="fb-task-chip-btn"
                      onClick={() => handleDropTask(item.task.id, item.occurrence.scheduled_date)}
                    >
                      Drop
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main 2-Pane Workspace */}
      <div className="fb-tasks-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* ── Scheduled Tasks with Inline Quick-Add ── */}
          <section className="fb-tasks-card">
            <div style={{ marginBottom: 12 }}>
              <span className="fb-task-eyebrow">Scheduled Tasks</span>
              <h2 style={{ margin: '1px 0 0', fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                {isViewingToday ? `Today's Plan` : `${formatTaskShortDate(selectedDateStr)} Plan`}
              </h2>
            </div>

            <form className="fb-task-quickadd" onSubmit={handleQuickAddTask}>
              <input
                ref={quickInputRef}
                type="text"
                className="fb-task-quickadd-input"
                placeholder={`Add a task for ${isViewingToday ? 'today' : formatTaskShortDate(selectedDateStr)}…`}
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                aria-label="Quick add task"
              />
              <button
                type="submit"
                className="fb-task-quickadd-submit"
                disabled={!quickTitle.trim() || quickSaving}
                aria-label="Add task"
                title="Add task (Enter)"
              >
                +
              </button>
            </form>

            {quickTitle.trim().length > 0 && (
              <div className="fb-task-quickadd-meta">
                <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>Press Enter to add instantly, or:</span>
                <button type="button" className="fb-task-chip-btn is-accent" onClick={() => promoteQuickAddToSheet(true)}>
                  + Add Deadline
                </button>
                <button type="button" className="fb-task-chip-btn" onClick={() => promoteQuickAddToSheet(false)}>
                  + Note / Date
                </button>
              </div>
            )}

            {loading && !bundle ? (
              <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--fb-text-secondary)', fontSize: 13 }}>
                Loading tasks…
              </div>
            ) : !bundle || bundle.scheduled.length === 0 ? (
              <div className="fb-task-empty-box">
                Nothing scheduled for {formatTaskShortDate(selectedDateStr)} — type above to add a task.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                {bundle.scheduled.map((item) => {
                  const { task, occurrence, isOverdue } = item;
                  const st = occurrence.day_status;
                  const isDone = st === 'completed';
                  const isCarried = st === 'carried_forward';
                  const isDropped = st === 'dropped';
                  const isZombie = task.carry_count >= 2 && st === 'pending';

                  return (
                    <div
                      key={occurrence.id}
                      className={`fb-task-item${isDone ? ' is-completed' : ''}${isCarried ? ' is-carried' : ''}${isOverdue ? ' is-overdue' : ''}`}
                    >
                      <div className="fb-task-row-main">
                        <div className="fb-task-row-left">
                          <button
                            type="button"
                            className={`fb-task-check${isDone ? ' is-checked' : ''}`}
                            disabled={isCarried || isDropped || busyId === task.id}
                            aria-label={isDone ? 'Mark task incomplete' : 'Mark task complete'}
                            onClick={() => handleToggleComplete(task, occurrence.scheduled_date, !isDone)}
                          >
                            {isDone ? '✓' : ''}
                          </button>

                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: 14.5,
                                fontWeight: 650,
                                color: 'var(--fb-text)',
                                textDecoration: isDone || isDropped ? 'line-through' : 'none',
                              }}
                            >
                              {task.title}
                            </div>
                            {task.notes && (
                              <div style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', marginTop: 2 }}>
                                {task.notes}
                              </div>
                            )}

                            {(isCarried || occurrence.carried_from_date || isDropped || task.due_date) && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                                {isCarried && occurrence.carried_to_date && (
                                  <button type="button" className="fb-task-badge is-carried" onClick={() => openLineage(task)}>
                                    Carried → {formatTaskShortDate(occurrence.carried_to_date)}
                                  </button>
                                )}
                                {occurrence.carried_from_date && (
                                  <button type="button" className="fb-task-badge is-carried" onClick={() => openLineage(task)}>
                                    ↪ From {formatTaskShortDate(occurrence.carried_from_date)} ({task.carry_count}×)
                                  </button>
                                )}
                                {isDropped && <span className="fb-task-badge">Dropped</span>}
                                {task.due_date && (
                                  <button
                                    type="button"
                                    className={`fb-task-badge ${isOverdue ? 'is-overdue' : 'is-due'}`}
                                    onClick={() => setDeadlinePickerTask(task)}
                                    title="Tap to change or remove deadline"
                                  >
                                    {isOverdue ? `Overdue · Due ${formatTaskShortDate(task.due_date)}` : `Due ${formatTaskShortDate(task.due_date)}`}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Clean Side Action Icons (Deadline, Carry Forward, Edit, Delete) */}
                        <div className="fb-task-side-actions">
                          {!isCarried && !isDropped && (
                            <button
                              type="button"
                              className={`fb-task-icon-btn${task.due_date ? ' is-has-due' : ''}`}
                              title={task.due_date ? `Change deadline (Due ${formatTaskShortDate(task.due_date)})` : 'Add deadline'}
                              aria-label={task.due_date ? 'Change deadline' : 'Add deadline'}
                              onClick={() => setDeadlinePickerTask(task)}
                            >
                              <CalendarSmallIcon />
                            </button>
                          )}
                          {st === 'pending' && (
                            <button
                              type="button"
                              className="fb-task-icon-btn"
                              title="Carry forward to another day"
                              aria-label="Carry forward"
                              onClick={() => setCarryItem(item)}
                            >
                              <ArrowRightSmallIcon />
                            </button>
                          )}
                          <button
                            type="button"
                            className="fb-task-icon-btn"
                            title="Edit task"
                            aria-label="Edit task"
                            onClick={() => openEditSheet(task)}
                          >
                            <PencilIcon size={14} />
                          </button>
                          <button
                            type="button"
                            className="fb-task-icon-btn is-danger"
                            title="Delete task"
                            aria-label="Delete task"
                            onClick={() => handleDeleteTask(task)}
                          >
                            <TrashIcon size={14} />
                          </button>
                        </div>
                      </div>

                      {/* Contextual Recovery Chips (Only shown when relevant) */}
                      {((st === 'pending' && occurrence.carried_from_date) || isZombie) && (
                        <div className="fb-task-extra-actions">
                          {st === 'pending' && occurrence.carried_from_date && (
                            <button type="button" className="fb-task-chip-btn" onClick={() => handleUndoCarry(task.id, occurrence.scheduled_date)}>
                              Undo Carry
                            </button>
                          )}
                          {isZombie && (
                            <button type="button" className="fb-task-chip-btn" onClick={() => handleDropTask(task.id, occurrence.scheduled_date)}>
                              Drop / Won&apos;t Do
                            </button>
                          )}
                          {isZombie && task.due_date && (
                            <button
                              type="button"
                              className="fb-task-chip-btn"
                              onClick={() => unscheduleTaskToDeadlineOnly(profile.id, task.id, occurrence.scheduled_date).then(loadAll)}
                            >
                              Deadline Only
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* ── Unscheduled Deadlines with Inline Quick-Add ── */}
          <section className="fb-tasks-card">
            <div style={{ marginBottom: 12 }}>
              <span className="fb-task-eyebrow">Unscheduled Deadlines</span>
              <h2 style={{ margin: '1px 0 0', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                Deadlines &amp; Overdue
              </h2>
            </div>

            <form className="fb-task-quickadd" onSubmit={handleQuickAddDeadline}>
              <input
                type="text"
                className="fb-task-quickadd-input"
                placeholder="Add a deadline task…"
                value={quickDueTitle}
                onChange={(e) => setQuickDueTitle(e.target.value)}
                aria-label="Quick add deadline task"
              />
              <button
                type="button"
                className="fb-task-chip-btn is-accent"
                style={{ minHeight: 34, flexShrink: 0 }}
                onClick={() => setShowQuickDuePicker(true)}
                title="Pick deadline date"
              >
                Due {formatTaskShortDate(quickDueDate)}
              </button>
              <button
                type="submit"
                className="fb-task-quickadd-submit"
                disabled={!quickDueTitle.trim() || quickDueSaving}
                aria-label="Add deadline task"
                title="Add deadline (Enter)"
              >
                +
              </button>
            </form>

            {!bundle || bundle.deadlineTasks.length === 0 ? (
              <div className="fb-task-empty-box">
                No unscheduled deadlines — type above to track something due later.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {bundle.deadlineTasks.map(({ task, isOverdue }) => {
                  const isDone = task.status === 'completed';
                  return (
                    <div key={task.id} className={`fb-task-item${isDone ? ' is-completed' : ''}${isOverdue ? ' is-overdue' : ''}`}>
                      <div className="fb-task-row-main">
                        <div className="fb-task-row-left">
                          <button
                            type="button"
                            className={`fb-task-check${isDone ? ' is-checked' : ''}`}
                            onClick={() => handleToggleComplete(task, null, !isDone)}
                            aria-label={isDone ? 'Mark deadline incomplete' : 'Mark deadline complete'}
                          >
                            {isDone ? '✓' : ''}
                          </button>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 14.5, fontWeight: 650, color: 'var(--fb-text)', textDecoration: isDone ? 'line-through' : 'none' }}>
                              {task.title}
                            </div>
                            {task.notes && (
                              <div style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', marginTop: 2 }}>{task.notes}</div>
                            )}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                              <button
                                type="button"
                                className={`fb-task-badge ${isOverdue ? 'is-overdue' : 'is-due'}`}
                                onClick={() => setDeadlinePickerTask(task)}
                              >
                                {isOverdue ? `Overdue · Due ${formatTaskShortDate(task.due_date)}` : `Due ${formatTaskShortDate(task.due_date)}`}
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="fb-task-side-actions">
                          {!isDone && (
                            <button
                              type="button"
                              className="fb-task-chip-btn is-accent"
                              style={{ minHeight: 34 }}
                              onClick={() =>
                                scheduleDeadlineTaskForDate(profile.id, task.id, selectedDateStr).then(() => {
                                  flashToast(`Scheduled for ${formatTaskShortDate(selectedDateStr)} ✓`);
                                  void loadAll();
                                })
                              }
                            >
                              Plan {isViewingToday ? 'Today' : formatTaskShortDate(selectedDateStr)}
                            </button>
                          )}
                          <button
                            type="button"
                            className="fb-task-icon-btn is-has-due"
                            title="Change deadline"
                            aria-label="Change deadline"
                            onClick={() => setDeadlinePickerTask(task)}
                          >
                            <CalendarSmallIcon />
                          </button>
                          <button
                            type="button"
                            className="fb-task-icon-btn"
                            title="Edit deadline"
                            aria-label="Edit deadline"
                            onClick={() => openEditSheet(task)}
                          >
                            <PencilIcon size={14} />
                          </button>
                          <button
                            type="button"
                            className="fb-task-icon-btn is-danger"
                            title="Delete task"
                            aria-label="Delete task"
                            onClick={() => handleDeleteTask(task)}
                          >
                            <TrashIcon size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Tasks Month Calendar */}
        <aside className="fb-tasks-side">
          <TasksMonthCalendar
            year={viewMonth.getFullYear()}
            month={viewMonth.getMonth()}
            selectedDateStr={selectedDateStr}
            todayStr={todayKey}
            summaries={monthSummaries}
            onSelectDate={handleSelectDate}
            onPrevMonth={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
            onNextMonth={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))}
          />
        </aside>
      </div>

      {/* ── Compact Task Composer Sheet (Edit Task / Rich Create with Deadline & Note) ── */}
      {showSheet && (
        <PortalModal
          isOpen={showSheet}
          onClose={() => setShowSheet(false)}
          ariaLabel={editingTask ? 'Edit Task' : 'Task Options'}
          align={isMobile ? 'bottom' : 'center'}
          zIndex={1320}
        >
          <form className={`fb-task-sheet${isMobile ? ' is-sheet' : ''}`} onSubmit={handleSubmitSheet}>
            {isMobile && <div className="fb-task-sheet-handle" aria-hidden="true" />}

            <div className="fb-task-sheet-header">
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 750, color: 'var(--fb-text)' }}>
                {editingTask ? 'Edit Task' : 'Task Details'}
              </h2>
              <button type="button" className="fb-task-close-btn" aria-label="Close" onClick={() => setShowSheet(false)}>
                ×
              </button>
            </div>

            <div className="fb-task-sheet-body">
              {errorMsg && (
                <div style={{ padding: '9px 12px', borderRadius: 10, background: 'var(--fb-danger-soft)', border: '1px solid var(--fb-danger-border)', color: 'var(--fb-danger-text)', fontSize: 12.5, fontWeight: 600 }}>
                  {errorMsg}
                </div>
              )}

              <input
                type="text"
                className="fb-task-input"
                aria-label="Task title"
                placeholder="Buy groceries, finish homework, call Alex…"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                autoFocus
                required
              />

              {!editingTask && (
                <div>
                  <div className="fb-task-section-head">
                    <span className="fb-task-section-label">When</span>
                    <span className="fb-task-section-val">
                      {formWhenDate ? formatHumanDate(formWhenDate, todayKey, tomorrowKey) : 'Unscheduled'}
                    </span>
                  </div>
                  <div className="fb-task-pills-row">
                    <button
                      type="button"
                      className={`fb-task-pill-btn${formWhenDate === selectedDateStr ? ' is-active' : ''}`}
                      onClick={() => setFormWhenDate(selectedDateStr)}
                    >
                      {isViewingToday ? 'Today' : formatTaskShortDate(selectedDateStr)}
                    </button>
                    {!isViewingToday && (
                      <button
                        type="button"
                        className={`fb-task-pill-btn${formWhenDate === todayKey ? ' is-active' : ''}`}
                        onClick={() => setFormWhenDate(todayKey)}
                      >
                        Today
                      </button>
                    )}
                    <button
                      type="button"
                      className={`fb-task-pill-btn${formWhenDate === tomorrowKey ? ' is-active' : ''}`}
                      onClick={() => setFormWhenDate(tomorrowKey)}
                    >
                      Tomorrow
                    </button>
                    <button
                      type="button"
                      className={`fb-task-pill-btn${formWhenDate && formWhenDate !== selectedDateStr && formWhenDate !== todayKey && formWhenDate !== tomorrowKey ? ' is-active' : ''}`}
                      onClick={() => setShowWhenPicker(true)}
                    >
                      <CalendarSmallIcon />
                      <span>Pick date</span>
                    </button>
                    <button
                      type="button"
                      className={`fb-task-pill-btn${formWhenDate === null ? ' is-active' : ''}`}
                      onClick={() => {
                        setFormWhenDate(null);
                        setShowDueSection(true);
                      }}
                    >
                      No day
                    </button>
                  </div>
                </div>
              )}

              {/* Progressive Disclosure Toggle Pills */}
              {(!showDueSection || !showNoteSection) && (
                <div className="fb-task-pills-row">
                  {!showDueSection && (
                    <button type="button" className="fb-task-pill-btn" onClick={() => setShowDueSection(true)}>
                      <CalendarSmallIcon />
                      <span>+ Add deadline</span>
                    </button>
                  )}
                  {!showNoteSection && (
                    <button type="button" className="fb-task-pill-btn" onClick={() => setShowNoteSection(true)}>
                      + Add note
                    </button>
                  )}
                </div>
              )}

              {/* Expanded Deadline Block */}
              {showDueSection && (
                <div className="fb-task-disclosure-box">
                  <div className="fb-task-section-head">
                    <span className="fb-task-section-label">
                      Deadline {formDueDate ? `· ${formatTaskShortDate(formDueDate)}` : ''}
                    </span>
                    <button
                      type="button"
                      className="fb-task-chip-btn"
                      onClick={() => {
                        setFormDueDate(null);
                        if (formWhenDate) setShowDueSection(false);
                      }}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="fb-task-pills-row">
                    {[
                      { label: 'Tomorrow', val: tomorrowKey },
                      { label: 'In 3 days', val: threeDaysKey },
                      { label: 'Next Mon', val: nextMonKey },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        className={`fb-task-pill-btn${formDueDate === opt.val ? ' is-active' : ''}`}
                        onClick={() => setFormDueDate(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`fb-task-pill-btn${formDueDate && ![tomorrowKey, threeDaysKey, nextMonKey].includes(formDueDate) ? ' is-active' : ''}`}
                      onClick={() => setShowSheetDuePicker(true)}
                    >
                      <CalendarSmallIcon />
                      <span>Pick date</span>
                    </button>
                  </div>
                  {formWhenDate && (
                    <div className="fb-task-helper">
                      Stays fixed even if you carry this task forward.
                    </div>
                  )}
                </div>
              )}

              {/* Expanded Note Block */}
              {showNoteSection && (
                <div>
                  <div className="fb-task-section-head">
                    <span className="fb-task-section-label">Note</span>
                    {!formNotes.trim() && (
                      <button type="button" className="fb-task-chip-btn" onClick={() => setShowNoteSection(false)}>
                        Hide
                      </button>
                    )}
                  </div>
                  <textarea
                    className="fb-task-textarea"
                    rows={2}
                    placeholder="Add details, links, or reminders…"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                </div>
              )}

              {orphanError && (
                <div style={{ padding: '9px 12px', borderRadius: 10, background: 'var(--fb-warning-bg)', border: '1px solid var(--fb-warning-border)', color: 'var(--fb-warning-text)', fontSize: 12.5, fontWeight: 600 }}>
                  Pick a day or add a deadline so this task doesn&apos;t disappear.
                </div>
              )}
            </div>

            <div className="fb-task-sheet-footer">
              <button type="button" className="fb-task-btn-secondary" onClick={() => setShowSheet(false)}>
                Cancel
              </button>
              <button type="submit" className="fb-task-btn-primary" disabled={saving || !formTitle.trim() || orphanError}>
                {saving ? 'Saving…' : editingTask ? 'Save Changes' : formWhenDate ? 'Add Task' : 'Add Deadline'}
              </button>
            </div>
          </form>
        </PortalModal>
      )}

      {/* ── Carry Forward Sheet (1-Tap Tomorrow / Next Mon / Custom Calendar) ── */}
      {carryItem && (
        <PortalModal
          isOpen={Boolean(carryItem)}
          onClose={() => setCarryItem(null)}
          ariaLabel="Carry Forward Task"
          align={isMobile ? 'bottom' : 'center'}
          zIndex={1340}
        >
          <div className={`fb-task-sheet${isMobile ? ' is-sheet' : ''}`}>
            {isMobile && <div className="fb-task-sheet-handle" aria-hidden="true" />}
            <div className="fb-task-sheet-header">
              <h3 style={{ margin: 0, fontSize: 17.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                Carry Forward
              </h3>
              <button type="button" className="fb-task-close-btn" aria-label="Close" onClick={() => setCarryItem(null)}>
                ×
              </button>
            </div>
            <div className="fb-task-sheet-body">
              <div style={{ fontSize: 13.5, color: 'var(--fb-text-secondary)', lineHeight: 1.45 }}>
                <strong style={{ color: 'var(--fb-text)' }}>{carryItem.task.title}</strong> — {formatTaskShortDate(carryItem.occurrence.scheduled_date)} stays recorded as <em>Carried forward</em>.
                {carryItem.task.due_date ? ` Deadline (${formatTaskShortDate(carryItem.task.due_date)}) stays fixed.` : ''}
              </div>
              <div className="fb-task-pills-row">
                <button
                  type="button"
                  className="fb-task-pill-btn is-active"
                  disabled={busyId === carryItem.task.id}
                  onClick={() => executeCarryForward(carryItem, shiftTaskDateKey(carryItem.occurrence.scheduled_date, 1))}
                >
                  Next day ({formatTaskShortDate(shiftTaskDateKey(carryItem.occurrence.scheduled_date, 1))})
                </button>
                {getNextMondayKey(carryItem.occurrence.scheduled_date) > shiftTaskDateKey(carryItem.occurrence.scheduled_date, 1) && (
                  <button
                    type="button"
                    className="fb-task-pill-btn"
                    disabled={busyId === carryItem.task.id}
                    onClick={() => executeCarryForward(carryItem, getNextMondayKey(carryItem.occurrence.scheduled_date))}
                  >
                    Next Mon ({formatTaskShortDate(getNextMondayKey(carryItem.occurrence.scheduled_date))})
                  </button>
                )}
                <button
                  type="button"
                  className="fb-task-pill-btn"
                  onClick={() => setShowCarryPicker(true)}
                >
                  <CalendarSmallIcon />
                  <span>Pick date…</span>
                </button>
              </div>
            </div>
          </div>
        </PortalModal>
      )}

      {/* ── Themed Botanical/Forest Calendar Pickers (Zero Native Popups!) ── */}
      <TaskDatePicker
        isOpen={Boolean(deadlinePickerTask)}
        onClose={() => setDeadlinePickerTask(null)}
        title={deadlinePickerTask?.due_date ? 'Change Deadline' : 'Add Deadline'}
        selectedDateStr={deadlinePickerTask?.due_date || null}
        todayStr={todayKey}
        allowClear={Boolean(deadlinePickerTask?.due_date)}
        quickOptions={[
          { label: 'Tomorrow', dateStr: tomorrowKey },
          { label: 'In 3 days', dateStr: threeDaysKey },
          { label: 'Next Mon', dateStr: nextMonKey },
        ]}
        onSelectDate={(d) => {
          if (deadlinePickerTask) {
            void handleSetRowDeadline(deadlinePickerTask, d);
          }
        }}
      />

      <TaskDatePicker
        isOpen={showQuickDuePicker}
        onClose={() => setShowQuickDuePicker(false)}
        title="Pick Deadline Date"
        selectedDateStr={quickDueDate}
        todayStr={todayKey}
        quickOptions={[
          { label: 'Tomorrow', dateStr: tomorrowKey },
          { label: 'In 3 days', dateStr: threeDaysKey },
          { label: 'Next Mon', dateStr: nextMonKey },
        ]}
        onSelectDate={(d) => {
          if (d) setQuickDueDate(d);
        }}
      />

      <TaskDatePicker
        isOpen={showWhenPicker}
        onClose={() => setShowWhenPicker(false)}
        title="Schedule Task Day"
        selectedDateStr={formWhenDate}
        todayStr={todayKey}
        quickOptions={[
          { label: 'Today', dateStr: todayKey },
          { label: 'Tomorrow', dateStr: tomorrowKey },
          { label: '+3 days', dateStr: threeDaysKey },
        ]}
        onSelectDate={(d) => setFormWhenDate(d)}
      />

      <TaskDatePicker
        isOpen={showSheetDuePicker}
        onClose={() => setShowSheetDuePicker(false)}
        title="Pick Deadline"
        selectedDateStr={formDueDate}
        todayStr={todayKey}
        allowClear
        quickOptions={[
          { label: 'Tomorrow', dateStr: tomorrowKey },
          { label: 'In 3 days', dateStr: threeDaysKey },
          { label: 'Next Mon', dateStr: nextMonKey },
        ]}
        onSelectDate={(d) => setFormDueDate(d)}
      />

      <TaskDatePicker
        isOpen={Boolean(carryItem && showCarryPicker)}
        onClose={() => setShowCarryPicker(false)}
        title="Carry Forward To"
        selectedDateStr={carryItem ? shiftTaskDateKey(carryItem.occurrence.scheduled_date, 1) : tomorrowKey}
        todayStr={todayKey}
        minDateStr={carryItem ? shiftTaskDateKey(carryItem.occurrence.scheduled_date, 1) : tomorrowKey}
        onSelectDate={(d) => {
          if (carryItem && d) {
            void executeCarryForward(carryItem, d);
          }
        }}
      />

      {/* Lineage Audit Trail Modal */}
      {lineageTask && (
        <PortalModal isOpen={Boolean(lineageTask)} onClose={() => setLineageTask(null)} ariaLabel="Task History" align={isMobile ? 'bottom' : 'center'} zIndex={1360}>
          <div className={`fb-task-sheet${isMobile ? ' is-sheet' : ''}`}>
            {isMobile && <div className="fb-task-sheet-handle" aria-hidden="true" />}
            <div className="fb-task-sheet-header">
              <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                Task History
              </h3>
              <button type="button" className="fb-task-close-btn" aria-label="Close" onClick={() => setLineageTask(null)}>
                ×
              </button>
            </div>
            <div className="fb-task-sheet-body">
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)' }}>{lineageTask.title}</div>
              <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                Created {formatTaskShortDate(lineageTask.created_at.slice(0, 10))}
                {lineageTask.due_date ? ` · Original Deadline: ${formatTaskShortDate(lineageTask.due_date)}` : ''}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {lineageRows.map((r) => (
                  <div key={r.id} style={{ fontSize: 12.5, padding: '8px 11px', borderRadius: 10, background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', display: 'flex', justifyContent: 'space-between', color: 'var(--fb-text-secondary)' }}>
                    <span>{formatTaskShortDate(r.scheduled_date)}</span>
                    <strong style={{ color: 'var(--fb-text)', textTransform: 'capitalize' }}>
                      {r.day_status.replace('_', ' ')}
                      {r.carried_to_date ? ` → ${formatTaskShortDate(r.carried_to_date)}` : ''}
                    </strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </PortalModal>
      )}

      {toastMsg && (
        <div className="nut-undo-toast" role="status">
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
};

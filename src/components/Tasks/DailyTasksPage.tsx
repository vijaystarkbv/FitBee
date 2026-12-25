import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon, TrashIcon } from '../Habits/icons/HabitsIcons';
import './tasks.css';

interface DailyTasksPageProps {
  profile: Profile;
  onBack: () => void;
}

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export const DailyTasksPage: React.FC<DailyTasksPageProps> = ({ profile, onBack }) => {
  const { todayKey } = useClock();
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

  // Add / Edit Task Modal
  const [showTaskModal, setShowTaskModal] = useState<boolean>(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [formTitle, setFormTitle] = useState<string>('');
  const [formNotes, setFormNotes] = useState<string>('');
  const [formUseScheduled, setFormUseScheduled] = useState<boolean>(true);
  const [formScheduledDate, setFormScheduledDate] = useState<string>(todayKey);
  const [formDueDate, setFormDueDate] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  // Carry-Forward Modal (single task -> pick destination date)
  const [carryItem, setCarryItem] = useState<JoinedTaskOccurrence | null>(null);
  const [carryTargetDate, setCarryTargetDate] = useState<string>(shiftTaskDateKey(todayKey, 1));

  // Lineage Modal
  const [lineageTask, setLineageTask] = useState<Task | null>(null);
  const [lineageRows, setLineageRows] = useState<TaskDayOccurrence[]>([]);

  const isViewingToday = selectedDateStr === todayKey;

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((curr) => (curr === msg ? null : curr)), 3500);
  };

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

  const openCreateModal = (mode: 'scheduled' | 'deadline' = 'scheduled') => {
    setEditingTask(null);
    setFormTitle('');
    setFormNotes('');
    setFormUseScheduled(mode === 'scheduled');
    setFormScheduledDate(selectedDateStr);
    setFormDueDate(mode === 'deadline' ? shiftTaskDateKey(todayKey, 2) : '');
    setErrorMsg(null);
    setShowTaskModal(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setFormTitle(task.title);
    setFormNotes(task.notes || '');
    setFormUseScheduled(Boolean(task.current_scheduled_date));
    setFormScheduledDate(task.current_scheduled_date || selectedDateStr);
    setFormDueDate(task.due_date || '');
    setErrorMsg(null);
    setShowTaskModal(true);
  };

  const handleSubmitTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) {
      setErrorMsg('Please enter a task description.');
      return;
    }
    if (!editingTask && !formUseScheduled && !formDueDate) {
      setErrorMsg('Assign a day, set a deadline, or both.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      if (editingTask) {
        await updateTask(profile.id, editingTask.id, {
          title: formTitle.trim(),
          notes: formNotes,
          dueDate: formDueDate || null,
        });
        flashToast('Task updated ✓');
      } else {
        await createTask(profile.id, {
          title: formTitle.trim(),
          notes: formNotes,
          scheduledDate: formUseScheduled ? formScheduledDate : null,
          dueDate: formDueDate || null,
        });
        flashToast(
          formUseScheduled
            ? `Added to ${formatTaskShortDate(formScheduledDate)} ✓`
            : 'Added deadline task ✓'
        );
      }
      setShowTaskModal(false);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save task.');
    } finally {
      setSaving(false);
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

  const handleCarrySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!carryItem) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await carryForwardTask(
        profile.id,
        carryItem.task.id,
        carryItem.occurrence.scheduled_date,
        carryTargetDate
      );
      setCarryItem(null);
      flashToast(`Carried forward to ${formatTaskShortDate(carryTargetDate)} ✓`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not carry task forward.');
    } finally {
      setSaving(false);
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
      flashToast('Task marked dropped (past history kept)');
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not drop task.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    const ok = window.confirm(
      `Permanently delete "${task.title}"? This removes it from all days (use Drop to keep history).`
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
      {/* Top Bar */}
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
            <button
              type="button"
              className="fb-ghost-pill-btn"
              onClick={() => handleSelectDate(todayKey)}
            >
              Today
            </button>
          )}

          <button
            id="add-task-btn"
            type="button"
            onClick={() => openCreateModal('scheduled')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '9px 15px',
              borderRadius: 999,
              border: 'none',
              background: 'var(--fb-accent)',
              color: 'var(--fb-accent-on)',
              fontSize: 13,
              fontWeight: 750,
              cursor: 'pointer',
            }}
          >
            <PlusIcon size={14} />
            <span>New Task</span>
          </button>
        </div>
      </div>

      {errorMsg && !showTaskModal && !carryItem && (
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
          <div style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>
            of {stats ? stats.totalScheduled + stats.unscheduledCompletedOnDay : 0} counted
          </div>
        </div>
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Carried Forward</div>
          <div className="fb-tasks-stat-val">{stats?.carriedForward || 0}</div>
          <div style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>Not counted done</div>
        </div>
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Remaining</div>
          <div className="fb-tasks-stat-val">{stats?.pending || 0}</div>
          <div style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>Pending this day</div>
        </div>
        <div className="fb-tasks-stat-tile">
          <div className="fb-tasks-stat-label">Completion Rate</div>
          <div className="fb-tasks-stat-val">
            {stats && stats.completionPct !== null ? `${stats.completionPct}%` : '—'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>Strict daily ratio</div>
        </div>
      </div>

      {/* Collapsible "Unfinished from Yesterday / Past Days" Manual Triage Card (NO auto-carry!) */}
      {isViewingToday && unresolvedPast.length > 0 && (
        <div className="fb-tasks-triage-banner">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--fb-warning-text)' }}>
              Unfinished from previous days ({unresolvedPast.length}) — Carry over to today?
            </span>
            <button
              type="button"
              className="fb-task-chip-btn"
              onClick={() => setShowTriage((v) => !v)}
            >
              {showTriage ? 'Hide' : 'Review'}
            </button>
          </div>
          {showTriage && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {unresolvedPast.map((item) => (
                <div key={item.occurrence.id} className="fb-tasks-triage-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)' }}>{item.task.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)' }}>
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
                      onClick={async () => {
                        setBusyId(item.task.id);
                        try {
                          await carryForwardTask(profile.id, item.task.id, item.occurrence.scheduled_date, todayKey);
                          flashToast(`Carried "${item.task.title}" to Today ✓`);
                          await loadAll();
                        } finally {
                          setBusyId(null);
                        }
                      }}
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
          {/* Day-Assigned Tasks Card */}
          <section className="fb-tasks-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
              <div>
                <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
                  Scheduled Tasks
                </span>
                <h2 style={{ margin: '1px 0 0', fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
                  {formatTaskShortDate(selectedDateStr)} Plan
                </h2>
              </div>
              <button type="button" className="fb-task-chip-btn is-accent" onClick={() => openCreateModal('scheduled')}>
                + Add Task
              </button>
            </div>

            {loading && !bundle ? (
              <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>
                Loading tasks…
              </div>
            ) : !bundle || bundle.scheduled.length === 0 ? (
              <div style={{ padding: '22px 14px', textAlign: 'center', borderRadius: 14, border: '1px dashed var(--fb-border-strong)', background: 'var(--fb-surface-2)', fontSize: 13, color: 'var(--fb-text-muted)' }}>
                No tasks scheduled for {formatTaskShortDate(selectedDateStr)}. Add one above or keep deadline-only items below.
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
                      className={`fb-task-item ${isDone ? 'is-completed' : ''} ${isCarried ? 'is-carried' : ''} ${isOverdue ? 'is-overdue' : ''}`}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                        <button
                          type="button"
                          className={`fb-task-check ${isDone ? 'is-checked' : ''}`}
                          disabled={isCarried || isDropped || busyId === task.id}
                          aria-label={isDone ? 'Mark task incomplete' : 'Mark task complete'}
                          onClick={() => handleToggleComplete(task, occurrence.scheduled_date, !isDone)}
                        >
                          {isDone ? '✓' : ''}
                        </button>

                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 14,
                              fontWeight: 700,
                              color: 'var(--fb-text)',
                              textDecoration: isDone || isDropped ? 'line-through' : 'none',
                            }}
                          >
                            {task.title}
                          </div>
                          {task.notes && (
                            <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', marginTop: 2 }}>
                              {task.notes}
                            </div>
                          )}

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
                            {isDropped && (
                              <span className="fb-task-badge">Dropped</span>
                            )}
                            {task.due_date && (
                              <span className={`fb-task-badge ${isOverdue ? 'is-overdue' : 'is-due'}`}>
                                {isOverdue ? `Overdue · Due ${formatTaskShortDate(task.due_date)}` : `Due ${formatTaskShortDate(task.due_date)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="fb-task-actions">
                        {st === 'pending' && (
                          <button
                            type="button"
                            className="fb-task-chip-btn is-accent"
                            onClick={() => {
                              setCarryItem(item);
                              setCarryTargetDate(shiftTaskDateKey(occurrence.scheduled_date, 1));
                            }}
                          >
                            Carry Forward →
                          </button>
                        )}
                        {st === 'pending' && occurrence.carried_from_date && (
                          <button
                            type="button"
                            className="fb-task-chip-btn"
                            onClick={() => handleUndoCarry(task.id, occurrence.scheduled_date)}
                          >
                            Undo Carry
                          </button>
                        )}
                        {isZombie && (
                          <button
                            type="button"
                            className="fb-task-chip-btn"
                            onClick={() => handleDropTask(task.id, occurrence.scheduled_date)}
                          >
                            Drop / Won&apos;t Do
                          </button>
                        )}
                        {st === 'pending' && task.due_date && isZombie && (
                          <button
                            type="button"
                            className="fb-task-chip-btn"
                            onClick={() => unscheduleTaskToDeadlineOnly(profile.id, task.id, occurrence.scheduled_date).then(loadAll)}
                          >
                            Deadline Only
                          </button>
                        )}
                        <button type="button" className="fb-task-chip-btn" onClick={() => openEditModal(task)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="fb-task-chip-btn is-danger"
                          aria-label="Delete task"
                          onClick={() => handleDeleteTask(task)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Persistent Deadlines Section (Unscheduled — never forced into daily %) */}
          <section className="fb-tasks-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
              <div>
                <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
                  Unscheduled Deadlines
                </span>
                <h2 style={{ margin: '1px 0 0', fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                  Deadlines &amp; Overdue
                </h2>
              </div>
              <button type="button" className="fb-task-chip-btn" onClick={() => openCreateModal('deadline')}>
                + Add Deadline
              </button>
            </div>

            {!bundle || bundle.deadlineTasks.length === 0 ? (
              <div style={{ padding: '22px 14px', textAlign: 'center', borderRadius: 14, border: '1px dashed var(--fb-border-strong)', background: 'var(--fb-surface-2)', fontSize: 13, color: 'var(--fb-text-muted)' }}>
                No unscheduled deadline tasks. Add a deadline without picking a specific day — it stays visible here until finished.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {bundle.deadlineTasks.map(({ task, isOverdue }) => {
                  const isDone = task.status === 'completed';
                  return (
                    <div key={task.id} className={`fb-task-item ${isDone ? 'is-completed' : ''} ${isOverdue ? 'is-overdue' : ''}`}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                        <button
                          type="button"
                          className={`fb-task-check ${isDone ? 'is-checked' : ''}`}
                          onClick={() => handleToggleComplete(task, null, !isDone)}
                          aria-label={isDone ? 'Mark deadline incomplete' : 'Mark deadline complete'}
                        >
                          {isDone ? '✓' : ''}
                        </button>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', textDecoration: isDone ? 'line-through' : 'none' }}>
                            {task.title}
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                            <span className={`fb-task-badge ${isOverdue ? 'is-overdue' : 'is-due'}`}>
                              {isOverdue ? `Overdue · Due ${formatTaskShortDate(task.due_date)}` : `Due ${formatTaskShortDate(task.due_date)}`}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="fb-task-actions">
                        {!isDone && (
                          <button
                            type="button"
                            className="fb-task-chip-btn is-accent"
                            onClick={() =>
                              scheduleDeadlineTaskForDate(profile.id, task.id, selectedDateStr).then(() => {
                                flashToast(`Scheduled for ${formatTaskShortDate(selectedDateStr)} ✓`);
                                void loadAll();
                              })
                            }
                          >
                            Schedule for {isViewingToday ? 'Today' : formatTaskShortDate(selectedDateStr)}
                          </button>
                        )}
                        <button type="button" className="fb-task-chip-btn" onClick={() => openEditModal(task)}>
                          Edit
                        </button>
                        {!isDone && (
                          <button type="button" className="fb-task-chip-btn" onClick={() => handleDropTask(task.id, null)}>
                            Drop
                          </button>
                        )}
                        <button type="button" className="fb-task-chip-btn is-danger" onClick={() => handleDeleteTask(task)}>
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Pane: Sticky Tasks Month Calendar */}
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

      {/* Create / Edit Task Modal */}
      {showTaskModal && (
        <PortalModal isOpen={showTaskModal} onClose={() => setShowTaskModal(false)} ariaLabel="Task Editor" zIndex={1300}>
          <form
            onSubmit={handleSubmitTask}
            style={{
              background: 'var(--fb-surface)',
              border: '1px solid var(--fb-border)',
              borderRadius: 20,
              padding: '20px 22px',
              width: '100%',
              maxWidth: 460,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              boxShadow: 'var(--fb-shadow-lg)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}>
                {editingTask ? 'Edit Task' : 'New Task'}
              </h2>
              <button type="button" className="fb-sheet-close-btn" onClick={() => setShowTaskModal(false)}>×</button>
            </div>

            {errorMsg && (
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--fb-danger-soft)', color: 'var(--fb-danger-text)', fontSize: 12.5 }}>
                {errorMsg}
              </div>
            )}

            <div>
              <label className="fb-sleep-field-label" htmlFor="task-title">Task Description</label>
              <input
                id="task-title"
                className="fb-sleep-input"
                placeholder="e.g., Complete mathematics homework"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                autoFocus
                required
              />
            </div>

            {!editingTask && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700, color: 'var(--fb-text)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={formUseScheduled}
                    onChange={(e) => setFormUseScheduled(e.target.checked)}
                    style={{ accentColor: 'var(--fb-accent)', width: 16, height: 16 }}
                  />
                  <span>Assign to a specific day (optional)</span>
                </label>
                {formUseScheduled && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {[
                        { label: 'Today', val: todayKey },
                        { label: 'Tomorrow', val: shiftTaskDateKey(todayKey, 1) },
                        { label: '+3 days', val: shiftTaskDateKey(todayKey, 3) },
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          className={`fb-task-chip-btn ${formScheduledDate === opt.val ? 'is-accent' : ''}`}
                          onClick={() => setFormScheduledDate(opt.val)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="date"
                      className="fb-sleep-input"
                      value={formScheduledDate}
                      onChange={(e) => setFormScheduledDate(e.target.value)}
                    />
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="fb-sleep-field-label" htmlFor="task-due">Deadline (optional)</label>
              <div style={{ fontSize: 11, color: 'var(--fb-text-muted)', marginTop: -2, marginBottom: 6 }}>
                Stays fixed if you carry this task forward to another day.
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  id="task-due"
                  type="date"
                  className="fb-sleep-input"
                  value={formDueDate}
                  onChange={(e) => setFormDueDate(e.target.value)}
                />
                {formDueDate && (
                  <button type="button" className="fb-task-chip-btn" onClick={() => setFormDueDate('')}>
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="fb-sleep-field-label" htmlFor="task-notes">Notes (optional)</label>
              <textarea
                id="task-notes"
                rows={2}
                className="fb-sleep-input"
                style={{ resize: 'none' }}
                placeholder="Any details or reminder…"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="fb-ghost-pill-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setShowTaskModal(false)}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{ flex: 1.35, border: 'none', borderRadius: 12, background: 'var(--fb-accent)', color: 'var(--fb-accent-on)', fontSize: 13.5, fontWeight: 750, padding: '11px', cursor: 'pointer' }}
              >
                {saving ? 'Saving…' : editingTask ? 'Save Changes' : 'Create Task'}
              </button>
            </div>
          </form>
        </PortalModal>
      )}

      {/* Carry Forward Modal */}
      {carryItem && (
        <PortalModal isOpen={Boolean(carryItem)} onClose={() => setCarryItem(null)} ariaLabel="Carry Forward Task" zIndex={1320}>
          <form
            onSubmit={handleCarrySubmit}
            style={{
              background: 'var(--fb-surface)',
              border: '1px solid var(--fb-border)',
              borderRadius: 20,
              padding: '20px 22px',
              width: '100%',
              maxWidth: 420,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxShadow: 'var(--fb-shadow-lg)',
            }}
          >
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--fb-text)' }}>
              Carry Forward Task
            </h3>
            <div style={{ fontSize: 13, color: 'var(--fb-text-secondary)' }}>
              <strong>{carryItem.task.title}</strong> — {formatTaskShortDate(carryItem.occurrence.scheduled_date)} stays recorded as <em>Carried forward</em> (won&apos;t inflate completion %).
              {carryItem.task.due_date ? ` Original deadline (${formatTaskShortDate(carryItem.task.due_date)}) stays fixed.` : ''}
            </div>
            <div>
              <label className="fb-sleep-field-label" htmlFor="carry-dest-date">Move to Date</label>
              <input
                id="carry-dest-date"
                type="date"
                className="fb-sleep-input"
                min={shiftTaskDateKey(carryItem.occurrence.scheduled_date, 1)}
                value={carryTargetDate}
                onChange={(e) => setCarryTargetDate(e.target.value)}
                required
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="fb-ghost-pill-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setCarryItem(null)}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{ flex: 1.4, border: 'none', borderRadius: 12, background: 'var(--fb-accent)', color: 'var(--fb-accent-on)', fontSize: 13, fontWeight: 750, padding: '10px', cursor: 'pointer' }}
              >
                {saving ? 'Moving…' : 'Carry Forward'}
              </button>
            </div>
          </form>
        </PortalModal>
      )}

      {/* Lineage Audit Trail Modal */}
      {lineageTask && (
        <PortalModal isOpen={Boolean(lineageTask)} onClose={() => setLineageTask(null)} ariaLabel="Task History" zIndex={1330}>
          <div style={{ background: 'var(--fb-surface)', border: '1px solid var(--fb-border)', borderRadius: 20, padding: '20px 22px', width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--fb-text)' }}>
                Task History
              </h3>
              <button type="button" className="fb-sheet-close-btn" onClick={() => setLineageTask(null)}>×</button>
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>{lineageTask.title}</div>
            <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)' }}>
              Created {formatTaskShortDate(lineageTask.created_at.slice(0, 10))}
              {lineageTask.due_date ? ` · Original Deadline: ${formatTaskShortDate(lineageTask.due_date)}` : ''}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
              {lineageRows.map((r) => (
                <div key={r.id} style={{ fontSize: 12, padding: '7px 10px', borderRadius: 9, background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', display: 'flex', justifyContent: 'space-between', color: 'var(--fb-text-secondary)' }}>
                  <span>{formatTaskShortDate(r.scheduled_date)}</span>
                  <strong style={{ color: 'var(--fb-text)', textTransform: 'capitalize' }}>
                    {r.day_status.replace('_', ' ')}
                    {r.carried_to_date ? ` → ${formatTaskShortDate(r.carried_to_date)}` : ''}
                  </strong>
                </div>
              ))}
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

import { supabase } from './supabaseClient';
import { Task, TaskDayOccurrence } from '../types/database.types';
import { dispatchSyncEvent, REALTIME_EVENTS } from './realtimeService';
import { formatDateKey } from './streakService';

export interface JoinedTaskOccurrence {
  occurrence: TaskDayOccurrence;
  task: Task;
  isOverdue: boolean;
}

export interface DayTaskBreakdown {
  totalScheduled: number;
  completedScheduled: number;
  carriedForward: number;
  pending: number;
  dropped: number;
  unscheduledCompletedOnDay: number;
  completionPct: number | null; // null when denominator is 0
}

export interface TasksDayBundle {
  dateStr: string;
  scheduled: JoinedTaskOccurrence[];
  deadlineTasks: Array<{ task: Task; isOverdue: boolean }>; // Pure unscheduled deadlines (pending/overdue OR completed on dateStr)
  unresolvedPast: JoinedTaskOccurrence[]; // Pending occurrences strictly before todayStr (for manual triage banner)
  stats: DayTaskBreakdown;
}

export interface MonthDayTaskSummary {
  dateStr: string;
  totalScheduled: number;
  completed: number;
  carriedForward: number;
  pending: number;
  dropped: number;
  hasIncompleteDeadlineDue: boolean;
  hasOverdueDeadline: boolean;
  completionPct: number | null;
}

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function shiftTaskDateKey(dateStr: string, deltaDays: number): string {
  const dt = parseDateKeyLocal(dateStr);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateKey(dt);
}

export function formatTaskShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const dt = parseDateKeyLocal(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function computeDayTaskBreakdown(
  scheduled: JoinedTaskOccurrence[],
  unscheduledCompletedOnDay: number
): DayTaskBreakdown {
  const totalScheduled = scheduled.length;
  let completedScheduled = 0;
  let carriedForward = 0;
  let pending = 0;
  let dropped = 0;

  for (const item of scheduled) {
    const st = item.occurrence.day_status;
    if (st === 'completed') completedScheduled += 1;
    else if (st === 'carried_forward') carriedForward += 1;
    else if (st === 'dropped') dropped += 1;
    else pending += 1;
  }

  // Strictly honest denominator:
  // - Carried-forward NEVER inflates the source day (e.g. 2 completed / 5 total = 40%, NOT 80%)
  // - Unscheduled deadline tasks only enter denominator when completed on this day
  const numerator = completedScheduled + unscheduledCompletedOnDay;
  const denominator = totalScheduled + unscheduledCompletedOnDay;
  const completionPct = denominator > 0 ? Math.round((numerator / denominator) * 100) : null;

  return {
    totalScheduled,
    completedScheduled,
    carriedForward,
    pending,
    dropped,
    unscheduledCompletedOnDay,
    completionPct,
  };
}

export async function fetchTasksDayBundle(
  userId: string,
  dateStr: string,
  todayStr: string
): Promise<TasksDayBundle> {
  if (!userId) {
    return {
      dateStr,
      scheduled: [],
      deadlineTasks: [],
      unresolvedPast: [],
      stats: computeDayTaskBreakdown([], 0),
    };
  }

  const pastWindowStart = shiftTaskDateKey(todayStr, -14);

  const [occRes, tasksRes, unresolvedRes] = await Promise.all([
    supabase
      .from('task_day_occurrences')
      .select('*')
      .eq('user_id', userId)
      .eq('scheduled_date', dateStr)
      .order('created_at', { ascending: true }),
    supabase
      .from('tasks')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    supabase
      .from('task_day_occurrences')
      .select('*')
      .eq('user_id', userId)
      .eq('day_status', 'pending')
      .gte('scheduled_date', pastWindowStart)
      .lt('scheduled_date', todayStr)
      .order('scheduled_date', { ascending: false }),
  ]);

  const allTasks = (tasksRes.data || []) as Task[];
  const taskById = new Map(allTasks.map((t) => [t.id, t]));

  const scheduled: JoinedTaskOccurrence[] = ((occRes.data || []) as TaskDayOccurrence[])
    .map((occ) => {
      const task = taskById.get(occ.task_id);
      if (!task) return null;
      const isOverdue =
        Boolean(task.due_date) &&
        occ.day_status === 'pending' &&
        (task.due_date as string) < (dateStr > todayStr ? dateStr : todayStr);
      return { occurrence: occ, task, isOverdue };
    })
    .filter((x): x is JoinedTaskOccurrence => x !== null);

  // Pure deadline tasks: no current_scheduled_date and either still pending OR completed on dateStr
  const deadlineTasks: Array<{ task: Task; isOverdue: boolean }> = allTasks
    .filter((t) => {
      if (t.current_scheduled_date !== null) return false;
      if (!t.due_date) return false;
      if (t.status === 'pending') return true;
      return t.status === 'completed' && t.completed_on_date === dateStr;
    })
    .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''))
    .map((task) => ({
      task,
      isOverdue: task.status === 'pending' && Boolean(task.due_date) && (task.due_date as string) < todayStr,
    }));

  const unscheduledCompletedOnDay = allTasks.filter(
    (t) =>
      t.current_scheduled_date === null &&
      t.status === 'completed' &&
      t.completed_on_date === dateStr
  ).length;

  const unresolvedPast: JoinedTaskOccurrence[] = ((unresolvedRes.data || []) as TaskDayOccurrence[])
    .map((occ) => {
      const task = taskById.get(occ.task_id);
      if (!task || task.status !== 'pending') return null;
      const isOverdue = Boolean(task.due_date) && (task.due_date as string) < todayStr;
      return { occurrence: occ, task, isOverdue };
    })
    .filter((x): x is JoinedTaskOccurrence => x !== null);

  const stats = computeDayTaskBreakdown(scheduled, unscheduledCompletedOnDay);

  return {
    dateStr,
    scheduled,
    deadlineTasks,
    unresolvedPast,
    stats,
  };
}

export async function fetchTasksMonthSummary(
  userId: string,
  year: number,
  month: number,
  todayStr: string
): Promise<Record<string, MonthDayTaskSummary>> {
  if (!userId) return {};
  const pad = (n: number) => String(n).padStart(2, '0');
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startStr = `${year}-${pad(month + 1)}-01`;
  const endStr = `${year}-${pad(month + 1)}-${pad(daysInMonth)}`;

  const [occRes, dueRes] = await Promise.all([
    supabase
      .from('task_day_occurrences')
      .select('scheduled_date, day_status')
      .eq('user_id', userId)
      .gte('scheduled_date', startStr)
      .lte('scheduled_date', endStr),
    supabase
      .from('tasks')
      .select('due_date, status, current_scheduled_date, completed_on_date')
      .eq('user_id', userId)
      .gte('due_date', startStr)
      .lte('due_date', endStr),
  ]);

  const map: Record<string, MonthDayTaskSummary> = {};
  const ensure = (d: string): MonthDayTaskSummary => {
    if (!map[d]) {
      map[d] = {
        dateStr: d,
        totalScheduled: 0,
        completed: 0,
        carriedForward: 0,
        pending: 0,
        dropped: 0,
        hasIncompleteDeadlineDue: false,
        hasOverdueDeadline: false,
        completionPct: null,
      };
    }
    return map[d];
  };

  for (const row of (occRes.data || []) as Array<{ scheduled_date: string; day_status: string }>) {
    const s = ensure(row.scheduled_date);
    s.totalScheduled += 1;
    if (row.day_status === 'completed') s.completed += 1;
    else if (row.day_status === 'carried_forward') s.carriedForward += 1;
    else if (row.day_status === 'dropped') s.dropped += 1;
    else s.pending += 1;
  }

  for (const row of (dueRes.data || []) as Array<{ due_date: string | null; status: string }>) {
    if (!row.due_date || row.status !== 'pending') continue;
    const s = ensure(row.due_date);
    if (row.due_date < todayStr) s.hasOverdueDeadline = true;
    else s.hasIncompleteDeadlineDue = true;
  }

  Object.values(map).forEach((s) => {
    s.completionPct = s.totalScheduled > 0 ? Math.round((s.completed / s.totalScheduled) * 100) : null;
  });

  return map;
}

export async function fetchTaskLineage(
  userId: string,
  taskId: string
): Promise<TaskDayOccurrence[]> {
  const { data, error } = await supabase
    .from('task_day_occurrences')
    .select('*')
    .eq('user_id', userId)
    .eq('task_id', taskId)
    .order('scheduled_date', { ascending: true });
  if (error) {
    console.warn('Could not load task lineage:', error);
    return [];
  }
  return (data || []) as TaskDayOccurrence[];
}

export async function createTask(
  userId: string,
  input: {
    title: string;
    notes?: string | null;
    scheduledDate?: string | null;
    dueDate?: string | null;
  }
): Promise<Task> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) throw new Error('Task description is required.');
  if (!input.scheduledDate && !input.dueDate) {
    throw new Error('Pick a scheduled date, a deadline, or both.');
  }

  const { data: created, error } = await supabase
    .from('tasks')
    .insert({
      user_id: userId,
      title: cleanTitle,
      notes: input.notes?.trim() ? input.notes.trim() : null,
      due_date: input.dueDate || null,
      current_scheduled_date: input.scheduledDate || null,
      status: 'pending',
      carry_count: 0,
    })
    .select('*')
    .single();

  if (error || !created) {
    throw new Error(error?.message || 'Could not create task.');
  }

  if (input.scheduledDate) {
    const { error: occErr } = await supabase.from('task_day_occurrences').insert({
      user_id: userId,
      task_id: created.id,
      scheduled_date: input.scheduledDate,
      day_status: 'pending',
    });
    if (occErr) {
      throw new Error(occErr.message || 'Could not schedule task occurrence.');
    }
  }

  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'create', taskId: created.id });
  return created as Task;
}

export async function updateTask(
  userId: string,
  taskId: string,
  patch: { title?: string; notes?: string | null; dueDate?: string | null }
): Promise<Task> {
  const updates: Record<string, any> = { updated_at: new Date().toISOString() };
  if (patch.title !== undefined) updates.title = patch.title.trim();
  if (patch.notes !== undefined) updates.notes = patch.notes?.trim() ? patch.notes.trim() : null;
  if (patch.dueDate !== undefined) updates.due_date = patch.dueDate || null;

  const { data, error } = await supabase
    .from('tasks')
    .update(updates)
    .eq('id', taskId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error || !data) throw new Error(error?.message || 'Could not update task.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'update', taskId });
  return data as Task;
}

export async function toggleCompleteTaskOccurrence(
  userId: string,
  taskId: string,
  scheduledDate: string | null,
  markCompleted: boolean,
  todayStr: string
): Promise<void> {
  const nowIso = new Date().toISOString();

  if (scheduledDate) {
    await supabase
      .from('task_day_occurrences')
      .update({
        day_status: markCompleted ? 'completed' : 'pending',
        acted_at: markCompleted ? nowIso : null,
      })
      .eq('user_id', userId)
      .eq('task_id', taskId)
      .eq('scheduled_date', scheduledDate);
  }

  const { error } = await supabase
    .from('tasks')
    .update({
      status: markCompleted ? 'completed' : 'pending',
      completed_at: markCompleted ? nowIso : null,
      completed_on_date: markCompleted ? (scheduledDate || todayStr) : null,
      updated_at: nowIso,
    })
    .eq('id', taskId)
    .eq('user_id', userId);

  if (error) throw new Error(error.message || 'Could not update task completion.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'toggle', taskId });
}

export async function scheduleDeadlineTaskForDate(
  userId: string,
  taskId: string,
  targetDateStr: string
): Promise<void> {
  const { error: occErr } = await supabase
    .from('task_day_occurrences')
    .upsert(
      {
        user_id: userId,
        task_id: taskId,
        scheduled_date: targetDateStr,
        day_status: 'pending',
      },
      { onConflict: 'task_id,scheduled_date' }
    );
  if (occErr) throw new Error(occErr.message || 'Could not schedule task.');

  const { error } = await supabase
    .from('tasks')
    .update({
      current_scheduled_date: targetDateStr,
      updated_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not update scheduled date.');

  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'schedule', taskId });
}

export async function carryForwardTask(
  userId: string,
  taskId: string,
  fromDate: string,
  toDate: string
): Promise<void> {
  const { error } = await supabase.rpc('carry_forward_task_atomic', {
    p_task_id: taskId,
    p_from_date: fromDate,
    p_to_date: toDate,
  });
  if (error) throw new Error(error.message || 'Could not carry task forward.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'carry', taskId, fromDate, toDate });
}

export async function undoCarryForwardTask(
  userId: string,
  taskId: string,
  targetDate: string
): Promise<void> {
  const { error } = await supabase.rpc('undo_carry_forward_task_atomic', {
    p_task_id: taskId,
    p_target_date: targetDate,
  });
  if (error) throw new Error(error.message || 'Could not undo carry-forward.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'undo_carry', taskId, targetDate });
}

export async function dropTask(
  userId: string,
  taskId: string,
  occurrenceDate?: string | null
): Promise<void> {
  const nowIso = new Date().toISOString();
  if (occurrenceDate) {
    await supabase
      .from('task_day_occurrences')
      .update({ day_status: 'dropped', acted_at: nowIso })
      .eq('user_id', userId)
      .eq('task_id', taskId)
      .eq('scheduled_date', occurrenceDate);
  }

  const { error } = await supabase
    .from('tasks')
    .update({ status: 'dropped', updated_at: nowIso })
    .eq('id', taskId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not drop task.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'drop', taskId });
}

export async function unscheduleTaskToDeadlineOnly(
  userId: string,
  taskId: string,
  occurrenceDate: string
): Promise<void> {
  await supabase
    .from('task_day_occurrences')
    .delete()
    .eq('user_id', userId)
    .eq('task_id', taskId)
    .eq('scheduled_date', occurrenceDate)
    .eq('day_status', 'pending');

  const { error } = await supabase
    .from('tasks')
    .update({ current_scheduled_date: null, updated_at: new Date().toISOString() })
    .eq('id', taskId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not unschedule task.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'unschedule', taskId });
}

export async function deleteTaskPermanently(userId: string, taskId: string): Promise<void> {
  const { error } = await supabase
    .from('tasks')
    .delete()
    .eq('id', taskId)
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'Could not delete task.');
  dispatchSyncEvent(REALTIME_EVENTS.TASKS_UPDATED, { userId, action: 'delete', taskId });
}

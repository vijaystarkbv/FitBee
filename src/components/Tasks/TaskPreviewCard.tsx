import React from 'react';
import { CheckSquareIcon } from '../Habits/icons/HabitsIcons';
import './tasks.css';

interface TaskPreviewCardProps {
  completedToday: number;
  totalScheduledToday: number;
  overdueCount: number;
  pendingDeadlineCount: number;
  unfinishedPastCount: number;
  onOpen: () => void;
}

export const TaskPreviewCard: React.FC<TaskPreviewCardProps> = ({
  completedToday,
  totalScheduledToday,
  overdueCount,
  pendingDeadlineCount,
  unfinishedPastCount,
  onOpen,
}) => {
  const pct =
    totalScheduledToday > 0 ? Math.round((completedToday / totalScheduledToday) * 100) : null;

  return (
    <button
      id="daily-tasks-entry-card"
      type="button"
      className="hd-card"
      onClick={onOpen}
      style={{
        width: '100%',
        textAlign: 'left',
        padding: 18,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        fontFamily: 'inherit',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              backgroundColor: 'var(--fb-accent-soft)',
              border: '1px solid var(--fb-accent-soft-border)',
              color: 'var(--fb-accent-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <CheckSquareIcon size={18} />
          </div>
          <div>
            <h3 className="hd-card-title" style={{ margin: 0, fontSize: 15.5 }}>
              Daily Tasks
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--fb-text-secondary)' }}>
              {totalScheduledToday === 0
                ? 'One-time tasks, deadlines & carry-forward'
                : `${completedToday} of ${totalScheduledToday} done today${pct !== null ? ` (${pct}%)` : ''}`}
            </p>
          </div>
        </div>

        <span
          style={{
            padding: '4px 10px',
            borderRadius: 999,
            fontSize: 11.5,
            fontWeight: 750,
            background: overdueCount > 0 ? 'var(--fb-danger-soft)' : 'var(--fb-accent-soft)',
            border: `1px solid ${overdueCount > 0 ? 'var(--fb-danger-border)' : 'var(--fb-accent-soft-border)'}`,
            color: overdueCount > 0 ? 'var(--fb-danger-text)' : 'var(--fb-accent-text)',
            whiteSpace: 'nowrap',
          }}
        >
          {overdueCount > 0
            ? `${overdueCount} Overdue`
            : totalScheduledToday === 0
            ? '+ Add'
            : pct !== null
            ? `${pct}%`
            : 'Open'}
        </span>
      </div>

      {(pendingDeadlineCount > 0 || unfinishedPastCount > 0) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 11.5 }}>
          {unfinishedPastCount > 0 && (
            <span className="fb-task-badge is-carried">
              {unfinishedPastCount} unfinished from past days
            </span>
          )}
          {pendingDeadlineCount > 0 && (
            <span className="fb-task-badge is-due">
              {pendingDeadlineCount} open {pendingDeadlineCount === 1 ? 'deadline' : 'deadlines'}
            </span>
          )}
        </div>
      )}
    </button>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import { Habit } from '../../types/database.types';
import {
  ArchivedHabitSummaryStats,
  fetchArchivedHabitStats,
  fetchArchivedHabits,
  fetchHabitCascadeCounts,
  formatDuration,
  permanentlyDeleteHabit,
  restoreHabit,
} from '../../services/habitService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { PortalModal } from '../common/PortalModal';
import { CheckSquareIcon, StopwatchIcon, TrashIcon } from './icons/HabitsIcons';

interface ArchivedHabitsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
  onRestored?: (habit: Habit) => void;
  onPermanentlyDeleted?: (habitId: string) => void;
}

function fmtShortDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  const raw = isoOrDate.includes('T') ? isoOrDate : `${isoOrDate}T00:00:00`;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return isoOrDate;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const ArchivedHabitsModal: React.FC<ArchivedHabitsModalProps> = ({
  isOpen,
  onClose,
  userId,
  onRestored,
  onPermanentlyDeleted,
}) => {
  const [archived, setArchived] = useState<Habit[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedHabit, setSelectedHabit] = useState<Habit | null>(null);
  const [stats, setStats] = useState<ArchivedHabitSummaryStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Permanent delete typed confirmation
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null);
  const [cascadeCounts, setCascadeCounts] = useState<{ logsCount: number; sessionsCount: number } | null>(null);
  const [confirmText, setConfirmText] = useState('');

  const loadList = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const rows = await fetchArchivedHabits(userId);
      setArchived(rows);
      setSelectedHabit((curr) =>
        curr && rows.some((r) => r.id === curr.id) ? curr : rows[0] || null
      );
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setDeleteTarget(null);
    setConfirmText('');
    void loadList();
  }, [isOpen, loadList]);

  useEffect(() => {
    if (!isOpen) return;
    const sync = () => void loadList();
    window.addEventListener(REALTIME_EVENTS.HABITS_UPDATED, sync);
    return () => window.removeEventListener(REALTIME_EVENTS.HABITS_UPDATED, sync);
  }, [isOpen, loadList]);

  useEffect(() => {
    if (!selectedHabit) {
      setStats(null);
      return;
    }
    let cancelled = false;
    setLoadingStats(true);
    fetchArchivedHabitStats(userId, selectedHabit.id)
      .then((res) => {
        if (!cancelled) setStats(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingStats(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, selectedHabit]);

  const handleRestore = async (habit: Habit) => {
    setBusyId(habit.id);
    setErrorMsg(null);
    try {
      const restored = await restoreHabit(userId, habit.id);
      if (restored) {
        onRestored?.(restored);
      }
      await loadList();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not restore habit.');
    } finally {
      setBusyId(null);
    }
  };

  const openPermanentDelete = async (habit: Habit) => {
    setDeleteTarget(habit);
    setConfirmText('');
    setCascadeCounts(null);
    const counts = await fetchHabitCascadeCounts(userId, habit.id);
    setCascadeCounts(counts);
  };

  const handleConfirmPermanentDelete = async () => {
    if (!deleteTarget) return;
    if (confirmText.trim().toLowerCase() !== deleteTarget.name.trim().toLowerCase()) return;
    setBusyId(deleteTarget.id);
    setErrorMsg(null);
    try {
      await permanentlyDeleteHabit(userId, deleteTarget.id);
      const removedId = deleteTarget.id;
      setDeleteTarget(null);
      setConfirmText('');
      onPermanentlyDeleted?.(removedId);
      await loadList();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not permanently delete habit.');
    } finally {
      setBusyId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <PortalModal isOpen={isOpen} onClose={onClose} ariaLabel="Archived Habits" zIndex={1280} align="center">
      <div
        style={{
          background: 'var(--fb-surface)',
          border: '1px solid var(--fb-border)',
          borderRadius: 22,
          padding: '20px 22px',
          width: '100%',
          maxWidth: 720,
          maxHeight: '88vh',
          overflowY: 'auto',
          boxShadow: 'var(--fb-shadow-lg)',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
              Habits Tracker Archive
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: 20, fontWeight: 800, color: 'var(--fb-text)' }}>
              Archived Habits
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--fb-text-secondary)' }}>
              Archived habits keep all historical logs, periods, and Daily Timeline blocks intact. Restart anytime using the same habit history.
            </p>
          </div>
          <button
            type="button"
            className="fb-sheet-close-btn"
            aria-label="Close archived habits"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {errorMsg && (
          <div style={{ padding: '9px 12px', borderRadius: 10, background: 'var(--fb-danger-soft)', border: '1px solid var(--fb-danger-border)', color: 'var(--fb-danger-text)', fontSize: 12.5, fontWeight: 600 }}>
            {errorMsg}
          </div>
        )}

        {loading && archived.length === 0 ? (
          <div style={{ padding: '28px 0', textAlign: 'center', fontSize: 13, color: 'var(--fb-text-muted)' }}>
            Loading archived habits…
          </div>
        ) : archived.length === 0 ? (
          <div style={{ padding: '32px 18px', textAlign: 'center', borderRadius: 14, border: '1px dashed var(--fb-border-strong)', background: 'var(--fb-surface-2)', fontSize: 13, color: 'var(--fb-text-muted)' }}>
            No archived habits yet. Archiving a habit removes it from your active tracker while preserving all history.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
            {/* List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {archived.map((h) => {
                const isSel = selectedHabit?.id === h.id;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setSelectedHabit(h);
                      setDeleteTarget(null);
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '12px 13px',
                      borderRadius: 13,
                      border: isSel ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                      background: isSel ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 14, fontWeight: 750, color: 'var(--fb-text)' }}>
                      {h.type === 'DURATION' ? <StopwatchIcon size={14} /> : <CheckSquareIcon size={14} />}
                      <span>{h.name}</span>
                    </div>
                    <span style={{ fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
                      Archived {fmtShortDate(h.archived_at || h.updated_at)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* History Detail */}
            {selectedHabit && (
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 14, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                    {selectedHabit.name}
                  </h3>
                  <div style={{ fontSize: 11.5, color: 'var(--fb-text-muted)', marginTop: 2 }}>
                    Created {fmtShortDate(selectedHabit.created_at)} · Archived {fmtShortDate(selectedHabit.archived_at || selectedHabit.updated_at)}
                  </div>
                </div>

                {loadingStats || !stats ? (
                  <div style={{ fontSize: 12.5, color: 'var(--fb-text-muted)' }}>Loading historical stats…</div>
                ) : (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                      <div style={{ background: 'var(--fb-surface)', border: '1px solid var(--fb-border)', borderRadius: 10, padding: '8px 10px' }}>
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--fb-text-muted)', textTransform: 'uppercase' }}>Tracked Days</div>
                        <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>{stats.trackedDays}</div>
                      </div>
                      <div style={{ background: 'var(--fb-surface)', border: '1px solid var(--fb-border)', borderRadius: 10, padding: '8px 10px' }}>
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--fb-text-muted)', textTransform: 'uppercase' }}>
                          {selectedHabit.type === 'DURATION' ? 'Time Invested' : 'Completions'}
                        </div>
                        <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
                          {selectedHabit.type === 'DURATION' ? formatDuration(stats.totalSeconds) : stats.completedDays}
                        </div>
                      </div>
                    </div>

                    {stats.periods.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 11, fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--fb-text-muted)' }}>
                          Tracking Periods ({stats.periods.length})
                        </span>
                        {stats.periods.map((p, idx) => (
                          <div key={p.id} style={{ fontSize: 12, color: 'var(--fb-text-secondary)', background: 'var(--fb-surface)', border: '1px solid var(--fb-border)', borderRadius: 8, padding: '6px 9px' }}>
                            Period {idx + 1}: {fmtShortDate(p.started_date)} – {p.ended_date ? fmtShortDate(p.ended_date) : 'Present'}
                          </div>
                        ))}
                      </div>
                    )}

                    {stats.logs.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 11, fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--fb-text-muted)' }}>
                          Recent Activity ({stats.logs.length} logs · {stats.sessionsCount} sessions)
                        </span>
                        <div style={{ maxHeight: 130, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {stats.logs.slice(0, 12).map((l) => (
                            <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--fb-text-secondary)', padding: '4px 8px', borderRadius: 7, background: 'var(--fb-surface)' }}>
                              <span>{fmtShortDate(l.date)}</span>
                              <span style={{ fontWeight: 700, color: l.is_completed ? 'var(--fb-success-text)' : 'var(--fb-text)' }}>
                                {selectedHabit.type === 'DURATION'
                                  ? formatDuration(l.actual_duration_seconds || 0)
                                  : l.is_completed ? 'Completed' : 'Logged'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    disabled={busyId === selectedHabit.id}
                    onClick={() => handleRestore(selectedHabit)}
                    style={{
                      flex: 1,
                      padding: '9px 12px',
                      borderRadius: 10,
                      border: 'none',
                      background: 'var(--fb-accent)',
                      color: 'var(--fb-accent-on)',
                      fontSize: 12.5,
                      fontWeight: 750,
                      cursor: 'pointer',
                    }}
                  >
                    {busyId === selectedHabit.id ? 'Restoring…' : 'Restore Habit'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openPermanentDelete(selectedHabit)}
                    style={{
                      padding: '9px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--fb-danger-border)',
                      background: 'var(--fb-danger-soft)',
                      color: 'var(--fb-danger-text)',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <TrashIcon size={13} />
                    Delete Permanently
                  </button>
                </div>

                {/* Typed Confirmation for Permanent Delete */}
                {deleteTarget?.id === selectedHabit.id && (
                  <div style={{ background: 'var(--fb-danger-soft)', border: '1px solid var(--fb-danger-border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-danger-text)', lineHeight: 1.4 }}>
                      Permanent delete cannot be undone.
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fb-text)', lineHeight: 1.45 }}>
                      This will erase <strong>{cascadeCounts ? cascadeCounts.logsCount : '…'} daily logs</strong> and{' '}
                      <strong>{cascadeCounts ? cascadeCounts.sessionsCount : '…'} focus sessions</strong> (including their historical blocks on your <strong>Daily Timeline</strong>).
                    </div>
                    <input
                      type="text"
                      value={confirmText}
                      placeholder={`Type "${selectedHabit.name}" to confirm`}
                      onChange={(e) => setConfirmText(e.target.value)}
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '8px 10px',
                        borderRadius: 9,
                        border: '1px solid var(--fb-danger-border)',
                        background: 'var(--fb-input-bg)',
                        color: 'var(--fb-text)',
                        fontSize: 12.5,
                      }}
                    />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(null)}
                        style={{ flex: 1, padding: '7px', borderRadius: 8, border: '1px solid var(--fb-border-strong)', background: 'var(--fb-surface)', color: 'var(--fb-text-secondary)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={
                          busyId === selectedHabit.id ||
                          confirmText.trim().toLowerCase() !== selectedHabit.name.trim().toLowerCase()
                        }
                        onClick={handleConfirmPermanentDelete}
                        style={{
                          flex: 1.4,
                          padding: '7px',
                          borderRadius: 8,
                          border: 'none',
                          background: 'var(--fb-danger)',
                          color: '#fff',
                          fontSize: 12,
                          fontWeight: 750,
                          cursor: 'pointer',
                          opacity: confirmText.trim().toLowerCase() !== selectedHabit.name.trim().toLowerCase() ? 0.45 : 1,
                        }}
                      >
                        Delete Everything
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </PortalModal>
  );
};

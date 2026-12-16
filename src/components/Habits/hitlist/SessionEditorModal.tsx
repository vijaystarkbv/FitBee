import React, { useEffect, useState } from 'react';
import { Habit, HabitSession } from '../../../types/database.types';
import { createManualHabitSession, updateHabitSession } from '../../../services/habitService';
import { formatDateKey } from '../../../services/streakService';
import { PortalModal } from '../../common/PortalModal';

interface SessionEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
  habit: Habit;
  dateStr: string;
  editingSession?: HabitSession | null;
  onSaved: (affectedDateStr: string) => void;
}

function toHHMM(isoString: string): string {
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '12:00';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const SessionEditorModal: React.FC<SessionEditorModalProps> = ({
  isOpen,
  onClose,
  userId,
  habit,
  dateStr,
  editingSession = null,
  onSaved,
}) => {
  const isEditing = Boolean(editingSession);
  const [entryMode, setEntryMode] = useState<'duration' | 'range'>(
    editingSession ? 'range' : 'duration'
  );
  const [hours, setHours] = useState<number>(0);
  const [minutes, setMinutes] = useState<number>(30);
  const [startTime, setStartTime] = useState<string>('18:00');
  const [endTime, setEndTime] = useState<string>('18:45');
  const [note, setNote] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    if (editingSession) {
      const totalMins = Math.max(1, Math.round(editingSession.duration_seconds / 60));
      setHours(Math.floor(totalMins / 60));
      setMinutes(totalMins % 60);
      setStartTime(toHHMM(editingSession.started_at));
      setEndTime(toHHMM(editingSession.ended_at));
      setNote(editingSession.note || '');
      setEntryMode('range');
    } else {
      setHours(0);
      setMinutes(45);
      setStartTime('18:00');
      setEndTime('18:45');
      setNote('');
      setEntryMode('duration');
    }
  }, [isOpen, editingSession]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    let computedStart: Date;
    let computedEnd: Date;
    let durationSec = 0;

    if (entryMode === 'duration') {
      const totalMins = Math.max(0, Number(hours) * 60 + Number(minutes));
      if (totalMins <= 0) {
        setErrorMsg('Please enter a duration greater than 0 minutes.');
        return;
      }
      durationSec = Math.round(totalMins * 60);
      const anchor = new Date(`${dateStr}T12:00:00`);
      computedStart = anchor;
      computedEnd = new Date(anchor.getTime() + durationSec * 1000);
    } else {
      computedStart = new Date(`${dateStr}T${startTime}:00`);
      computedEnd = new Date(`${dateStr}T${endTime}:00`);
      if (isNaN(computedStart.getTime()) || isNaN(computedEnd.getTime())) {
        setErrorMsg('Invalid start or end time.');
        return;
      }
      // Handle cross-midnight range cleanly by advancing end date +1 day and splitting if needed
      if (computedEnd.getTime() <= computedStart.getTime()) {
        computedEnd.setDate(computedEnd.getDate() + 1);
      }
      durationSec = Math.round((computedEnd.getTime() - computedStart.getTime()) / 1000);
      if (durationSec <= 0 || durationSec > 24 * 3600) {
        setErrorMsg('Session length must be between 1 minute and 24 hours.');
        return;
      }
    }

    setSaving(true);
    try {
      const midnightNext = new Date(`${dateStr}T00:00:00`);
      midnightNext.setDate(midnightNext.getDate() + 1);

      if (isEditing && editingSession) {
        // Check if edited range stayed on same calendar day or crossed midnight
        const cappedEnd =
          computedEnd.getTime() > midnightNext.getTime() ? midnightNext : computedEnd;
        const mainDur = Math.max(
          1,
          Math.round((cappedEnd.getTime() - computedStart.getTime()) / 1000)
        );

        await updateHabitSession({
          userId,
          habit,
          sessionId: editingSession.id,
          originalDateStr: editingSession.date,
          newDateStr: dateStr,
          startedAtIso: computedStart.toISOString(),
          endedAtIso: cappedEnd.toISOString(),
          durationSeconds: mainDur,
          note: note.trim() || null,
        });

        if (computedEnd.getTime() > midnightNext.getTime()) {
          const nextDayStr = formatDateKey(midnightNext);
          const nextDur = Math.round((computedEnd.getTime() - midnightNext.getTime()) / 1000);
          if (nextDur > 0) {
            await createManualHabitSession({
              userId,
              habit,
              dateStr: nextDayStr,
              startedAtIso: midnightNext.toISOString(),
              endedAtIso: computedEnd.toISOString(),
              durationSeconds: nextDur,
              note: note.trim() || null,
            });
          }
        }
      } else if (computedEnd.getTime() > midnightNext.getTime()) {
        const day1Dur = Math.max(
          1,
          Math.round((midnightNext.getTime() - computedStart.getTime()) / 1000)
        );
        const day2Dur = Math.round((computedEnd.getTime() - midnightNext.getTime()) / 1000);
        await createManualHabitSession({
          userId,
          habit,
          dateStr,
          startedAtIso: computedStart.toISOString(),
          endedAtIso: midnightNext.toISOString(),
          durationSeconds: day1Dur,
          note: note.trim() || null,
        });
        if (day2Dur > 0) {
          await createManualHabitSession({
            userId,
            habit,
            dateStr: formatDateKey(midnightNext),
            startedAtIso: midnightNext.toISOString(),
            endedAtIso: computedEnd.toISOString(),
            durationSeconds: day2Dur,
            note: note.trim() || null,
          });
        }
      } else {
        await createManualHabitSession({
          userId,
          habit,
          dateStr,
          startedAtIso: computedStart.toISOString(),
          endedAtIso: computedEnd.toISOString(),
          durationSeconds: durationSec,
          note: note.trim() || null,
        });
      }

      onSaved(dateStr);
      onClose();
    } catch (err) {
      console.error('Failed to save session:', err);
      setErrorMsg('Could not save session. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PortalModal isOpen={isOpen} onClose={onClose} ariaLabel={isEditing ? 'Edit Session' : 'Log Session Time'} zIndex={1280} align="center">
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 20,
          padding: '22px 20px',
          maxWidth: 420,
          width: '100%',
          border: '1px solid var(--fb-border)',
          boxShadow: 'var(--fb-shadow-card)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 750, color: 'var(--fb-text)' }}>
              {isEditing ? 'Edit Session' : 'Log Manual Session'}
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--fb-text-secondary)' }}>
              {habit.name} · {dateStr}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', fontSize: 22, color: 'var(--fb-text-muted)', cursor: 'pointer' }}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Mode Toggle */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 6,
            padding: 4,
            borderRadius: 12,
            background: 'var(--fb-surface-subtle)',
            border: '1px solid var(--fb-border)',
            marginBottom: 14,
          }}
        >
          <button
            type="button"
            onClick={() => setEntryMode('duration')}
            style={{
              padding: '7px 10px',
              borderRadius: 9,
              border: 'none',
              background: entryMode === 'duration' ? 'var(--fb-surface)' : 'transparent',
              color: entryMode === 'duration' ? 'var(--fb-text)' : 'var(--fb-text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Duration (Hrs / Min)
          </button>
          <button
            type="button"
            onClick={() => setEntryMode('range')}
            style={{
              padding: '7px 10px',
              borderRadius: 9,
              border: 'none',
              background: entryMode === 'range' ? 'var(--fb-surface)' : 'transparent',
              color: entryMode === 'range' ? 'var(--fb-text)' : 'var(--fb-text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Start – End Time
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {entryMode === 'duration' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 650, color: 'var(--fb-text-secondary)' }}>
                Hours
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={hours}
                  onChange={(e) => setHours(Math.max(0, Number(e.target.value) || 0))}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    border: '1px solid var(--fb-border)',
                    background: 'var(--fb-input-bg)',
                    color: 'var(--fb-text)',
                    fontSize: 15,
                    fontWeight: 700,
                  }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 650, color: 'var(--fb-text-secondary)' }}>
                Minutes
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={minutes}
                  onChange={(e) => setMinutes(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    border: '1px solid var(--fb-border)',
                    background: 'var(--fb-input-bg)',
                    color: 'var(--fb-text)',
                    fontSize: 15,
                    fontWeight: 700,
                  }}
                />
              </label>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 650, color: 'var(--fb-text-secondary)' }}>
                Start Time
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    border: '1px solid var(--fb-border)',
                    background: 'var(--fb-input-bg)',
                    color: 'var(--fb-text)',
                    fontSize: 14,
                    fontWeight: 650,
                  }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 650, color: 'var(--fb-text-secondary)' }}>
                End Time
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    border: '1px solid var(--fb-border)',
                    background: 'var(--fb-input-bg)',
                    color: 'var(--fb-text)',
                    fontSize: 14,
                    fontWeight: 650,
                  }}
                />
              </label>
            </div>
          )}

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 650, color: 'var(--fb-text-secondary)' }}>
            Session Tag / Note (optional)
            <input
              type="text"
              maxLength={80}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., DSA practice, System Design, Deep reading..."
              style={{
                padding: '9px 12px',
                borderRadius: 10,
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-input-bg)',
                color: 'var(--fb-text)',
                fontSize: 13.5,
              }}
            />
          </label>

          {errorMsg && (
            <div style={{ fontSize: 12.5, color: 'var(--fb-danger-text)', background: 'var(--fb-danger-bg)', padding: '7px 10px', borderRadius: 8 }}>
              {errorMsg}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '9px 14px',
                borderRadius: 10,
                border: '1px solid var(--fb-border)',
                background: 'var(--fb-surface-2)',
                color: 'var(--fb-text-secondary)',
                fontSize: 13,
                fontWeight: 650,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: '9px 18px',
                borderRadius: 10,
                border: 'none',
                background: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                fontSize: 13,
                fontWeight: 700,
                cursor: saving ? 'not-allowed' : 'pointer',
              }}
            >
              {saving ? 'Saving...' : isEditing ? 'Update Session' : 'Add Time'}
            </button>
          </div>
        </form>
      </div>
    </PortalModal>
  );
};

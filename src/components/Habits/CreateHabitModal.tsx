import React, { useEffect, useMemo, useState } from 'react';
import { Habit, HabitType } from '../../types/database.types';
import {
  createHabit,
  fetchArchivedHabits,
  formatHourLabel,
  restoreHabit,
} from '../../services/habitService';
import { PortalModal } from '../common/PortalModal';

interface CreateHabitModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
  onHabitCreated: (habit: Habit) => void;
}

export const CreateHabitModal: React.FC<CreateHabitModalProps> = ({
  isOpen,
  onClose,
  userId,
  onHabitCreated,
}) => {
  const [name, setName] = useState('');
  const [type, setType] = useState<HabitType>('DURATION');
  const [hours, setHours] = useState<number>(3);
  const [minutes, setMinutes] = useState<number>(0);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(false);
  const [reminderHour, setReminderHour] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [archivedHabits, setArchivedHabits] = useState<Habit[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !userId) return;
    fetchArchivedHabits(userId).then(setArchivedHabits).catch(() => {});
  }, [isOpen, userId]);

  const matchingArchived = useMemo(() => {
    const q = name.trim().toLowerCase();
    if (!q) return null;
    return archivedHabits.find((h) => h.name.trim().toLowerCase() === q) || null;
  }, [name, archivedHabits]);

  const handleRestoreArchived = async (habit: Habit) => {
    setRestoringId(habit.id);
    setErrorMsg('');
    try {
      const restored = await restoreHabit(userId, habit.id);
      if (restored) {
        onHabitCreated(restored);
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not restore archived habit.');
    } finally {
      setRestoringId(null);
    }
  };

  if (!isOpen) return null;

  const handleSelectSuggestion = (suggestedName: string, suggestedType: HabitType) => {
    setName(suggestedName);
    setType(suggestedType);
    if (suggestedName === 'Study') {
      setHours(3);
      setMinutes(0);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Please enter a habit name');
      return;
    }

    if (type === 'DURATION' && hours === 0 && minutes === 0) {
      setErrorMsg('Please set a daily target duration greater than 0');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const habit = await createHabit(userId, {
        name: name.trim(),
        type,
        targetHours: type === 'DURATION' ? hours : undefined,
        targetMinutes: type === 'DURATION' ? minutes : undefined,
        notifications_enabled: notificationsEnabled,
        reminder_hour: notificationsEnabled && reminderHour !== '' ? Number(reminderHour) : null,
      });

      onHabitCreated(habit);
      onClose();
    } catch (err) {
      console.error('Failed to create habit:', err);
      setErrorMsg('Failed to create habit. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PortalModal isOpen={isOpen} onClose={onClose} ariaLabel="Create Daily Habit" zIndex={1250} align="center">
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 20,
          padding: '24px 22px',
          maxWidth: 440,
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          boxShadow: 'var(--fb-shadow-lg)',
          border: '1px solid var(--fb-border)',
          position: 'relative',
          fontFamily: "'Inter', sans-serif",
          boxSizing: 'border-box',
          animation: 'scaleIn 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
            Create Daily Habit
          </h2>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              fontSize: 24,
              color: 'var(--fb-text-muted)',
              cursor: 'pointer',
              padding: 4,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>

        {errorMsg && (
          <div
            style={{
              backgroundColor: 'var(--fb-danger-soft)',
              border: '1px solid var(--fb-danger-border)',
              color: 'var(--fb-danger-text)',
              padding: '8px 12px',
              borderRadius: 12,
              fontSize: 13,
              marginBottom: 14,
            }}
          >
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Previously Tracked (Archived) Habits — Reactivate same ID & history */}
          {archivedHabits.length > 0 && (
            <div style={{ backgroundColor: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '10px 12px' }}>
              <div style={{ fontSize: 11.5, fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--fb-text-muted)', marginBottom: 8 }}>
                Previously Tracked Habits (Restart with history)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {archivedHabits.map((ah) => (
                  <button
                    key={ah.id}
                    type="button"
                    disabled={restoringId === ah.id}
                    onClick={() => handleRestoreArchived(ah)}
                    style={{
                      background: 'var(--fb-accent-soft)',
                      color: 'var(--fb-accent-text)',
                      border: '1px solid var(--fb-accent-soft-border)',
                      borderRadius: 999,
                      padding: '5px 11px',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {restoringId === ah.id ? 'Restoring…' : `↺ Restart ${ah.name}`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Habit Name */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
              Habit name
            </label>
            <input
              id="habit-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Study, Meditation, Reading..."
              autoFocus
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '10px 14px',
                borderRadius: 12,
                backgroundColor: 'var(--fb-input-bg)',
                border: '1.5px solid var(--fb-border-strong)',
                fontSize: 15,
                color: 'var(--fb-text)',
                outline: 'none',
                fontFamily: 'inherit',
                transition: 'border-color 150ms ease',
              }}
            />

            {/* Duplicate guard matching archived habit */}
            {matchingArchived && (
              <div style={{ marginTop: 8, padding: '8px 11px', borderRadius: 10, background: 'var(--fb-warning-bg)', border: '1px solid var(--fb-warning-border)', color: 'var(--fb-warning-text)', fontSize: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>You previously tracked <strong>{matchingArchived.name}</strong>. Restart it to keep all prior history?</span>
                <button
                  type="button"
                  onClick={() => handleRestoreArchived(matchingArchived)}
                  style={{ border: '1px solid var(--fb-warning-border)', background: 'var(--fb-surface)', color: 'var(--fb-text)', borderRadius: 999, padding: '4px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                >
                  Restart Existing
                </button>
              </div>
            )}

            {/* Suggestion Chips */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              <button
                id="suggestion-study-btn"
                type="button"
                onClick={() => handleSelectSuggestion('Study', 'DURATION')}
                style={{
                  background: name === 'Study' ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: name === 'Study' ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  border: name === 'Study' ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  borderRadius: 999,
                  padding: '5px 12px',
                  fontSize: 12,
                  fontWeight: 650,
                  cursor: 'pointer',
                  transition: 'all 150ms ease',
                }}
              >
                ⏱️ Study (Suggested)
              </button>
              <button
                type="button"
                onClick={() => handleSelectSuggestion('Meditation', 'DURATION')}
                style={{
                  background: name === 'Meditation' ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: name === 'Meditation' ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  border: name === 'Meditation' ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  borderRadius: 999,
                  padding: '5px 12px',
                  fontSize: 12,
                  fontWeight: 650,
                  cursor: 'pointer',
                  transition: 'all 150ms ease',
                }}
              >
                Meditation
              </button>
              <button
                type="button"
                onClick={() => handleSelectSuggestion('Read', 'CHECKLIST')}
                style={{
                  background: name === 'Read' ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: name === 'Read' ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  border: name === 'Read' ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  borderRadius: 999,
                  padding: '5px 12px',
                  fontSize: 12,
                  fontWeight: 650,
                  cursor: 'pointer',
                  transition: 'all 150ms ease',
                }}
              >
                📖 Read
              </button>
            </div>
          </div>

          {/* Tracking Mode */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
              How do you want to track this?
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                id="habit-type-duration-btn"
                type="button"
                onClick={() => setType('DURATION')}
                style={{
                  flex: 1,
                  padding: '12px 10px',
                  borderRadius: 12,
                  border: type === 'DURATION' ? '2px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  backgroundColor: type === 'DURATION' ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: type === 'DURATION' ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  transition: 'all 150ms ease',
                }}
              >
                <span>⏱️ Keep timer</span>
                <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--fb-text-muted)' }}>Timed duration goal</span>
              </button>

              <button
                id="habit-type-checklist-btn"
                type="button"
                onClick={() => setType('CHECKLIST')}
                style={{
                  flex: 1,
                  padding: '12px 10px',
                  borderRadius: 12,
                  border: type === 'CHECKLIST' ? '2px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  backgroundColor: type === 'CHECKLIST' ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: type === 'CHECKLIST' ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  transition: 'all 150ms ease',
                }}
              >
                <span>✓ Checklist task</span>
                <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--fb-text-muted)' }}>Simple binary check</span>
              </button>
            </div>
          </div>

          {/* Daily Duration Target (if Timed) */}
          {type === 'DURATION' && (
            <div style={{ backgroundColor: 'var(--fb-surface-2)', padding: '12px 14px', borderRadius: 12, border: '1px solid var(--fb-border)' }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
                How long do you want to do this each day?
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="number"
                    min="0"
                    max="23"
                    value={hours}
                    onChange={(e) => setHours(Math.max(0, parseInt(e.target.value) || 0))}
                    style={{
                      width: 54,
                      padding: '8px 8px',
                      borderRadius: 10,
                      backgroundColor: 'var(--fb-input-bg)',
                      border: '1.5px solid var(--fb-border-strong)',
                      color: 'var(--fb-text)',
                      fontSize: 15,
                      fontWeight: 650,
                      textAlign: 'center',
                    }}
                  />
                  <span style={{ fontSize: 13, color: 'var(--fb-text-secondary)' }}>hours</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    step="5"
                    value={minutes}
                    onChange={(e) => setMinutes(Math.max(0, Math.min(59, parseInt(e.target.value) || 0)))}
                    style={{
                      width: 54,
                      padding: '8px 8px',
                      borderRadius: 10,
                      backgroundColor: 'var(--fb-input-bg)',
                      border: '1.5px solid var(--fb-border-strong)',
                      color: 'var(--fb-text)',
                      fontSize: 15,
                      fontWeight: 650,
                      textAlign: 'center',
                    }}
                  />
                  <span style={{ fontSize: 13, color: 'var(--fb-text-secondary)' }}>mins</span>
                </div>
              </div>
              <p style={{ fontSize: 11, color: 'var(--fb-text-muted)', margin: '8px 0 0' }}>
                Accumulate your target through unlimited sessions each day.
              </p>
            </div>
          )}

          {/* Notification Preference */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
              Do you want notifications for this habit?
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={() => setNotificationsEnabled(true)}
                style={{
                  flex: 1,
                  padding: '9px',
                  borderRadius: 10,
                  border: notificationsEnabled ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  backgroundColor: notificationsEnabled ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: notificationsEnabled ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: 'pointer',
                  transition: 'all 150ms ease',
                }}
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => setNotificationsEnabled(false)}
                style={{
                  flex: 1,
                  padding: '9px',
                  borderRadius: 10,
                  border: !notificationsEnabled ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  backgroundColor: !notificationsEnabled ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: !notificationsEnabled ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: 'pointer',
                  transition: 'all 150ms ease',
                }}
              >
                No
              </button>
            </div>

            {notificationsEnabled && (
              <div style={{ marginTop: 10 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 4 }}>
                  Preferred reminder hour (optional)
                </label>
                <select
                  value={reminderHour}
                  onChange={(e) => setReminderHour(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--fb-border-strong)',
                    backgroundColor: 'var(--fb-input-bg)',
                    color: 'var(--fb-text)',
                    fontSize: 13,
                    fontWeight: 500,
                  }}
                >
                  <option value="">Use default habit schedule</option>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={String(h)}>
                      {formatHourLabel(h)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                flex: 1,
                padding: '12px',
                borderRadius: 12,
                border: '1px solid var(--fb-border-strong)',
                backgroundColor: 'var(--fb-surface-2)',
                color: 'var(--fb-text-secondary)',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              id="habit-submit-btn"
              type="submit"
              disabled={isSubmitting}
              style={{
                flex: 1.5,
                padding: '12px',
                borderRadius: 12,
                border: 'none',
                backgroundColor: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                fontSize: 14,
                fontWeight: 700,
                cursor: isSubmitting ? 'not-allowed' : 'pointer',
                boxShadow: 'var(--fb-shadow-sm)',
                transition: 'all 150ms ease',
              }}
            >
              {isSubmitting ? 'Saving...' : 'Create Habit'}
            </button>
          </div>
        </form>
      </div>
    </PortalModal>
  );
};

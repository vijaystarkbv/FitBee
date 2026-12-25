import React, { useState } from 'react';
import { Habit } from '../../types/database.types';
import { updateHabit, deleteHabit, formatHourLabel } from '../../services/habitService';
import { PortalModal } from '../common/PortalModal';

interface EditHabitModalProps {
  isOpen: boolean;
  onClose: () => void;
  habit: Habit;
  userId: string;
  onHabitUpdated: (updated: Habit) => void;
  onHabitDeleted: (habitId: string) => void;
}

export const EditHabitModal: React.FC<EditHabitModalProps> = ({
  isOpen,
  onClose,
  habit,
  userId,
  onHabitUpdated,
  onHabitDeleted,
}) => {
  const [name, setName] = useState(habit.name);
  const initialHours =
    habit.target_duration_seconds !== null && habit.target_duration_seconds !== undefined
      ? Math.floor(habit.target_duration_seconds / 3600)
      : 1;
  const initialMinutes =
    habit.target_duration_seconds !== null && habit.target_duration_seconds !== undefined
      ? Math.floor((habit.target_duration_seconds % 3600) / 60)
      : 0;
  const [hours, setHours] = useState<number>(initialHours);
  const [minutes, setMinutes] = useState<number>(initialMinutes);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(habit.notifications_enabled);
  const [reminderHour, setReminderHour] = useState<string>(
    habit.reminder_hour !== null && habit.reminder_hour !== undefined ? String(habit.reminder_hour) : ''
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Please enter a habit name');
      return;
    }

    if (habit.type === 'DURATION' && hours === 0 && minutes === 0) {
      setErrorMsg('Please set a daily target duration greater than 0');
      return;
    }

    setErrorMsg('');
    setIsSubmitting(true);
    try {
      const updated = await updateHabit(userId, habit.id, {
        name: name.trim(),
        targetHours: habit.type === 'DURATION' ? hours : undefined,
        targetMinutes: habit.type === 'DURATION' ? minutes : undefined,
        notifications_enabled: notificationsEnabled,
        reminder_hour: notificationsEnabled && reminderHour !== '' ? Number(reminderHour) : null,
      });

      if (updated) {
        onHabitUpdated(updated);
      }
      onClose();
    } catch (err) {
      console.error('Failed to update habit:', err);
      setErrorMsg('Failed to update habit. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setIsSubmitting(true);
    try {
      await deleteHabit(userId, habit.id);
      onHabitDeleted(habit.id);
      onClose();
    } catch (err) {
      console.error('Failed to delete habit:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PortalModal isOpen={isOpen} onClose={onClose} ariaLabel="Edit Habit" zIndex={1250} align="center">
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 20,
          padding: '24px 22px',
          maxWidth: 420,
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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
            Edit Habit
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

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Habit Name */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
              Habit name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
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
              }}
            />
          </div>

          {/* Duration Target (if timed) */}
          {habit.type === 'DURATION' && (
            <div style={{ backgroundColor: 'var(--fb-surface-2)', padding: '12px 14px', borderRadius: 12, border: '1px solid var(--fb-border)' }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
                Daily target duration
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
            </div>
          )}

          {/* Notifications */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 650, color: 'var(--fb-text)', marginBottom: 6 }}>
              Notifications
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
                Enabled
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
                Disabled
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

          {errorMsg && (
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fb-danger-text)', backgroundColor: 'var(--fb-danger-soft)', border: '1px solid var(--fb-danger-border)', borderRadius: 10, padding: '8px 10px' }}>
              {errorMsg}
            </div>
          )}

          {/* Delete confirmation or toggle */}
            {showConfirmDelete ? (
            <div style={{ backgroundColor: 'var(--fb-warning-bg)', border: '1px solid var(--fb-warning-border)', padding: 12, borderRadius: 12, marginTop: 4 }}>
              <p style={{ fontSize: 12.5, color: 'var(--fb-warning-text)', margin: '0 0 10px', fontWeight: 650, lineHeight: 1.45 }}>
                Archive <strong>{habit.name}</strong>? It leaves your active Habits Tracker, while ALL past logs, sessions, and Daily Timeline blocks remain safely preserved inside <strong>Archived Habits</strong>.
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setShowConfirmDelete(false)}
                  style={{
                    flex: 1,
                    padding: '8px',
                    borderRadius: 8,
                    border: '1px solid var(--fb-border-strong)',
                    backgroundColor: 'var(--fb-surface)',
                    color: 'var(--fb-text-secondary)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={isSubmitting}
                  style={{
                    flex: 1,
                    padding: '8px',
                    borderRadius: 8,
                    border: 'none',
                    backgroundColor: 'var(--fb-danger)',
                    color: '#FFFFFF',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Confirm Archive
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowConfirmDelete(true)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--fb-danger-text)',
                fontSize: 13,
                fontWeight: 600,
                textAlign: 'left',
                cursor: 'pointer',
                padding: '4px 0',
              }}
            >
              Archive this habit
            </button>
          )}

          {/* Actions */}
          <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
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
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </PortalModal>
  );
};

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Profile } from '../../types/database.types';
import {
  getUserNotificationPreferences,
  updateUserNotificationPreferences,
  registerPushSubscription,
  unsubscribePush,
  getNotificationPermissionState,
  isPushNotificationSupported,
  isCurrentDeviceRegistered,
} from '../../services/pushNotificationService';
import { UserNotificationSettings } from '../../services/notificationEngine';
import { NotificationDevEvaluator } from '../DevTools/NotificationDevEvaluator';
import '../Home/home.css';

interface NotificationSettingsProps {
  profile: Profile;
  onBack: () => void;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function formatHourLabel(hour: number): string {
  const period = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${period}`;
}

export const NotificationSettings: React.FC<NotificationSettingsProps> = ({ profile, onBack }) => {
  const userId = profile.id;
  const mountedRef = useRef(true);

  const [settings, setSettings] = useState<UserNotificationSettings>({
    user_id: userId,
    notifications_enabled: true,
    habit_notifications_enabled: true,
    food_notifications_enabled: true,
    workout_notifications_enabled: true,
    timezone: 'UTC',
    habit_reminder_hour: 19,
    food_reminder_hour: 20,
    workout_reminder_hour: 17,
    quiet_hours_start: 22,
    quiet_hours_end: 7,
  });

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [permissionState, setPermissionState] = useState<NotificationPermission>('default');
  const [pushSupported, setPushSupported] = useState<boolean>(true);
  const [isDeviceRegistered, setIsDeviceRegistered] = useState<boolean>(false);
  const [actionLoading, setActionLoading] = useState<boolean>(false);

  const browserTimezone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  })();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load user preferences & check device registration state
  const loadPreferencesAndDeviceState = useCallback(async () => {
    if (!mountedRef.current) return;
    setLoading(true);
    try {
      const prefs = await getUserNotificationPreferences(userId);
      if (!mountedRef.current) return;
      setSettings(prefs);
      const perm = getNotificationPermissionState();
      setPermissionState(perm);
      const supported = isPushNotificationSupported();
      setPushSupported(supported);

      if (supported) {
        const registered = await isCurrentDeviceRegistered(userId);
        if (mountedRef.current) setIsDeviceRegistered(registered);
      }
    } catch (err) {
      console.error('Failed to load notification settings:', err);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadPreferencesAndDeviceState();
  }, [loadPreferencesAndDeviceState]);

  const handleToggle = async (
    key:
      | 'notifications_enabled'
      | 'habit_notifications_enabled'
      | 'food_notifications_enabled'
      | 'workout_notifications_enabled'
  ) => {
    const nextValue = !settings[key];
    setSettings((prev) => ({ ...prev, [key]: nextValue }));

    if (nextValue && !isDeviceRegistered && permissionState === 'default' && pushSupported) {
      const registered = await registerPushSubscription(userId);
      if (mountedRef.current) {
        setIsDeviceRegistered(registered);
        setPermissionState(getNotificationPermissionState());
      }
    }

    if (mountedRef.current) setSaving(true);
    await updateUserNotificationPreferences(userId, { [key]: nextValue });
    if (mountedRef.current) setSaving(false);
  };

  const handleUpdateField = async (patch: Partial<UserNotificationSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (mountedRef.current) setSaving(true);
    await updateUserNotificationPreferences(userId, patch);
    if (mountedRef.current) setSaving(false);
  };

  // Device registration toggle
  const handleDeviceRegister = async () => {
    setActionLoading(true);
    try {
      const success = await registerPushSubscription(userId);
      if (!mountedRef.current) return;
      setPermissionState(getNotificationPermissionState());
      const registered = await isCurrentDeviceRegistered(userId);
      if (mountedRef.current) setIsDeviceRegistered(registered && success);
    } catch (err) {
      console.error('Failed to register device for push notifications:', err);
    } finally {
      if (mountedRef.current) setActionLoading(false);
    }
  };

  const handleDeviceUnregister = async () => {
    setActionLoading(true);
    try {
      await unsubscribePush(userId);
      if (!mountedRef.current) return;
      setIsDeviceRegistered(false);
      setPermissionState(getNotificationPermissionState());
    } catch (err) {
      console.error('Failed to unregister device from push notifications:', err);
    } finally {
      if (mountedRef.current) setActionLoading(false);
    }
  };

  const allCategoriesOff =
    !settings.notifications_enabled ||
    (!settings.habit_notifications_enabled &&
      !settings.food_notifications_enabled &&
      !settings.workout_notifications_enabled);

  const renderToggle = (checked: boolean, onChange: () => void, ariaLabel: string) => (
    <label style={{ position: 'relative', display: 'inline-block', width: 44, height: 24, cursor: 'pointer', flexShrink: 0 }}>
      <input
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        onChange={onChange}
        style={{ opacity: 0, width: 0, height: 0 }}
      />
      <span
        style={{
          position: 'absolute',
          inset: 0,
          backgroundColor: checked ? 'var(--fb-accent)' : 'var(--fb-border-strong)',
          borderRadius: 24,
          transition: 'background-color 0.2s',
        }}
      >
        <span
          style={{
            position: 'absolute',
            height: 18,
            width: 18,
            left: checked ? 23 : 3,
            bottom: 3,
            backgroundColor: '#FFFFFF',
            borderRadius: '50%',
            transition: 'left 0.2s',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          }}
        />
      </span>
    </label>
  );

  const selectStyle: React.CSSProperties = {
    padding: '5px 8px',
    borderRadius: 8,
    border: '1px solid var(--fb-border-strong)',
    backgroundColor: 'var(--fb-surface-2)',
    fontSize: 12.5,
    fontWeight: 600,
    color: 'var(--fb-text)',
    fontFamily: 'inherit',
  };

  return (
    <div
      style={{
        maxWidth: 'var(--fb-page-max-width)',
        margin: '0 auto',
        padding: '20px 24px 100px',
        fontFamily: "var(--hd-font, 'Inter', sans-serif)",
        boxSizing: 'border-box',
        opacity: loading ? 0.75 : 1,
        transition: 'opacity 150ms ease',
      }}
    >
      {/* ── Back Navigation ── */}
      <button
        type="button"
        onClick={onBack}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          background: 'none',
          border: 'none',
          fontSize: 14,
          fontWeight: 500,
          color: 'var(--fb-text-secondary)',
          cursor: 'pointer',
          padding: '0 0 20px',
        }}
        aria-label="Back to settings"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      {/* ── Title & Status Header ── */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 4px', letterSpacing: '-0.3px' }}>
            Notifications
          </h1>
          {saving && (
            <span style={{ fontSize: 12, color: 'var(--fb-accent-text)', fontWeight: 600 }}>Saving...</span>
          )}
        </div>
        <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: 0, lineHeight: 1.4 }}>
          Control reminder schedules, quiet hours, and device alerts.
        </p>
      </div>

      {/* ── Device Registration & Browser Permission Card ── */}
      {pushSupported && (
        <div className="hd-card" style={{ padding: '16px 20px', marginBottom: 16 }}>
          {permissionState === 'denied' ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  backgroundColor: 'var(--fb-danger-soft)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--fb-danger-text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              </div>
              <div>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-danger-text)' }}>
                  Notifications Blocked
                </span>
                <p style={{ fontSize: 12, color: 'var(--fb-danger-text)', margin: '3px 0 0', lineHeight: 1.4, opacity: 0.9 }}>
                  Push notifications are blocked in this browser's site settings. Allow notifications to receive alerts when FitBee is in the background.
                </p>
              </div>
            </div>
          ) : isDeviceRegistered ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    backgroundColor: 'var(--fb-success-soft)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    color: 'var(--fb-success-text)',
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </div>
                <div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-success-text)' }}>
                    Push notifications active on this device
                  </span>
                  <p style={{ fontSize: 11, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                    Timezone: {settings.timezone || browserTimezone}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDeviceUnregister}
                disabled={actionLoading}
                style={{
                  background: 'none',
                  border: '1px solid var(--fb-border-strong)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 12,
                  fontWeight: 500,
                  padding: '5px 12px',
                  borderRadius: 8,
                  cursor: actionLoading ? 'not-allowed' : 'pointer',
                  opacity: actionLoading ? 0.6 : 1,
                  whiteSpace: 'nowrap',
                }}
              >
                {actionLoading ? 'Updating...' : 'Unregister'}
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    backgroundColor: 'var(--fb-accent-soft)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    color: 'var(--fb-accent-text)',
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                </div>
                <div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-text)' }}>
                    Push notifications are off on this device
                  </span>
                  <p style={{ fontSize: 11, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                    Enable alerts to get reminders even when the app is closed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDeviceRegister}
                disabled={actionLoading}
                style={{
                  backgroundColor: 'var(--fb-accent)',
                  color: 'var(--fb-accent-on)',
                  border: 'none',
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '6px 14px',
                  borderRadius: 8,
                  cursor: actionLoading ? 'not-allowed' : 'pointer',
                  opacity: actionLoading ? 0.6 : 1,
                  whiteSpace: 'nowrap',
                }}
              >
                {actionLoading ? 'Enabling...' : 'Enable'}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
        {/* ── Master Switch & Timezone Card ── */}
        <div className="hd-card" style={{ padding: '14px 20px', marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <p className="hd-settings-item-label" style={{ fontWeight: 650, margin: 0 }}>
                Enable Reminders
              </p>
              <p className="hd-settings-item-desc" style={{ margin: '2px 0 0' }}>
                Master switch for all scheduled FitBee push reminders.
              </p>
            </div>
            {renderToggle(
              settings.notifications_enabled,
              () => handleToggle('notifications_enabled'),
              'Toggle all reminders'
            )}
          </div>

          {settings.timezone !== browserTimezone && (
            <div
              style={{
                marginTop: 12,
                paddingTop: 10,
                borderTop: '1px solid var(--fb-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 12,
                color: 'var(--fb-text-secondary)',
              }}
            >
              <span>Profile timezone: <strong>{settings.timezone}</strong></span>
              <button
                type="button"
                onClick={() => handleUpdateField({ timezone: browserTimezone })}
                style={{
                  border: '1px solid var(--fb-accent)',
                  backgroundColor: 'var(--fb-accent-soft)',
                  color: 'var(--fb-accent-text)',
                  borderRadius: 8,
                  padding: '4px 10px',
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Sync to {browserTimezone}
              </button>
            </div>
          )}
        </div>

        {/* ── Right Column: Notification Category & Reminder Hour Preferences Card ── */}
        <div>
          <div
            className="hd-card"
            style={{
              padding: '8px 20px',
              marginBottom: 16,
              opacity: settings.notifications_enabled ? 1 : 0.55,
              transition: 'opacity 150ms ease',
            }}
          >
            {/* Habit Notifications */}
            <div style={{ padding: '14px 0', borderBottom: '1px solid var(--fb-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div className="hd-settings-item-left" style={{ flex: 1 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                    </svg>
                  </div>
                  <div>
                    <p className="hd-settings-item-label" style={{ fontWeight: 600 }}>Habit Reminders</p>
                    <p className="hd-settings-item-desc">Gentle nudges for habits scheduled today.</p>
                  </div>
                </div>
                {renderToggle(
                  settings.habit_notifications_enabled,
                  () => handleToggle('habit_notifications_enabled'),
                  'Toggle habit reminders'
                )}
              </div>
              {settings.habit_notifications_enabled && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, paddingLeft: 46 }}>
                  <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>Default reminder time</span>
                  <select
                    aria-label="Habit reminder time"
                    value={settings.habit_reminder_hour ?? 19}
                    onChange={(e) => handleUpdateField({ habit_reminder_hour: Number(e.target.value) })}
                    style={selectStyle}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{formatHourLabel(h)}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Food Logging Notifications */}
            <div style={{ padding: '14px 0', borderBottom: '1px solid var(--fb-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div className="hd-settings-item-left" style={{ flex: 1 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 8h1a4 4 0 0 1 0 8h-1" />
                      <path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z" />
                      <line x1="6" y1="1" x2="6" y2="4" />
                      <line x1="10" y1="1" x2="10" y2="4" />
                      <line x1="14" y1="1" x2="14" y2="4" />
                    </svg>
                  </div>
                  <div>
                    <p className="hd-settings-item-label" style={{ fontWeight: 600 }}>Nutrition Logging</p>
                    <p className="hd-settings-item-desc">Prompts to keep your meals and macros logged.</p>
                  </div>
                </div>
                {renderToggle(
                  settings.food_notifications_enabled,
                  () => handleToggle('food_notifications_enabled'),
                  'Toggle nutrition reminders'
                )}
              </div>
              {settings.food_notifications_enabled && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, paddingLeft: 46 }}>
                  <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>Reminder time</span>
                  <select
                    aria-label="Food reminder time"
                    value={settings.food_reminder_hour ?? 20}
                    onChange={(e) => handleUpdateField({ food_reminder_hour: Number(e.target.value) })}
                    style={selectStyle}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{formatHourLabel(h)}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Workout Notifications */}
            <div style={{ padding: '14px 0', borderBottom: '1px solid var(--fb-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div className="hd-settings-item-left" style={{ flex: 1 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 5v14" />
                      <path d="M18 5v14" />
                      <path d="M2 9h4" />
                      <path d="M2 15h4" />
                      <path d="M18 9h4" />
                      <path d="M18 15h4" />
                      <path d="M6 12h12" />
                    </svg>
                  </div>
                  <div>
                    <p className="hd-settings-item-label" style={{ fontWeight: 600 }}>Workout Reminders</p>
                    <p className="hd-settings-item-desc">Alerts for scheduled workouts and training.</p>
                  </div>
                </div>
                {renderToggle(
                  settings.workout_notifications_enabled,
                  () => handleToggle('workout_notifications_enabled'),
                  'Toggle workout reminders'
                )}
              </div>
              {settings.workout_notifications_enabled && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, paddingLeft: 46 }}>
                  <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>Reminder time</span>
                  <select
                    aria-label="Workout reminder time"
                    value={settings.workout_reminder_hour ?? 17}
                    onChange={(e) => handleUpdateField({ workout_reminder_hour: Number(e.target.value) })}
                    style={selectStyle}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{formatHourLabel(h)}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Quiet Hours */}
            <div style={{ padding: '14px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <p className="hd-settings-item-label" style={{ fontWeight: 600, margin: 0 }}>Quiet Hours</p>
                  <p className="hd-settings-item-desc" style={{ margin: '2px 0 0' }}>
                    Pause push alerts overnight ({settings.timezone || browserTimezone}).
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select
                    aria-label="Quiet hours start"
                    value={settings.quiet_hours_start ?? 22}
                    onChange={(e) => handleUpdateField({ quiet_hours_start: Number(e.target.value) })}
                    style={selectStyle}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{formatHourLabel(h)}</option>
                    ))}
                  </select>
                  <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>to</span>
                  <select
                    aria-label="Quiet hours end"
                    value={settings.quiet_hours_end ?? 7}
                    onChange={(e) => handleUpdateField({ quiet_hours_end: Number(e.target.value) })}
                    style={selectStyle}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>{formatHourLabel(h)}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {allCategoriesOff && (
            <p style={{ fontSize: 12, color: 'var(--fb-text-muted)', textAlign: 'center', margin: '12px 0 20px' }}>
              All reminders are currently muted. FitBee will not send push alerts.
            </p>
          )}
        </div>
      </div>

      {/* ── Developer Evaluator Tool (Gated strictly to DEV mode only) ── */}
      {import.meta.env.DEV && (
        <NotificationDevEvaluator profile={profile} />
      )}
    </div>
  );
};

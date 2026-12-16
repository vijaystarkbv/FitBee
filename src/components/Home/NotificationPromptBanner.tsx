import React, { useState, useEffect, useRef } from 'react';
import {
  isPushNotificationSupported,
  getNotificationPermissionState,
  isCurrentDeviceRegistered,
  registerPushSubscription,
} from '../../services/pushNotificationService';

interface NotificationPromptBannerProps {
  userId: string;
}

export const NotificationPromptBanner: React.FC<NotificationPromptBannerProps> = ({ userId }) => {
  const [visible, setVisible] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [success, setSuccess] = useState<boolean>(false);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!userId || !isPushNotificationSupported()) return;

    const checkEligibility = async () => {
      try {
        const perm = getNotificationPermissionState();
        if (perm !== 'default') return;

        const dismissed = localStorage.getItem('fitbee_push_prompt_dismissed_' + userId);
        const unregistered = localStorage.getItem('fitbee_push_unregistered_' + userId);
        if (dismissed || unregistered) return;

        const alreadyRegistered = await isCurrentDeviceRegistered(userId);
        if (active && !alreadyRegistered) {
          setVisible(true);
        }
      } catch (err) {
        console.warn('Error checking push prompt eligibility:', err);
      }
    };

    checkEligibility();
    return () => {
      active = false;
    };
  }, [userId]);

  const handleEnable = async () => {
    setLoading(true);
    try {
      const ok = await registerPushSubscription(userId);
      if (ok) {
        setSuccess(true);
        hideTimerRef.current = window.setTimeout(() => {
          setVisible(false);
        }, 2200);
      } else {
        setVisible(false);
      }
    } catch (err) {
      console.error('Failed to enable push from prompt:', err);
      setVisible(false);
    } finally {
      setLoading(false);
    }
  };

  const handleDismiss = () => {
    try {
      localStorage.setItem('fitbee_push_prompt_dismissed_' + userId, 'true');
    } catch {}
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      style={{
        width: '100%',
        margin: '0 0 18px',
        boxSizing: 'border-box',
        animation: 'hdFadeUp 350ms cubic-bezier(0.16, 1, 0.3, 1) both',
        fontFamily: 'var(--fb-font)',
      }}
    >
      <div
        style={{
          background: 'var(--fb-surface)',
          border: '1px solid var(--fb-border)',
          borderRadius: 16,
          boxShadow: 'var(--fb-shadow-sm)',
          padding: '14px 18px',
        }}
      >
        {success ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fb-success-text)', padding: '4px 0' }}>
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                background: 'var(--fb-success-bg)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--fb-success)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <div>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 650 }}>
                Reminders enabled on this device!
              </p>
              <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--fb-text-secondary)' }}>
                FitBee will keep your habits and goals on track.
              </p>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flex: '1 1 260px' }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  background: 'var(--fb-accent-soft)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--fb-accent-text)',
                  flexShrink: 0,
                }}
              >
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
              </div>
              <div style={{ flex: 1 }}>
                <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 650, color: 'var(--fb-text)' }}>
                  Stay consistent with reminders
                </h4>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fb-text-secondary)', lineHeight: 1.35 }}>
                  Get gentle check-ins for your habits, workouts, and nutrition throughout your day.
                </p>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: 8,
              }}
            >
              <button
                type="button"
                onClick={handleDismiss}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  minHeight: 40,
                  padding: '8px 14px',
                  cursor: 'pointer',
                  borderRadius: 10,
                  WebkitTapHighlightColor: 'transparent',
                }}
              >
                Not now
              </button>
              <button
                type="button"
                onClick={handleEnable}
                disabled={loading}
                style={{
                  backgroundColor: 'var(--fb-accent)',
                  color: 'var(--fb-accent-on)',
                  border: 'none',
                  fontSize: 12.5,
                  fontWeight: 700,
                  minHeight: 40,
                  padding: '8px 16px',
                  borderRadius: 10,
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.7 : 1,
                  boxShadow: 'var(--fb-shadow-glow)',
                  WebkitTapHighlightColor: 'transparent',
                }}
              >
                {loading ? 'Enabling...' : 'Enable Reminders'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

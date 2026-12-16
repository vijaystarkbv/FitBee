import React, { useState } from 'react';
import { PortalModal } from '../common/PortalModal';

interface StreakFreezeModalProps {
  missedDateStr: string;
  freezeCount: number;
  onUseFreeze: () => Promise<void> | void;
  onDecline: () => Promise<void> | void;
}

export const StreakFreezeModal: React.FC<StreakFreezeModalProps> = ({
  missedDateStr,
  freezeCount,
  onUseFreeze,
  onDecline,
}) => {
  const [submitting, setSubmitting] = useState(false);

  const formattedDate = (() => {
    try {
      const parts = missedDateStr.split('-');
      if (parts.length === 3) {
        const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      }
    } catch (_) {}
    return missedDateStr;
  })();

  const handleUse = async () => {
    setSubmitting(true);
    try {
      await onUseFreeze();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async () => {
    setSubmitting(true);
    try {
      await onDecline();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PortalModal labelledBy="streak-freeze-title" onClose={submitting ? undefined : handleDecline}>
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          borderRadius: 20,
          padding: '28px 24px',
          maxWidth: 400,
          width: '100%',
          maxHeight: '90dvh',
          overflowY: 'auto',
          boxShadow: 'var(--fb-shadow-card)',
          border: '1px solid var(--fb-border)',
          textAlign: 'center',
          animation: 'scaleIn 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        <div
          style={{
            width: 60,
            height: 60,
            borderRadius: 18,
            background: 'var(--fb-info-bg)',
            border: '1px solid var(--fb-info-border)',
            color: 'var(--fb-info)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 18px',
            fontSize: 28,
          }}
        >
          ❄️
        </div>

        <h2
          id="streak-freeze-title"
          style={{
            fontSize: 20,
            fontWeight: 750,
            color: 'var(--fb-text)',
            margin: '0 0 10px',
            letterSpacing: '-0.01em',
          }}
        >
          Keep your streak going?
        </h2>

        <p
          style={{
            fontSize: 14,
            lineHeight: 1.55,
            color: 'var(--fb-text-secondary)',
            margin: '0 0 18px',
          }}
        >
          You missed activities on <strong>{formattedDate}</strong>, but you have{' '}
          <strong style={{ color: 'var(--fb-info-text)' }}>
            {freezeCount} streak {freezeCount === 1 ? 'freeze' : 'freezes'}
          </strong>{' '}
          available. Using one will protect your progress and preserve your current streak.
        </p>

        <div
          style={{
            backgroundColor: 'var(--fb-info-bg)',
            borderRadius: 14,
            padding: '12px 16px',
            border: '1px solid var(--fb-info-border)',
            marginBottom: 24,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 18 }}>🧊</span>
            <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--fb-info-text)' }}>
              Streak Freeze Available
            </span>
          </div>
          <span
            style={{
              backgroundColor: 'var(--fb-info)',
              color: '#FFFFFF',
              fontSize: 12,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 10,
            }}
          >
            {freezeCount} left
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            type="button"
            onClick={handleUse}
            disabled={submitting}
            style={{
              width: '100%',
              minHeight: 46,
              borderRadius: 14,
              border: 'none',
              background: 'linear-gradient(180deg, #7BAAF0 0%, #6B9FE8 100%)',
              color: '#FFFFFF',
              fontSize: 15,
              fontWeight: 700,
              cursor: submitting ? 'not-allowed' : 'pointer',
              boxShadow: '0 4px 14px rgba(107, 159, 232, 0.28)',
              fontFamily: 'inherit',
              transition: 'all 180ms ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <span>❄️</span>
            <span>{submitting ? 'Preserving...' : 'Use Freeze'}</span>
          </button>

          <button
            type="button"
            onClick={handleDecline}
            disabled={submitting}
            style={{
              width: '100%',
              minHeight: 44,
              borderRadius: 14,
              border: '1px solid var(--fb-border)',
              backgroundColor: 'var(--fb-surface-subtle)',
              color: 'var(--fb-text-secondary)',
              fontSize: 14,
              fontWeight: 600,
              cursor: submitting ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
              transition: 'all 180ms ease',
            }}
          >
            Let Streak End
          </button>
        </div>
      </div>
    </PortalModal>
  );
};

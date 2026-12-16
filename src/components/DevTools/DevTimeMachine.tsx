import React, { useState } from 'react';
import { useClock } from '../../hooks/useClock';
import { formatDateKey } from '../../utils/formatters';

export const DevTimeMachine: React.FC = () => {
  // Production Safety: Do NOT render anything in production builds
  if (!import.meta.env.DEV) {
    return null;
  }

  const { now, isSimulated, setSimulatedDate, advanceDays, reset } = useClock();
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  // Format date for display: "Thursday, September 3, 2026"
  const formattedDate = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  // Local calendar date string for <input type="date"> (YYYY-MM-DD)
  const isoDateString = formatDateKey(now);

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.value) return;
    const [year, month, day] = e.target.value.split('-').map(Number);
    const selectedDate = new Date(now);
    selectedDate.setFullYear(year, month - 1, day);
    setSimulatedDate(selectedDate);
  };

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 84,
        right: 20,
        zIndex: 99999,
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      }}
    >
      {/* Collapsed Floating Pill */}
      {!isExpanded ? (
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          style={{
            backgroundColor: isSimulated ? 'var(--fb-accent)' : 'var(--fb-surface)',
            color: isSimulated ? 'var(--fb-accent-on)' : 'var(--fb-text)',
            borderRadius: 30,
            padding: '10px 18px',
            fontSize: 13,
            fontWeight: 650,
            border: '1px solid var(--fb-border-strong)',
            boxShadow: 'var(--fb-shadow-modal)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            transition: 'all 200ms ease',
          }}
        >
          <span>🧪</span>
          <span>{isSimulated ? `Simulated: ${formattedDate}` : 'Dev Time Machine'}</span>
          {isSimulated && (
            <span
              style={{
                backgroundColor: 'var(--fb-warning)',
                color: '#FFFFFF',
                fontSize: 10,
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: 10,
                textTransform: 'uppercase',
              }}
            >
              SIM
            </span>
          )}
        </button>
      ) : (
        /* Expanded Control Panel */
        <div
          style={{
            backgroundColor: 'var(--fb-surface)',
            borderRadius: 24,
            width: 320,
            padding: 20,
            boxShadow: 'var(--fb-shadow-modal)',
            border: '1px solid var(--fb-border)',
            animation: 'fadeInUp 200ms ease-out',
          }}
        >
          {/* Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
              paddingBottom: 10,
              borderBottom: '1px solid var(--fb-border)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 18 }}>🧪</span>
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>
                Time Machine
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 8px',
                  borderRadius: 12,
                  backgroundColor: isSimulated ? 'var(--fb-accent-soft)' : 'var(--fb-surface-subtle)',
                  color: isSimulated ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                }}
              >
                {isSimulated ? 'SIMULATED' : 'REAL TIME'}
              </span>

              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--fb-text-muted)',
                  fontSize: 18,
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: '0 4px',
                }}
                aria-label="Minimize"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Current Date Display */}
          <div
            style={{
              backgroundColor: 'var(--fb-surface-2)',
              borderRadius: 16,
              padding: '12px 16px',
              textAlign: 'center',
              marginBottom: 14,
              border: '1px solid var(--fb-border)',
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Current App Date
            </div>
            <div style={{ fontSize: 16, fontWeight: 750, color: 'var(--fb-text)', marginTop: 2 }}>
              {formattedDate}
            </div>
          </div>

          {/* Quick Shift Buttons */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
            <button
              type="button"
              onClick={() => advanceDays(-1)}
              style={btnStyle}
            >
              ← Previous day
            </button>
            <button
              type="button"
              onClick={() => advanceDays(1)}
              style={btnStyle}
            >
              Next day →
            </button>
            <button
              type="button"
              onClick={() => advanceDays(-7)}
              style={btnStyle}
            >
              -7 days
            </button>
            <button
              type="button"
              onClick={() => advanceDays(7)}
              style={btnStyle}
            >
              +7 days
            </button>
          </div>

          {/* Custom Date Picker Input */}
          <div style={{ marginBottom: 14 }}>
            <label
              htmlFor="simulated-date-input"
              style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 4 }}
            >
              Jump to specific date
            </label>
            <input
              id="simulated-date-input"
              type="date"
              value={isoDateString}
              onChange={handleDateChange}
              style={{
                width: '100%',
                padding: '8px 12px',
                borderRadius: 12,
                border: '1px solid var(--fb-border-strong)',
                fontSize: 13,
                fontFamily: 'inherit',
                color: 'var(--fb-text)',
                backgroundColor: 'var(--fb-surface-2)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Reset Button */}
          <button
            type="button"
            onClick={reset}
            disabled={!isSimulated}
            style={{
              width: '100%',
              padding: '10px 0',
              borderRadius: 14,
              backgroundColor: isSimulated ? 'var(--fb-danger)' : 'var(--fb-surface-subtle)',
              color: isSimulated ? '#FFFFFF' : 'var(--fb-text-muted)',
              fontSize: 13,
              fontWeight: 650,
              border: 'none',
              cursor: isSimulated ? 'pointer' : 'default',
              transition: 'all 150ms ease',
            }}
          >
            Reset to real time
          </button>
        </div>
      )}
    </div>
  );
};

const btnStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 12,
  backgroundColor: 'var(--fb-surface-subtle)',
  color: 'var(--fb-text)',
  fontSize: 12,
  fontWeight: 600,
  border: '1px solid var(--fb-border)',
  cursor: 'pointer',
  transition: 'background-color 150ms ease',
};

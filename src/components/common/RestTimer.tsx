import React, { useState, useEffect, useRef } from 'react';

interface RestTimerProps {
  defaultSeconds?: number;
  onTimerComplete?: () => void;
  autoStartTrigger?: number;
}

export const RestTimer: React.FC<RestTimerProps> = ({
  defaultSeconds = 60,
  onTimerComplete,
  autoStartTrigger = 0,
}) => {
  const [timeLeft, setTimeLeft] = useState<number>(defaultSeconds);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [initialDuration, setInitialDuration] = useState<number>(defaultSeconds);
  const targetEndRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onTimerComplete);
  onCompleteRef.current = onTimerComplete;

  useEffect(() => {
    if (autoStartTrigger > 0) {
      targetEndRef.current = Date.now() + initialDuration * 1000;
      setTimeLeft(initialDuration);
      setIsRunning(true);
    }
  }, [autoStartTrigger, initialDuration]);

  useEffect(() => {
    if (!isRunning) {
      targetEndRef.current = null;
      return;
    }

    if (targetEndRef.current === null) {
      targetEndRef.current = Date.now() + timeLeft * 1000;
    }

    const tick = () => {
      if (targetEndRef.current === null) return;
      const remaining = Math.max(0, Math.ceil((targetEndRef.current - Date.now()) / 1000));
      setTimeLeft(remaining);
      if (remaining <= 0) {
        targetEndRef.current = null;
        setIsRunning(false);
        onCompleteRef.current?.();
      }
    };

    const timerId = setInterval(tick, 250);
    return () => clearInterval(timerId);
  }, [isRunning]);

  const handleStartPreset = (sec: number) => {
    setInitialDuration(sec);
    setTimeLeft(sec);
    targetEndRef.current = Date.now() + sec * 1000;
    setIsRunning(true);
  };

  const togglePlayPause = () => {
    if (isRunning) {
      setIsRunning(false);
    } else {
      const startFrom = timeLeft > 0 ? timeLeft : initialDuration;
      setTimeLeft(startFrom);
      targetEndRef.current = Date.now() + startFrom * 1000;
      setIsRunning(true);
    }
  };

  const resetTimer = () => {
    targetEndRef.current = null;
    setIsRunning(false);
    setTimeLeft(initialDuration);
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const progressPct = initialDuration > 0 ? ((initialDuration - timeLeft) / initialDuration) * 100 : 0;

  return (
    <div
      style={{
        backgroundColor: 'var(--fb-surface)',
        border: '1px solid var(--fb-border)',
        borderRadius: 18,
        padding: '12px 16px',
        boxShadow: 'var(--fb-shadow-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              backgroundColor: isRunning ? 'var(--fb-streak)' : 'var(--fb-accent)',
              display: 'inline-block',
            }}
          />
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text-secondary)' }}>Rest Timer</span>
        </div>
        <span
          style={{
            fontSize: 18,
            fontWeight: 800,
            color: timeLeft === 0 ? 'var(--fb-success-text)' : 'var(--fb-text)',
            fontFamily: 'monospace',
          }}
        >
          {formatTime(timeLeft)}
        </span>
      </div>

      {/* Progress Bar */}
      <div
        style={{
          width: '100%',
          backgroundColor: 'var(--fb-surface-subtle)',
          height: 6,
          borderRadius: 999,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            backgroundColor: 'var(--fb-accent)',
            borderRadius: 999,
            transition: 'width 250ms linear',
            width: `${Math.max(0, Math.min(100, progressPct))}%`,
          }}
        />
      </div>

      {/* Controls & Presets */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {[30, 60, 90, 120].map((sec) => {
            const active = initialDuration === sec && isRunning;
            return (
              <button
                key={sec}
                type="button"
                onClick={() => handleStartPreset(sec)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 8,
                  border: active ? '1px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                  backgroundColor: active ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                  color: active ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                  fontSize: 12,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                {sec}s
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            onClick={togglePlayPause}
            style={{
              padding: '6px 14px',
              borderRadius: 10,
              border: 'none',
              backgroundColor: isRunning ? 'var(--fb-danger-soft)' : 'var(--fb-accent)',
              color: isRunning ? 'var(--fb-danger-text)' : 'var(--fb-accent-on)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {isRunning ? 'Pause' : 'Start'}
          </button>
          <button
            type="button"
            onClick={resetTimer}
            style={{
              padding: '6px 12px',
              borderRadius: 10,
              border: '1px solid var(--fb-border-strong)',
              backgroundColor: 'var(--fb-surface)',
              color: 'var(--fb-text-secondary)',
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Reset
          </button>
        </div>
      </div>
    </div>
  );
};

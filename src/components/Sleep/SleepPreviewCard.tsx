import React from 'react';
import { SleepSession } from '../../types/database.types';
import { formatSleepDuration } from '../../services/sleepService';
import { ChevronRightIcon, MoonIcon, StarIcon } from '../Habits/icons/HabitsIcons';
import './sleep.css';

interface SleepPreviewCardProps {
  todaySessions: SleepSession[];
  onOpen: () => void;
}

export const SleepPreviewCard: React.FC<SleepPreviewCardProps> = ({ todaySessions, onOpen }) => {
  const totalSec = todaySessions.reduce((sum, s) => sum + (s.duration_seconds || 0), 0);
  const rated = todaySessions.filter((s) => s.quality_rating !== null && s.quality_rating > 0);
  const avgQuality =
    rated.length > 0
      ? (rated.reduce((sum, s) => sum + (s.quality_rating || 0), 0) / rated.length).toFixed(1)
      : null;

  return (
    <button type="button" className="fb-hub-preview-card" onClick={onOpen}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              background: 'var(--fb-info-soft)',
              color: 'var(--fb-info-text)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <MoonIcon size={18} />
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fb-text-muted)' }}>
              Sleep Tracking
            </div>
            <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
              {totalSec > 0 ? formatSleepDuration(totalSec) : 'Log Sleep & Naps'}
            </div>
          </div>
        </div>
        <ChevronRightIcon size={18} style={{ color: 'var(--fb-text-muted)' }} />
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          fontSize: 12,
          color: 'var(--fb-text-secondary)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <span>
          {todaySessions.length > 0
            ? `${todaySessions.length} ${todaySessions.length === 1 ? 'session' : 'sessions'} for today`
            : 'Track night sleep and daytime naps'}
        </span>
        {avgQuality && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              padding: '2px 7px',
              borderRadius: 999,
              background: 'var(--fb-surface-2)',
              border: '1px solid var(--fb-border)',
              fontWeight: 700,
              color: 'var(--fb-text)',
            }}
          >
            <StarIcon size={11} filled style={{ color: 'var(--fb-warning)' }} />
            {avgQuality}/5
          </span>
        )}
      </div>
    </button>
  );
};

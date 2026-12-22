import React from 'react';
import { formatTimelineDuration } from '../../services/timelineService';
import { ChevronRightIcon, ClockIcon } from '../Habits/icons/HabitsIcons';
import './timeline.css';

interface TimelinePreviewCardProps {
  recordedSeconds: number;
  downtimeSeconds: number;
  hasActiveTimer: boolean;
  onOpen: () => void;
}

export const TimelinePreviewCard: React.FC<TimelinePreviewCardProps> = ({
  recordedSeconds,
  downtimeSeconds,
  hasActiveTimer,
  onOpen,
}) => {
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
              background: 'var(--fb-accent-soft)',
              color: 'var(--fb-accent-text)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ClockIcon size={18} />
          </div>
          <div>
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--fb-text-muted)',
              }}
            >
              Daily Timeline
            </div>
            <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--fb-text)' }}>
              {recordedSeconds > 0
                ? `${formatTimelineDuration(recordedSeconds)} recorded`
                : 'Open Today’s Timeline'}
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
        {hasActiveTimer ? (
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              background: 'var(--fb-accent-soft)',
              border: '1px solid var(--fb-accent-soft-border)',
              color: 'var(--fb-accent-text)',
              fontWeight: 700,
            }}
          >
            Live timer running
          </span>
        ) : (
          <span>Chronological 24h day log &amp; time awareness</span>
        )}
        {downtimeSeconds > 0 && (
          <span>· {formatTimelineDuration(downtimeSeconds)} downtime</span>
        )}
      </div>
    </button>
  );
};

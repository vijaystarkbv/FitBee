import React, { useEffect, useState } from 'react';
import {
  getPalettePack,
  isValidHexColor,
  normalizeHex,
  PLAIN_COLOR_TOKENS,
  resolveTimelineColor,
  TimelinePaletteId,
} from '../../services/timelineColorService';

interface TimelineColorPickerProps {
  value: string; // token name or '#RRGGBB'
  onChange: (nextTokenOrHex: string) => void;
  themeMode: 'dark' | 'light';
  paletteId: TimelinePaletteId;
  autoHarmonize: boolean;
  previewLabel?: string;
  onReset?: () => void;
  resetLabel?: string;
  compact?: boolean;
}

export const TimelineColorPicker: React.FC<TimelineColorPickerProps> = ({
  value,
  onChange,
  themeMode,
  paletteId,
  autoHarmonize,
  previewLabel,
  onReset,
  resetLabel = 'Reset to category',
  compact = false,
}) => {
  const pack = getPalettePack(paletteId);
  const resolved = resolveTimelineColor(value, previewLabel, {
    themeMode,
    paletteId,
    autoHarmonize,
  });

  const [hexDraft, setHexDraft] = useState<string>(
    isValidHexColor(value) ? normalizeHex(value) : resolved.solid.toUpperCase()
  );

  useEffect(() => {
    setHexDraft(isValidHexColor(value) ? normalizeHex(value) : resolved.solid.toUpperCase());
  }, [value, resolved.solid]);

  const handleHexInputChange = (raw: string) => {
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    setHexDraft(cleaned.toUpperCase());
    if (isValidHexColor(cleaned)) {
      onChange(normalizeHex(cleaned));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 8 : 10 }}>
      {previewLabel !== undefined && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text-secondary)' }}>
            Color:{' '}
            <strong style={{ color: 'var(--fb-text)' }}>
              {isValidHexColor(value)
                ? normalizeHex(value)
                : PLAIN_COLOR_TOKENS.find((p) => p.token === resolved.token)?.label || resolved.token}
            </strong>
            {isValidHexColor(value) && autoHarmonize && (
              <span style={{ fontWeight: 500, color: 'var(--fb-text-muted)', marginLeft: 4 }}>
                (harmonized)
              </span>
            )}
          </span>
          <span
            className="fb-tl-badge"
            style={{
              background: resolved.soft,
              borderColor: resolved.border,
              color: resolved.text,
              padding: '3px 9px',
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: resolved.solid }} />
            {previewLabel || 'Preview'}
          </span>
        </div>
      )}

      <div className={`fb-tl-swatch-grid ${compact ? 'is-compact' : ''}`} role="group" aria-label="Color swatches">
        {PLAIN_COLOR_TOKENS.map((sw) => {
          const swatchHex = themeMode === 'dark' ? pack.dark[sw.token] : pack.light[sw.token];
          const active = !isValidHexColor(value) && resolved.token === sw.token;
          return (
            <button
              key={sw.token}
              type="button"
              className={`fb-tl-swatch-circle-btn ${active ? 'is-active' : ''}`}
              aria-pressed={active}
              onClick={() => onChange(sw.token)}
              title={sw.label}
            >
              <span className="fb-tl-swatch-dot" style={{ background: swatchHex }}>
                {active && (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </span>
              {!compact && <span>{sw.label}</span>}
            </button>
          );
        })}
      </div>

      {/* Custom Hex + Native Color Wheel */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 10px 4px 5px',
            borderRadius: 10,
            border: '1px solid var(--fb-border-strong)',
            background: 'var(--fb-input-bg)',
            cursor: 'pointer',
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--fb-text-secondary)',
          }}
        >
          <input
            type="color"
            aria-label="Pick custom color"
            value={isValidHexColor(value) ? normalizeHex(value) : resolved.solid}
            onChange={(e) => onChange(normalizeHex(e.target.value))}
            style={{
              width: 24,
              height: 24,
              padding: 0,
              border: 'none',
              borderRadius: 6,
              background: 'transparent',
              cursor: 'pointer',
            }}
          />
          <span>Custom</span>
        </label>

        <input
          type="text"
          aria-label="Custom hex color"
          value={hexDraft}
          onChange={(e) => handleHexInputChange(e.target.value)}
          placeholder="#7BA0C7"
          maxLength={7}
          className="fb-sleep-input"
          style={{
            width: 98,
            padding: '6px 9px',
            fontSize: 12.5,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            letterSpacing: '0.02em',
          }}
        />

        {onReset && (
          <button
            type="button"
            className="fb-sleep-nudge-btn"
            style={{ marginLeft: 'auto', minHeight: 30, padding: '4px 10px', fontSize: 11.5 }}
            onClick={onReset}
          >
            {resetLabel}
          </button>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';

interface NumericStepInputProps {
  value: number;
  step: number;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  isPrefilled?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: number) => void;
}

export const NumericStepInput: React.FC<NumericStepInputProps> = ({
  value,
  step,
  min = 0,
  max = 9999,
  allowDecimal = false,
  isPrefilled = false,
  disabled = false,
  ariaLabel,
  onChange,
}) => {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const clampAndRound = (num: number): number => {
    const clamped = Math.max(min, Math.min(max, num));
    return allowDecimal ? Math.round(clamped * 100) / 100 : Math.round(clamped);
  };

  const commitDraft = (raw: string) => {
    const normalized = raw.replace(',', '.').trim();
    if (!normalized) {
      setDraft(String(value));
      return;
    }
    const parsed = Number(normalized);
    if (Number.isNaN(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clampAndRound(parsed);
    setDraft(String(next));
    if (next !== value) {
      onChange(next);
    }
  };

  const handleStep = (delta: number) => {
    if (disabled) return;
    const next = clampAndRound(value + delta);
    setDraft(String(next));
    onChange(next);
  };

  return (
    <div className={`fb-step-input${isPrefilled ? ' fb-step-input--prefilled' : ''}`}>
      <button
        type="button"
        className="fb-step-input-btn"
        onClick={() => handleStep(-step)}
        disabled={disabled || value <= min}
        aria-label={`Decrease ${ariaLabel}`}
      >
        −
      </button>
      <input
        type="text"
        className="fb-step-input-field"
        inputMode={allowDecimal ? 'decimal' : 'numeric'}
        pattern={allowDecimal ? '[0-9]*[.,]?[0-9]*' : '[0-9]*'}
        value={focused ? draft : String(value)}
        disabled={disabled}
        aria-label={ariaLabel}
        onFocus={(e) => {
          setFocused(true);
          setDraft(String(value));
          e.target.select();
        }}
        onChange={(e) => {
          const val = e.target.value;
          const regex = allowDecimal ? /^[0-9]*[.,]?[0-9]*$/ : /^[0-9]*$/;
          if (regex.test(val)) {
            setDraft(val);
          }
        }}
        onBlur={() => {
          setFocused(false);
          commitDraft(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <button
        type="button"
        className="fb-step-input-btn"
        onClick={() => handleStep(step)}
        disabled={disabled || value >= max}
        aria-label={`Increase ${ariaLabel}`}
      >
        +
      </button>
    </div>
  );
};

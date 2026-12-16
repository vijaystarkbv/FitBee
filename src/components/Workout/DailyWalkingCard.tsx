import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Profile, DailyWalkingLog, WalkingInputMode } from '../../types/database.types';
import {
  getDailyWalkingLog,
  saveDailyWalkingLog,
  stepsToDistanceKm,
  distanceToSteps,
  calculateWalkingCalories,
} from '../../services/walkingService';
import { useClock } from '../../hooks/useClock';
import { formatNumber, formatDateKey } from '../../utils/formatters';
import { REALTIME_EVENTS } from '../../services/realtimeService';

interface DailyWalkingCardProps {
  profile?: Profile | null;
  userId?: string;
}

export const DailyWalkingCard: React.FC<DailyWalkingCardProps> = ({ profile, userId: propUserId }) => {
  const { now } = useClock();
  const dateStr = useMemo(() => formatDateKey(now), [now]);

  const effectiveUserId = profile?.id || propUserId || '';
  const heightCm = profile?.height_cm;
  const gender = profile?.gender;
  const weightKg = profile?.weight_kg;
  const useImperial = profile?.weight_unit === 'lbs';
  const KM_TO_MILES = 0.621371;

  const [log, setLog] = useState<DailyWalkingLog | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isEditing, setIsEditing] = useState<boolean>(false);

  // Form input state
  const [inputMode, setInputMode] = useState<WalkingInputMode>('steps');
  const [stepsInput, setStepsInput] = useState<string>('');
  const [distanceInput, setDistanceInput] = useState<string>('');
  const [saveLoading, setSaveLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Load existing log for current application date
  const loadDayLog = useCallback(async () => {
    if (!effectiveUserId) return;
    setLoading(true);
    try {
      const data = await getDailyWalkingLog(effectiveUserId, dateStr);
      setLog(data);
      if (data) {
        setInputMode(data.input_mode);
        if (data.input_mode === 'steps') {
          setStepsInput(data.steps > 0 ? String(data.steps) : '');
          setDistanceInput(
            data.distance_km > 0
              ? String(useImperial ? Number((data.distance_km * KM_TO_MILES).toFixed(2)) : data.distance_km)
              : ''
          );
        } else {
          setDistanceInput(
            data.distance_km > 0
              ? String(useImperial ? Number((data.distance_km * KM_TO_MILES).toFixed(2)) : data.distance_km)
              : ''
          );
          setStepsInput(data.steps > 0 ? String(data.steps) : '');
        }
      } else {
        // Reset inputs for days without logs (e.g. midnight reset)
        setStepsInput('');
        setDistanceInput('');
      }
    } catch (err) {
      console.error('Failed to load daily walking activity:', err);
    } finally {
      setLoading(false);
    }
  }, [effectiveUserId, dateStr, useImperial]);

  useEffect(() => {
    loadDayLog();

    const handleWalkingSync = () => {
      loadDayLog();
    };
    window.addEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleWalkingSync);
    return () => window.removeEventListener(REALTIME_EVENTS.WALKING_UPDATED, handleWalkingSync);
  }, [loadDayLog]);

  // Real-time deterministic derivations
  const currentNumericSteps = parseFloat(stepsInput) || 0;
  const currentNumericDistance = parseFloat(distanceInput) || 0;

  const derivedDistanceKm = useMemo(() => {
    if (inputMode === 'steps') {
      return stepsToDistanceKm(currentNumericSteps, heightCm, gender);
    }
    if (currentNumericDistance <= 0) return 0;
    return useImperial
      ? Number((currentNumericDistance / KM_TO_MILES).toFixed(2))
      : Number(currentNumericDistance.toFixed(2));
  }, [inputMode, currentNumericSteps, currentNumericDistance, heightCm, gender, useImperial]);

  const displayDerivedDistance = useMemo(() => {
    if (useImperial) {
      return Number((derivedDistanceKm * KM_TO_MILES).toFixed(2));
    }
    return derivedDistanceKm;
  }, [derivedDistanceKm, useImperial]);

  const derivedSteps = useMemo(() => {
    if (inputMode === 'distance') {
      return distanceToSteps(derivedDistanceKm, heightCm, gender);
    }
    return Math.round(currentNumericSteps);
  }, [inputMode, currentNumericSteps, derivedDistanceKm, heightCm, gender]);

  const estimatedCalories = useMemo(() => {
    return calculateWalkingCalories(derivedDistanceKm, weightKg);
  }, [derivedDistanceKm, weightKg]);

  const handleSave = async () => {
    if (!effectiveUserId) {
      setErrorMessage('User session missing.');
      return;
    }

    setErrorMessage(null);

    let finalSteps = 0;
    let finalDistance = 0;

    if (inputMode === 'steps') {
      if (isNaN(currentNumericSteps) || currentNumericSteps <= 0) {
        setErrorMessage('Please enter a valid step count greater than 0.');
        return;
      }
      if (currentNumericSteps > 150000) {
        setErrorMessage('Please enter a realistic step count (maximum 150,000).');
        return;
      }
      finalSteps = Math.round(currentNumericSteps);
      finalDistance = derivedDistanceKm;
    } else {
      if (isNaN(currentNumericDistance) || currentNumericDistance <= 0) {
        setErrorMessage(`Please enter a valid distance in ${useImperial ? 'miles' : 'km'} greater than 0.`);
        return;
      }
      const maxDist = useImperial ? 62 : 100;
      if (currentNumericDistance > maxDist) {
        setErrorMessage(`Please enter a realistic walking distance (maximum ${maxDist} ${useImperial ? 'miles' : 'km'}).`);
        return;
      }
      finalDistance = derivedDistanceKm;
      finalSteps = derivedSteps;
    }

    setSaveLoading(true);
    try {
      const saved = await saveDailyWalkingLog(effectiveUserId, dateStr, {
        steps: finalSteps,
        distance_km: finalDistance,
        calories_burned: estimatedCalories,
        input_mode: inputMode,
      });
      setLog(saved);
      setIsEditing(false);
    } catch (err: any) {
      console.error('Failed to save walking activity:', err);
      setErrorMessage('Failed to save walking activity. Please try again.');
    } finally {
      setSaveLoading(false);
    }
  };

  return (
    <div
      className="workout-entry-card"
      style={{
        marginTop: 12,
        flexDirection: 'column',
        alignItems: 'stretch',
        padding: '20px',
        cursor: 'default',
      }}
    >
      {/* ── Header ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div
          className="workout-entry-icon"
          style={{
            backgroundColor: 'var(--fb-accent-soft)',
            border: '1px solid var(--fb-accent-soft-border)',
            color: 'var(--fb-accent-text)',
            flexShrink: 0,
          }}
        >
          {/* Walking / Shoe icon */}
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M13 4v16M17 4v16M21 4H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z" style={{ display: 'none' }} />
            {/* Clean walking icon */}
            <circle cx="13.5" cy="4" r="2" />
            <path d="M6 21l3-7 3 3 3-5 4 4" />
            <path d="M13 13l-2-3-4 2" />
          </svg>
        </div>

        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 className="workout-entry-title" style={{ margin: 0 }}>Daily Walking</h2>
            {log && !isEditing && (
              <button
                type="button"
                onClick={() => {
                  setInputMode(log.input_mode);
                  setStepsInput(log.steps > 0 ? String(log.steps) : '');
                  setDistanceInput(
                    log.distance_km > 0
                      ? String(useImperial ? Number((log.distance_km * KM_TO_MILES).toFixed(2)) : log.distance_km)
                      : ''
                  );
                  setErrorMessage(null);
                  setIsEditing(true);
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--fb-accent-text)',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: '4px 8px',
                  borderRadius: 8,
                }}
              >
                Edit
              </button>
            )}
          </div>
          <p className="workout-entry-desc" style={{ margin: '2px 0 0' }}>
            Record today's steps or distance to account for energy expenditure.
          </p>
        </div>
      </div>

      {loading ? (
        <div style={{ padding: '16px 0', textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>
          Loading activity...
        </div>
      ) : log && !isEditing ? (
        /* ── Saved State Summary View ── */
        <div style={{ marginTop: 16 }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 8,
              backgroundColor: 'var(--fb-surface-2)',
              padding: '12px 14px',
              borderRadius: 14,
              border: '1px solid var(--fb-border)',
              textAlign: 'center',
            }}
          >
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                Steps {log.input_mode === 'steps' ? '(Logged)' : '(Estimated)'}
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)', marginTop: 2 }}>
                {formatNumber(log.steps)}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                Distance {log.input_mode === 'distance' ? '(Logged)' : '(Estimated)'}
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)', marginTop: 2 }}>
                {useImperial ? `${Number((log.distance_km * KM_TO_MILES).toFixed(2))} mi` : `${log.distance_km} km`}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                Estimated Burned
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-accent-text)', marginTop: 2 }}>
                ~{log.calories_burned} kcal
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ── Entry / Edit View ── */
        <div style={{ marginTop: 16 }}>
          {/* Seamless Mode Switcher (Pill segmented control, no clumsy "OR") */}
          <div
            style={{
              display: 'flex',
              backgroundColor: 'var(--fb-surface-subtle)',
              border: '1px solid var(--fb-border)',
              borderRadius: 12,
              padding: 3,
              marginBottom: 14,
            }}
          >
            <button
              type="button"
              onClick={() => setInputMode('steps')}
              style={{
                flex: 1,
                padding: '8px 12px',
                borderRadius: 9,
                border: 'none',
                backgroundColor: inputMode === 'steps' ? 'var(--fb-accent)' : 'transparent',
                color: inputMode === 'steps' ? 'var(--fb-accent-on)' : 'var(--fb-text-secondary)',
                fontSize: 13,
                fontWeight: 650,
                cursor: 'pointer',
                transition: 'all 150ms ease',
              }}
            >
              Steps
            </button>
            <button
              type="button"
              onClick={() => setInputMode('distance')}
              style={{
                flex: 1,
                padding: '8px 12px',
                borderRadius: 9,
                border: 'none',
                backgroundColor: inputMode === 'distance' ? 'var(--fb-accent)' : 'transparent',
                color: inputMode === 'distance' ? 'var(--fb-accent-on)' : 'var(--fb-text-secondary)',
                fontSize: 13,
                fontWeight: 650,
                cursor: 'pointer',
                transition: 'all 150ms ease',
              }}
            >
              Distance
            </button>
          </div>

          {/* Form Input Field */}
          {inputMode === 'steps' ? (
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fb-text)', marginBottom: 6 }}>
                Steps walked
              </label>
              <input
                type="number"
                min="0"
                step="1"
                placeholder="e.g. 7842"
                value={stepsInput}
                onChange={(e) => setStepsInput(e.target.value)}
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 12,
                  border: '1.5px solid var(--fb-border-strong)',
                  padding: '0 14px',
                  fontSize: 15,
                  fontFamily: 'inherit',
                  color: 'var(--fb-text)',
                  backgroundColor: 'var(--fb-input-bg)',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          ) : (
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fb-text)', marginBottom: 6 }}>
                Distance walked ({useImperial ? 'miles' : 'km'})
              </label>
              <input
                type="number"
                min="0"
                step="0.1"
                placeholder={useImperial ? 'e.g. 3.5' : 'e.g. 5.6'}
                value={distanceInput}
                onChange={(e) => setDistanceInput(e.target.value)}
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 12,
                  border: '1.5px solid var(--fb-border-strong)',
                  padding: '0 14px',
                  fontSize: 15,
                  fontFamily: 'inherit',
                  color: 'var(--fb-text)',
                  backgroundColor: 'var(--fb-input-bg)',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          )}

          {/* Real-time Dynamic Estimates */}
          {(currentNumericSteps > 0 || currentNumericDistance > 0) && (
            <div
              style={{
                marginTop: 12,
                padding: '10px 14px',
                backgroundColor: 'var(--fb-surface-2)',
                borderRadius: 12,
                border: '1px solid var(--fb-border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 12,
                color: 'var(--fb-text-secondary)',
              }}
            >
              <span>
                {inputMode === 'steps' ? (
                  <>
                    Estimated distance: <strong style={{ color: 'var(--fb-text)' }}>~{displayDerivedDistance} {useImperial ? 'mi' : 'km'}</strong>
                  </>
                ) : (
                  <>
                    Estimated steps: <strong style={{ color: 'var(--fb-text)' }}>~{formatNumber(derivedSteps)}</strong>
                  </>
                )}
              </span>
              <span>
                Estimated energy burned: <strong style={{ color: 'var(--fb-accent-text)' }}>~{estimatedCalories} kcal</strong>
              </span>
            </div>
          )}

          {errorMessage && (
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--fb-danger-text)', fontWeight: 500 }}>
              {errorMessage}
            </div>
          )}

          {/* Actions */}
          <div style={{ marginTop: 14, display: 'flex', gap: 10 }}>
            <button
              type="button"
              onClick={handleSave}
              disabled={saveLoading}
              style={{
                flex: 1,
                height: 44,
                borderRadius: 12,
                backgroundColor: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                border: 'none',
                fontFamily: 'inherit',
                fontSize: 14,
                fontWeight: 650,
                cursor: saveLoading ? 'default' : 'pointer',
                opacity: saveLoading ? 0.7 : 1,
                transition: 'all 150ms ease',
              }}
            >
              {saveLoading ? 'Saving...' : log ? 'Update Activity' : 'Save Activity'}
            </button>

            {log && (
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                style={{
                  padding: '0 16px',
                  height: 44,
                  borderRadius: 12,
                  backgroundColor: 'var(--fb-surface-subtle)',
                  border: '1px solid var(--fb-border)',
                  color: 'var(--fb-text-secondary)',
                  fontFamily: 'inherit',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

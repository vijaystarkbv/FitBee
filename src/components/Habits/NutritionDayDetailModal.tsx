import React, { useEffect, useState } from 'react';
import { NutritionLog, MealEntry, DailyWalkingLog, Profile } from '../../types/database.types';
import { UserNutritionTargets, fetchMealEntriesForLog } from '../../services/nutritionHistoryService';
import { getDailyWalkingLog } from '../../services/walkingService';
import { formatNumber } from '../../utils/formatters';
import { PortalModal } from '../common/PortalModal';

interface NutritionDayDetailModalProps {
  date: Date;
  dateStr: string;
  log: NutritionLog | null;
  targets: UserNutritionTargets;
  profile?: Profile | null;
  userId?: string;
  onClose: () => void;
}

export const NutritionDayDetailModal: React.FC<NutritionDayDetailModalProps> = ({
  date,
  dateStr,
  log,
  targets,
  profile,
  userId,
  onClose,
}) => {
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [loadingMeals, setLoadingMeals] = useState<boolean>(false);
  const [walkingLog, setWalkingLog] = useState<DailyWalkingLog | null>(null);
  const [loadingWalking, setLoadingWalking] = useState<boolean>(false);

  const formattedDate = date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const formattedShortDate = date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
  });

  // Check if log actually has meals or calories
  const hasRealLog = Boolean(
    log &&
      ((log.total_calories || 0) > 0 ||
        (log.total_protein || 0) > 0 ||
        (log.total_carbs || 0) > 0 ||
        (log.total_fat || 0) > 0)
  );

  useEffect(() => {
    if (log?.id && hasRealLog) {
      setLoadingMeals(true);
      fetchMealEntriesForLog(log.id)
        .then((data) => setMeals(data))
        .catch((err) => console.error('Failed to load meal details:', err))
        .finally(() => setLoadingMeals(false));
    }
  }, [log?.id, hasRealLog]);

  // Load date-specific walking activity
  useEffect(() => {
    const effectiveUid = userId || log?.user_id;
    if (effectiveUid && dateStr) {
      setLoadingWalking(true);
      getDailyWalkingLog(effectiveUid, dateStr)
        .then((data) => setWalkingLog(data))
        .catch((err) => console.error('Failed to load walking activity in history modal:', err))
        .finally(() => setLoadingWalking(false));
    } else {
      setWalkingLog(null);
    }
  }, [userId, log?.user_id, dateStr]);

  const calories = log?.total_calories || 0;
  const protein = log?.total_protein || 0;
  const carbs = log?.total_carbs || 0;
  const fat = log?.total_fat || 0;

  const calGoal = targets.calories;
  const pGoal = targets.protein;
  const cGoal = targets.carbs;
  const fGoal = targets.fat;
  const useImperial = profile?.weight_unit === 'lbs';

  return (
    <PortalModal
      isOpen={true}
      onClose={onClose}
      ariaLabel={`Nutrition details for ${formattedDate}`}
      zIndex={1250}
      align="center"
    >
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          border: '1px solid var(--fb-border)',
          borderRadius: 20,
          maxWidth: 480,
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: 24,
          boxShadow: 'var(--fb-shadow-lg)',
          fontFamily: "'Inter', system-ui, sans-serif",
          animation: 'scaleIn 200ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Title and Close Button */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            marginBottom: 20,
          }}
        >
          <div>
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                textTransform: 'uppercase',
                color: 'var(--fb-accent-text)',
                letterSpacing: '0.05em',
              }}
            >
              Daily Nutrition Log
            </span>
            <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: '4px 0 0' }}>
              {formattedDate}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              width: 36,
              height: 36,
              borderRadius: '50%',
              border: '1px solid var(--fb-border)',
              backgroundColor: 'var(--fb-surface-2)',
              color: 'var(--fb-text-secondary)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 16,
              fontWeight: 600,
              transition: 'background 150ms ease',
            }}
            aria-label="Close nutrition details"
          >
            ✕
          </button>
        </div>

        {/* Content: Either detailed macros or clean empty state */}
        {!hasRealLog ? (
          <div
            style={{
              padding: '36px 20px',
              textAlign: 'center',
              backgroundColor: 'var(--fb-surface-2)',
              borderRadius: 16,
              border: '1px dashed var(--fb-border-strong)',
              margin: '12px 0 6px',
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                backgroundColor: 'var(--fb-surface-subtle)',
                color: 'var(--fb-text-muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 14px',
                fontSize: 22,
              }}
            >
              🍽️
            </div>
            <h3 style={{ fontSize: 16, fontWeight: 650, color: 'var(--fb-text)', margin: 0 }}>
              No meals were logged on {formattedShortDate}
            </h3>
            <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '6px 0 0', lineHeight: 1.5 }}>
              There are no nutrition entries recorded for this day.
            </p>
          </div>
        ) : (
          <div>
            {/* Calories Card */}
            <div
              style={{
                backgroundColor: 'var(--fb-surface-2)',
                borderRadius: 16,
                padding: '16px 18px',
                border: '1px solid var(--fb-border)',
                marginBottom: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)' }}>Calories</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-accent-text)' }}>
                  {calories.toLocaleString()}
                  {calGoal > 0 ? (
                    <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fb-text-secondary)' }}>
                      {' '}/ {calGoal.toLocaleString()} kcal
                    </span>
                  ) : (
                    <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fb-text-secondary)' }}> kcal</span>
                  )}
                </span>
              </div>
              {calGoal > 0 && (
                <div style={{ height: 8, borderRadius: 4, backgroundColor: 'var(--fb-surface-subtle)', overflow: 'hidden' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.min(100, Math.round((calories / calGoal) * 100))}%`,
                      backgroundColor: 'var(--fb-macro-cal)',
                      borderRadius: 4,
                    }}
                  />
                </div>
              )}
            </div>

            {/* Macro Breakdown */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 10,
                marginBottom: 20,
              }}
            >
              {/* Protein */}
              <div
                style={{
                  backgroundColor: 'var(--fb-surface-2)',
                  borderRadius: 14,
                  padding: '12px 10px',
                  border: '1px solid var(--fb-border)',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 2 }}>Protein</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>{protein}g</div>
                {pGoal > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--fb-macro-protein)', fontWeight: 600, marginTop: 2 }}>
                    Goal: {pGoal}g
                  </div>
                )}
              </div>

              {/* Carbs */}
              <div
                style={{
                  backgroundColor: 'var(--fb-surface-2)',
                  borderRadius: 14,
                  padding: '12px 10px',
                  border: '1px solid var(--fb-border)',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 2 }}>Carbs</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>{carbs}g</div>
                {cGoal > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--fb-macro-carbs)', fontWeight: 600, marginTop: 2 }}>
                    Goal: {cGoal}g
                  </div>
                )}
              </div>

              {/* Fat */}
              <div
                style={{
                  backgroundColor: 'var(--fb-surface-2)',
                  borderRadius: 14,
                  padding: '12px 10px',
                  border: '1px solid var(--fb-border)',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 2 }}>Fat</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>{fat}g</div>
                {fGoal > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--fb-macro-fat)', fontWeight: 600, marginTop: 2 }}>
                    Goal: {fGoal}g
                  </div>
                )}
              </div>
            </div>

            {/* Logged Meals Breakdown */}
            <div>
              <h4 style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 10px' }}>
                Meals Logged
              </h4>

              {loadingMeals ? (
                <div style={{ padding: 16, textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>
                  Loading logged meals...
                </div>
              ) : meals.length === 0 ? (
                <div style={{ padding: '12px 14px', backgroundColor: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, fontSize: 13, color: 'var(--fb-text-secondary)' }}>
                  No meal entries breakdown stored for this log.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {meals.map((meal) => (
                    <div
                      key={meal.id}
                      style={{
                        padding: '12px 14px',
                        backgroundColor: 'var(--fb-surface-2)',
                        borderRadius: 12,
                        border: '1px solid var(--fb-border)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <span style={{ fontSize: 14, fontWeight: 650, color: 'var(--fb-text)' }}>
                          {meal.raw_text || 'Meal Entry'}
                        </span>
                        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-accent-text)' }}>
                          {meal.calories} kcal
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--fb-text-secondary)', display: 'flex', gap: 10 }}>
                        <span>P: {meal.protein}g</span>
                        <span>C: {meal.carbs}g</span>
                        <span>F: {meal.fat}g</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Walking Activity Section ── */}
        <div style={{ marginTop: 20 }}>
          <h4 style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 10px' }}>
            Walking Activity
          </h4>

          {loadingWalking ? (
            <div style={{ padding: '14px', textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 13 }}>
              Loading walking activity...
            </div>
          ) : walkingLog ? (
            <div
              style={{
                backgroundColor: 'var(--fb-surface-2)',
                borderRadius: 14,
                padding: '14px 16px',
                border: '1px solid var(--fb-border)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Steps</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {formatNumber(walkingLog.steps)}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Distance</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {useImperial
                    ? `${Number((walkingLog.distance_km * 0.621371).toFixed(2))} mi`
                    : `${walkingLog.distance_km} km`}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>Estimated calories burned</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-accent-text)' }}>
                  ~{walkingLog.calories_burned} kcal
                </span>
              </div>
            </div>
          ) : (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: 'var(--fb-surface-2)',
                borderRadius: 12,
                fontSize: 13,
                color: 'var(--fb-text-secondary)',
                border: '1px solid var(--fb-border)',
              }}
            >
              No walking activity logged.
            </div>
          )}
        </div>

        {/* Dismiss Button */}
        <div style={{ marginTop: 20 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              width: '100%',
              height: 46,
              borderRadius: 14,
              backgroundColor: 'var(--fb-surface-subtle)',
              color: 'var(--fb-text)',
              border: '1px solid var(--fb-border)',
              fontFamily: 'inherit',
              fontSize: 14,
              fontWeight: 650,
              cursor: 'pointer',
              transition: 'background 150ms ease',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </PortalModal>
  );
};

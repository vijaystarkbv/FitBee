import React, { useState, useEffect, useCallback } from 'react';
import { MealInput } from './MealInput';
import { MealReviewCard, EditableMacros } from './MealReviewCard';
import { MealHistoryList } from './MealHistoryList';
import { getRecentMealEntries } from '../../services/nutritionService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { Profile, NutritionLog, MealEntry, ParsedFoodItem } from '../../types/database.types';
import './nutrition.css';

interface MealLogPageProps {
  profile: Profile;
  todayNutrition: NutritionLog | null;
  todayMeals: MealEntry[];
  onSaveMeal: (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: EditableMacros
  ) => Promise<MealEntry>;
  onBackToHome: () => void;
  onNavigateWalking?: () => void;
}

function syncFoodBreakdownToTotals(
  foods: ParsedFoodItem[],
  initialTotals: EditableMacros,
  adjusted: EditableMacros
): ParsedFoodItem[] {
  if (!foods || foods.length === 0) {
    return [
      {
        name: 'Custom Meal',
        quantity: '1 serving',
        calories: adjusted.calories,
        protein: adjusted.protein,
        carbs: adjusted.carbs,
        fat: adjusted.fat,
      },
    ];
  }

  if (foods.length === 1) {
    return [
      {
        ...foods[0],
        calories: adjusted.calories,
        protein: adjusted.protein,
        carbs: adjusted.carbs,
        fat: adjusted.fat,
      },
    ];
  }

  const scaleField = (val: number, origTotal: number, newTotal: number) =>
    origTotal > 0 ? Math.max(0, Math.round((val / origTotal) * newTotal)) : 0;

  return foods.map((item) => ({
    ...item,
    calories: scaleField(item.calories, initialTotals.calories, adjusted.calories),
    protein: scaleField(item.protein, initialTotals.protein, adjusted.protein),
    carbs: scaleField(item.carbs, initialTotals.carbs, adjusted.carbs),
    fat: scaleField(item.fat, initialTotals.fat, adjusted.fat),
  }));
}

export const MealLogPage: React.FC<MealLogPageProps> = ({
  profile,
  todayNutrition,
  todayMeals,
  onSaveMeal,
  onBackToHome,
  onNavigateWalking,
}) => {
  const [parsedMealState, setParsedMealState] = useState<{
    rawText: string;
    foods: ParsedFoodItem[];
    initialTotals: EditableMacros;
  } | null>(null);

  const [recentMeals, setRecentMeals] = useState<MealEntry[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadRecent = useCallback(async () => {
    if (!profile.id) return;
    const recent = await getRecentMealEntries(profile.id, 6);
    setRecentMeals(recent);
  }, [profile.id]);

  useEffect(() => {
    loadRecent();

    const handleSync = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      loadRecent();
    };
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, [loadRecent]);

  // Called when user parses text, enters manually, or taps Quick Re-Log
  const handleMealParsed = (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: EditableMacros
  ) => {
    setParsedMealState({ rawText, foods, initialTotals: totals });
    setIsSaved(false);
    setSaveError(null);
  };

  const handleQuickRelog = (meal: MealEntry) => {
    const foods: ParsedFoodItem[] =
      Array.isArray(meal.parsed_breakdown) && meal.parsed_breakdown.length > 0
        ? meal.parsed_breakdown
        : [
          {
            name: meal.raw_text || 'Saved Meal',
            quantity: '1 serving',
            calories: Number(meal.calories) || 0,
            protein: Number(meal.protein) || 0,
            carbs: Number(meal.carbs) || 0,
            fat: Number(meal.fat) || 0,
          },
        ];

    handleMealParsed(meal.raw_text || 'Quick Re-Log Meal', foods, {
      calories: Number(meal.calories) || 0,
      protein: Number(meal.protein) || 0,
      carbs: Number(meal.carbs) || 0,
      fat: Number(meal.fat) || 0,
    });
  };

  const handleDiscardMeal = () => {
    setParsedMealState(null);
    setIsSaved(false);
    setSaveError(null);
  };

  // Called when user clicks Save Meal on the Review Card
  const handleSaveMealClick = async (adjustedMacros: EditableMacros) => {
    if (!parsedMealState || isSaved || isSaving) return;

    setIsSaving(true);
    setSaveError(null);
    try {
      const syncedFoods = syncFoodBreakdownToTotals(
        parsedMealState.foods,
        parsedMealState.initialTotals,
        adjustedMacros
      );
      await onSaveMeal(
        parsedMealState.rawText,
        syncedFoods,
        adjustedMacros
      );
      setIsSaved(true);
      loadRecent();
    } catch (err: any) {
      console.error('Error saving meal:', err);
      setSaveError(err?.message || 'Failed to save meal. Please check connection and try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="nut-container fitbee-page-enter">
      {/* ── Header ── */}
      <div className="nut-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <button type="button" className="nut-back-btn" style={{ marginBottom: 0 }} onClick={onBackToHome}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Back
          </button>

          {onNavigateWalking && (
            <button
              type="button"
              onClick={onNavigateWalking}
              style={{
                backgroundColor: 'var(--fb-accent-soft)',
                color: 'var(--fb-accent-text)',
                border: '1px solid var(--fb-accent-soft-border)',
                borderRadius: 999,
                padding: '6px 14px',
                fontSize: 12.5,
                fontWeight: 650,
                cursor: 'pointer',
              }}
            >
              Daily Walking Burn →
            </button>
          )}
        </div>
        <h1 className="nut-title">Log Your Meal</h1>
        <p className="nut-subtitle">
          Describe your meal, enter macros manually, or quickly re-log a recent meal.
        </p>
      </div>

      {/* ── Responsive Desktop 2-Column Layout ── */}
      <div className="nut-desktop-grid">
        {/* Left Column: Meal Input + Error + Review Card */}
        <div>
          {/* ── Meal Input Card ── */}
          <div className="nut-card" style={{ marginBottom: 20 }}>
            <h3 className="nut-card-title">+ Log Meal</h3>
            <p className="nut-card-subtitle">
              Choose AI natural language or direct manual macros
            </p>
            <MealInput
              onMealParsed={handleMealParsed}
              isExternalSaved={isSaved}
            />
          </div>

          {/* ── Save Error Banner ── */}
          {saveError && (
            <div style={{
              background: 'var(--fb-danger-soft)',
              border: '1px solid var(--fb-danger-border)',
              borderRadius: 12,
              padding: '12px 16px',
              marginBottom: 16,
              color: 'var(--fb-danger-text)',
              fontSize: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontFamily: "'Inter', sans-serif",
            }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <div style={{ flex: 1 }}>
                <strong>Save Error:</strong> {saveError}
              </div>
            </div>
          )}

          {/* ── Editable Nutrition Review Card ── */}
          {parsedMealState && (
            <div style={{ marginBottom: 20 }}>
              <MealReviewCard
                mealTitle={parsedMealState.rawText}
                initialMacros={parsedMealState.initialTotals}
                onSave={handleSaveMealClick}
                onDiscard={handleDiscardMeal}
                isSaving={isSaving}
                isSaved={isSaved}
              />
            </div>
          )}
        </div>

        {/* Right Column: Today's Summary + Quick Re-Log + Today's Saved Meals */}
        <div>
          {/* ── Daily Summary Card ── */}
          <div className="nut-card" style={{ marginBottom: 20 }}>
            <h3 className="nut-card-title">Today's Nutrition Summary</h3>
            <p className="nut-card-subtitle">Live daily intake progress</p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, textAlign: 'center' }}>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {todayNutrition?.total_calories || 0}
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-text-muted)', fontWeight: 500, marginTop: 2 }}>
                  / {profile.target_calories || 2000} kcal
                </div>
              </div>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {todayNutrition?.total_protein || 0}g
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-macro-protein)', fontWeight: 600, marginTop: 2 }}>
                  / {profile.target_protein || 120}g P
                </div>
              </div>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {todayNutrition?.total_carbs || 0}g
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-macro-carbs)', fontWeight: 600, marginTop: 2 }}>
                  / {profile.target_carbs || 250}g C
                </div>
              </div>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {todayNutrition?.total_fat || 0}g
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-macro-fat)', fontWeight: 600, marginTop: 2 }}>
                  / {profile.target_fat || 55}g F
                </div>
              </div>
            </div>
          </div>

          {/* ── Quick Re-Log Recent Meals ── */}
          {recentMeals.length > 0 && (
            <div className="nut-card" style={{ marginBottom: 20, padding: '18px 20px' }}>
              <h3 className="nut-card-title" style={{ marginBottom: 4 }}>Quick Re-Log</h3>
              <p className="nut-card-subtitle" style={{ marginBottom: 12 }}>
                Tap a recent meal to pre-fill and review
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {recentMeals.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleQuickRelog(m)}
                    style={{
                      backgroundColor: 'var(--fb-surface-2)',
                      border: '1px solid var(--fb-border)',
                      borderRadius: 12,
                      padding: '7px 11px',
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--fb-text)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      maxWidth: '100%',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>
                      {m.raw_text}
                    </span>
                    <span style={{ color: 'var(--fb-accent-text)', fontWeight: 700, flexShrink: 0 }}>
                      {m.calories} kcal
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── Meal History List (Read-Only Saved Meals) ── */}
          <MealHistoryList meals={todayMeals} />
        </div>
      </div>
    </div>
  );
};

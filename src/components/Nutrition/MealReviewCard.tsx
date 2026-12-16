import React, { useState, useEffect } from 'react';
import './nutrition.css';

export interface EditableMacros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

interface MealReviewCardProps {
  mealTitle?: string;
  initialMacros: EditableMacros;
  onSave: (adjustedMacros: EditableMacros) => Promise<void>;
  onDiscard?: () => void;
  isSaving: boolean;
  isSaved: boolean;
}

export const MealReviewCard: React.FC<MealReviewCardProps> = ({
  mealTitle,
  initialMacros,
  onSave,
  onDiscard,
  isSaving,
  isSaved,
}) => {
  const [macros, setMacros] = useState<EditableMacros>(initialMacros);
  const [autoSyncCalories, setAutoSyncCalories] = useState<boolean>(true);

  // Sync state if initialMacros change (e.g., brand new Gemini analysis / quick re-log)
  useEffect(() => {
    setMacros(initialMacros);
    setAutoSyncCalories(true);
  }, [initialMacros]);

  const computeCalories = (p: number, c: number, f: number) => Math.max(0, Math.round(p * 4 + c * 4 + f * 9));

  const updateMacroValue = (key: keyof EditableMacros, nextVal: number) => {
    if (isSaved) return;
    const cleanVal = Math.max(0, Math.round(isNaN(nextVal) ? 0 : nextVal));
    if (key === 'calories') {
      setAutoSyncCalories(false);
      setMacros((prev) => ({ ...prev, calories: cleanVal }));
      return;
    }

    setMacros((prev) => {
      const next = { ...prev, [key]: cleanVal };
      if (autoSyncCalories) {
        next.calories = computeCalories(next.protein, next.carbs, next.fat);
      }
      return next;
    });
  };

  const adjustMacro = (key: keyof EditableMacros, delta: number) => {
    if (isSaved) return;
    updateMacroValue(key, macros[key] + delta);
  };

  const handleSaveClick = () => {
    if (isSaved || isSaving) return;
    onSave(macros);
  };

  const numInputStyle: React.CSSProperties = {
    width: 64,
    textAlign: 'center',
    border: '1px solid var(--fb-border-strong)',
    borderRadius: 8,
    padding: '4px 6px',
    fontSize: 15,
    fontWeight: 700,
    color: 'var(--fb-text)',
    backgroundColor: isSaved ? 'var(--fb-surface-subtle)' : 'var(--fb-input-bg)',
    fontFamily: 'inherit',
  };

  return (
    <div className="nut-card nut-animate-entrance">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div>
          <h3 className="nut-card-title">Nutrition Review</h3>
          <p className="nut-card-subtitle" style={{ marginBottom: 14 }}>
            {mealTitle ? `"${mealTitle}" — ` : ''}Edit values or adjust macros before saving.
          </p>
        </div>
        {onDiscard && !isSaved && (
          <button
            type="button"
            onClick={onDiscard}
            disabled={isSaving}
            style={{
              background: 'none',
              border: '1px solid var(--fb-border-strong)',
              borderRadius: 10,
              padding: '5px 10px',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--fb-text-secondary)',
              cursor: isSaving ? 'not-allowed' : 'pointer',
              flexShrink: 0,
            }}
          >
            Discard
          </button>
        )}
      </div>

      {/* ── Nutrient Rows ── */}
      <div className="nut-review-grid">
        {/* Calories */}
        <div className="nut-review-row">
          <div className="nut-review-label-container">
            <span className="nut-review-label">Calories</span>
            <span className="nut-review-unit">kcal</span>
          </div>
          <div className="nut-stepper">
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('calories', -10)}
              disabled={isSaved || macros.calories <= 0}
              aria-label="Decrease Calories"
            >
              -
            </button>
            <input
              type="number"
              min="0"
              aria-label="Calories kcal"
              value={macros.calories}
              disabled={isSaved}
              onChange={(e) => updateMacroValue('calories', parseFloat(e.target.value))}
              style={numInputStyle}
            />
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('calories', 10)}
              disabled={isSaved}
              aria-label="Increase Calories"
            >
              +
            </button>
          </div>
        </div>

        {/* Protein */}
        <div className="nut-review-row">
          <div className="nut-review-label-container">
            <span className="nut-review-label">Protein</span>
            <span className="nut-review-unit">grams (g)</span>
          </div>
          <div className="nut-stepper">
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('protein', -1)}
              disabled={isSaved || macros.protein <= 0}
              aria-label="Decrease Protein"
            >
              -
            </button>
            <input
              type="number"
              min="0"
              aria-label="Protein grams"
              value={macros.protein}
              disabled={isSaved}
              onChange={(e) => updateMacroValue('protein', parseFloat(e.target.value))}
              style={numInputStyle}
            />
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('protein', 1)}
              disabled={isSaved}
              aria-label="Increase Protein"
            >
              +
            </button>
          </div>
        </div>

        {/* Carbohydrates */}
        <div className="nut-review-row">
          <div className="nut-review-label-container">
            <span className="nut-review-label">Carbohydrates</span>
            <span className="nut-review-unit">grams (g)</span>
          </div>
          <div className="nut-stepper">
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('carbs', -1)}
              disabled={isSaved || macros.carbs <= 0}
              aria-label="Decrease Carbs"
            >
              -
            </button>
            <input
              type="number"
              min="0"
              aria-label="Carbohydrates grams"
              value={macros.carbs}
              disabled={isSaved}
              onChange={(e) => updateMacroValue('carbs', parseFloat(e.target.value))}
              style={numInputStyle}
            />
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('carbs', 1)}
              disabled={isSaved}
              aria-label="Increase Carbs"
            >
              +
            </button>
          </div>
        </div>

        {/* Fat */}
        <div className="nut-review-row">
          <div className="nut-review-label-container">
            <span className="nut-review-label">Fat</span>
            <span className="nut-review-unit">grams (g)</span>
          </div>
          <div className="nut-stepper">
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('fat', -1)}
              disabled={isSaved || macros.fat <= 0}
              aria-label="Decrease Fat"
            >
              -
            </button>
            <input
              type="number"
              min="0"
              aria-label="Fat grams"
              value={macros.fat}
              disabled={isSaved}
              onChange={(e) => updateMacroValue('fat', parseFloat(e.target.value))}
              style={numInputStyle}
            />
            <button
              type="button"
              className="nut-stepper-btn"
              onClick={() => adjustMacro('fat', 1)}
              disabled={isSaved}
              aria-label="Increase Fat"
            >
              +
            </button>
          </div>
        </div>
      </div>

      {/* Auto-sync Calories Toggle */}
      {!isSaved && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '12px 0 16px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--fb-text-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoSyncCalories}
              onChange={(e) => {
                const checked = e.target.checked;
                setAutoSyncCalories(checked);
                if (checked) {
                  setMacros((prev) => ({
                    ...prev,
                    calories: computeCalories(prev.protein, prev.carbs, prev.fat),
                  }));
                }
              }}
            />
            <span>Auto-sync calories (4P + 4C + 9F)</span>
          </label>
          <span style={{ fontSize: 11.5, color: 'var(--fb-text-muted)', fontWeight: 500 }}>
            Macro sum: {computeCalories(macros.protein, macros.carbs, macros.fat)} kcal
          </span>
        </div>
      )}

      {/* ── Save & Discard Buttons ── */}
      <div style={{ display: 'flex', gap: 10 }}>
        {onDiscard && !isSaved && (
          <button
            type="button"
            onClick={onDiscard}
            disabled={isSaving}
            style={{
              flex: 1,
              height: 50,
              borderRadius: 14,
              border: '1px solid var(--fb-border-strong)',
              backgroundColor: 'var(--fb-surface-2)',
              color: 'var(--fb-text-secondary)',
              fontSize: 14,
              fontWeight: 600,
              cursor: isSaving ? 'not-allowed' : 'pointer',
            }}
          >
            Discard
          </button>
        )}
        <button
          type="button"
          className={`nut-save-btn${isSaved ? ' saved' : ''}`}
          onClick={handleSaveClick}
          disabled={isSaved || isSaving}
          style={{ flex: 2, marginTop: 0 }}
        >
          {isSaved ? (
            <span className="nut-save-check">Saved ✓</span>
          ) : isSaving ? (
            'Saving Meal...'
          ) : (
            'Save Meal'
          )}
        </button>
      </div>
    </div>
  );
};

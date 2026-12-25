import React, { useState, useEffect } from 'react';
import { ParsedFoodItem } from '../../types/database.types';
import './nutrition.css';

export interface EditableMacros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

interface MealReviewCardProps {
  mealTitle?: string;
  initialFoods?: ParsedFoodItem[];
  initialMacros: EditableMacros;
  onSave: (adjustedMacros: EditableMacros, updatedTitle?: string, updatedFoods?: ParsedFoodItem[]) => Promise<void>;
  onDiscard?: () => void;
  isSaving: boolean;
  isSaved: boolean;
  saveButtonLabel?: string;
  cardTitle?: string;
  editMode?: boolean;
}

const PORTION_MULTIPLIERS = [0.5, 1, 1.5, 2];

function sumFoods(foods: ParsedFoodItem[]): EditableMacros {
  return foods.reduce(
    (acc, item) => ({
      calories: acc.calories + (Math.max(0, Math.round(Number(item.calories) || 0))),
      protein: acc.protein + (Math.max(0, Math.round(Number(item.protein) || 0))),
      carbs: acc.carbs + (Math.max(0, Math.round(Number(item.carbs) || 0))),
      fat: acc.fat + (Math.max(0, Math.round(Number(item.fat) || 0))),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );
}

function scaleFood(base: ParsedFoodItem, factor: number): ParsedFoodItem {
  return {
    ...base,
    calories: Math.max(0, Math.round((Number(base.calories) || 0) * factor)),
    protein: Math.max(0, Math.round((Number(base.protein) || 0) * factor)),
    carbs: Math.max(0, Math.round((Number(base.carbs) || 0) * factor)),
    fat: Math.max(0, Math.round((Number(base.fat) || 0) * factor)),
  };
}

export const MealReviewCard: React.FC<MealReviewCardProps> = ({
  mealTitle,
  initialFoods,
  initialMacros,
  onSave,
  onDiscard,
  isSaving,
  isSaved,
  saveButtonLabel,
  cardTitle,
  editMode = false,
}) => {
  const [title, setTitle] = useState<string>(mealTitle || '');
  const [macros, setMacros] = useState<EditableMacros>(initialMacros);
  const [foods, setFoods] = useState<ParsedFoodItem[]>(() =>
    Array.isArray(initialFoods) ? initialFoods.map((f) => ({ ...f })) : []
  );
  const [baseFoods, setBaseFoods] = useState<ParsedFoodItem[]>(() =>
    Array.isArray(initialFoods) ? initialFoods.map((f) => ({ ...f })) : []
  );
  const [multipliers, setMultipliers] = useState<number[]>(() =>
    Array.isArray(initialFoods) ? initialFoods.map(() => 1) : []
  );
  const [showItems, setShowItems] = useState<boolean>(editMode && Array.isArray(initialFoods) && initialFoods.length > 0);
  const [autoSyncCalories, setAutoSyncCalories] = useState<boolean>(true);
  const [foodsEdited, setFoodsEdited] = useState<boolean>(false);

  // Sync state if initialMacros / initialFoods change (brand new parse, quick re-log, or edit selection)
  useEffect(() => {
    setTitle(mealTitle || '');
    setMacros(initialMacros);
    const cloned = Array.isArray(initialFoods) ? initialFoods.map((f) => ({ ...f })) : [];
    setFoods(cloned);
    setBaseFoods(cloned.map((f) => ({ ...f })));
    setMultipliers(cloned.map(() => 1));
    setShowItems(editMode && cloned.length > 0);
    setAutoSyncCalories(true);
    setFoodsEdited(false);
  }, [initialMacros, initialFoods, mealTitle, editMode]);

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

  const handleMultiplier = (idx: number, factor: number) => {
    if (isSaved) return;
    const base = baseFoods[idx];
    if (!base) return;
    const nextFoods = foods.map((item, i) => (i === idx ? scaleFood(base, factor) : item));
    const nextMults = multipliers.map((m, i) => (i === idx ? factor : m));
    setFoods(nextFoods);
    setMultipliers(nextMults);
    setMacros(sumFoods(nextFoods));
    setFoodsEdited(true);
  };

  const handleItemFieldChange = (
    idx: number,
    field: keyof ParsedFoodItem,
    rawVal: string
  ) => {
    if (isSaved) return;
    const nextFoods = foods.map((item, i) => {
      if (i !== idx) return item;
      if (field === 'name' || field === 'quantity') {
        return { ...item, [field]: rawVal };
      }
      const n = Math.max(0, Math.round(Number(rawVal) || 0));
      return { ...item, [field]: n };
    });
    const nextBase = baseFoods.map((b, i) => (i === idx ? { ...nextFoods[i] } : b));
    const nextMults = multipliers.map((m, i) => (i === idx ? 1 : m));
    setFoods(nextFoods);
    setBaseFoods(nextBase);
    setMultipliers(nextMults);
    if (field === 'calories' || field === 'protein' || field === 'carbs' || field === 'fat') {
      setMacros(sumFoods(nextFoods));
    }
    setFoodsEdited(true);
  };

  const handleRemoveItem = (idx: number) => {
    if (isSaved) return;
    const nextFoods = foods.filter((_, i) => i !== idx);
    setFoods(nextFoods);
    setBaseFoods((prev) => prev.filter((_, i) => i !== idx));
    setMultipliers((prev) => prev.filter((_, i) => i !== idx));
    if (nextFoods.length > 0) {
      setMacros(sumFoods(nextFoods));
    }
    setFoodsEdited(true);
  };

  const handleAddItem = () => {
    if (isSaved) return;
    const blank: ParsedFoodItem = {
      name: 'Extra item',
      quantity: '1 serving',
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
    };
    setFoods((prev) => [...prev, blank]);
    setBaseFoods((prev) => [...prev, { ...blank }]);
    setMultipliers((prev) => [...prev, 1]);
    setShowItems(true);
    setFoodsEdited(true);
  };

  const handleSaveClick = () => {
    if (isSaved || isSaving) return;
    const cleanedTitle = title.trim() || mealTitle || 'Logged Meal';
    onSave(macros, cleanedTitle, foodsEdited ? foods : undefined);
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
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 className="nut-card-title">{cardTitle || (editMode ? 'Edit Meal' : 'Nutrition Review')}</h3>
          <p className="nut-card-subtitle" style={{ marginBottom: 10 }}>
            Edit the meal name, adjust items, or tweak total macros before saving.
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
            {editMode ? 'Cancel' : 'Discard'}
          </button>
        )}
      </div>

      {/* Editable Meal Title */}
      <div style={{ marginBottom: 14 }}>
        <label htmlFor="meal-review-title" className="nut-inline-label">Meal name</label>
        <input
          id="meal-review-title"
          type="text"
          className="nut-title-input"
          value={title}
          disabled={isSaved}
          placeholder="e.g., Chicken rice bowl"
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      {/* Collapsible Food Items Breakdown Editor */}
      {foods.length > 0 && (
        <div className="nut-items-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="nut-link-btn"
              onClick={() => setShowItems((v) => !v)}
            >
              {showItems ? 'Hide food items' : `Adjust food items (${foods.length})`}
            </button>
            {showItems && !isSaved && (
              <button type="button" className="nut-link-btn" onClick={handleAddItem}>
                + Add item
              </button>
            )}
          </div>

          {showItems && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
              {foods.map((item, idx) => (
                <div key={item.id || `fi-${idx}`} className="nut-item-row">
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="text"
                      className="nut-item-text-input"
                      style={{ flex: 1.5 }}
                      value={item.name}
                      disabled={isSaved}
                      aria-label="Food item name"
                      onChange={(e) => handleItemFieldChange(idx, 'name', e.target.value)}
                    />
                    <input
                      type="text"
                      className="nut-item-text-input"
                      style={{ flex: 1 }}
                      value={item.quantity}
                      disabled={isSaved}
                      aria-label="Food item quantity"
                      onChange={(e) => handleItemFieldChange(idx, 'quantity', e.target.value)}
                    />
                    {!isSaved && (
                      <button
                        type="button"
                        className="nut-item-remove-btn"
                        aria-label={`Remove ${item.name}`}
                        onClick={() => handleRemoveItem(idx)}
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      {PORTION_MULTIPLIERS.map((mult) => (
                        <button
                          key={mult}
                          type="button"
                          disabled={isSaved}
                          className={`nut-mult-pill ${multipliers[idx] === mult ? 'is-active' : ''}`}
                          onClick={() => handleMultiplier(idx, mult)}
                        >
                          {mult}×
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 11, color: 'var(--fb-text-secondary)' }}>
                      <input
                        type="number"
                        min="0"
                        className="nut-item-num-input"
                        value={item.calories}
                        disabled={isSaved}
                        aria-label="Item calories"
                        onChange={(e) => handleItemFieldChange(idx, 'calories', e.target.value)}
                      />
                      <span>kcal</span>
                      <input
                        type="number"
                        min="0"
                        className="nut-item-num-input"
                        style={{ width: 42 }}
                        value={item.protein}
                        disabled={isSaved}
                        aria-label="Item protein"
                        onChange={(e) => handleItemFieldChange(idx, 'protein', e.target.value)}
                      />
                      <span>P</span>
                      <input
                        type="number"
                        min="0"
                        className="nut-item-num-input"
                        style={{ width: 42 }}
                        value={item.carbs}
                        disabled={isSaved}
                        aria-label="Item carbs"
                        onChange={(e) => handleItemFieldChange(idx, 'carbs', e.target.value)}
                      />
                      <span>C</span>
                      <input
                        type="number"
                        min="0"
                        className="nut-item-num-input"
                        style={{ width: 42 }}
                        value={item.fat}
                        disabled={isSaved}
                        aria-label="Item fat"
                        onChange={(e) => handleItemFieldChange(idx, 'fat', e.target.value)}
                      />
                      <span>F</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '12px 0 16px', flexWrap: 'wrap', gap: 6 }}>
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
            {editMode ? 'Cancel' : 'Discard'}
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
            saveButtonLabel || (editMode ? 'Save Changes' : 'Save Meal')
          )}
        </button>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { MealEntry } from '../../types/database.types';
import { normalizeMealKey } from '../../services/nutritionService';
import { formatDateKey } from '../../services/streakService';
import { MealDateCalendarPicker } from './MealDateCalendarPicker';
import './nutrition.css';

interface MealHistoryListProps {
  meals: MealEntry[];
  userId?: string;
  title?: string;
  selectedDateStr: string;
  todayStr: string;
  yesterdayStr: string;
  pinnedKeys: Set<string>;
  onAddMeal?: () => void;
  addMealLabel?: string;
  onEditMeal?: (meal: MealEntry) => void;
  onDeleteMeal?: (meal: MealEntry) => void;
  onMoveMeal?: (meal: MealEntry, targetDateStr: string) => void;
  onTogglePin?: (meal: MealEntry, isPinned: boolean) => void;
  onLogAgainToday?: (meal: MealEntry) => void;
}

function formatMealTimestamp(isoString: string, selectedDateStr: string): string {
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return '';
    if (formatDateKey(dt) !== selectedDateStr) {
      return 'Logged retroactively';
    }
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const MealHistoryList: React.FC<MealHistoryListProps> = ({
  meals,
  userId,
  title = "Today's Saved Meals",
  selectedDateStr,
  todayStr,
  yesterdayStr,
  pinnedKeys,
  onAddMeal,
  addMealLabel = '+ Add Meal',
  onEditMeal,
  onDeleteMeal,
  onMoveMeal,
  onTogglePin,
  onLogAgainToday,
}) => {
  const [movingMealId, setMovingMealId] = useState<string | null>(null);
  const [movePickerMeal, setMovePickerMeal] = useState<MealEntry | null>(null);
  const [moveDateVal, setMoveDateVal] = useState<string>(yesterdayStr);

  const isViewingPast = selectedDateStr !== todayStr;

  if (!meals || meals.length === 0) {
    if (!onAddMeal) return null;
    return (
      <div className="nut-empty-meals-card nut-animate-entrance">
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
          {isViewingPast ? 'No meals saved for this day yet.' : 'No meals logged today yet.'}
        </span>
        <button type="button" className="nut-summary-add-btn" onClick={onAddMeal}>
          {addMealLabel}
        </button>
      </div>
    );
  }

  return (
    <div className="nut-history-section nut-animate-entrance">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <h3 className="nut-history-title" style={{ margin: 0 }}>{title}</h3>
        {onAddMeal && (
          <button type="button" className="nut-summary-add-btn" onClick={onAddMeal}>
            {addMealLabel}
          </button>
        )}
      </div>
      <div className="space-y-4">
        {meals.map((meal, index) => {
          const mealTitle =
            meal.raw_text && meal.raw_text.trim() && meal.raw_text !== 'Custom Logged Meal'
              ? meal.raw_text.split('\n')[0]
              : `Meal ${index + 1}`;

          const breakdownText =
            meal.parsed_breakdown && meal.parsed_breakdown.length > 0
              ? meal.parsed_breakdown.map((item) => `${item.name} (${item.quantity})`).join(' • ')
              : meal.raw_text;

          const isPinned = pinnedKeys.has(normalizeMealKey(meal.raw_text));
          const timeMeta = formatMealTimestamp(meal.created_at, selectedDateStr);
          const isRetro = timeMeta === 'Logged retroactively';
          const isMoving = movingMealId === meal.id;

          return (
            <div key={meal.id || index} className="nut-meal-card">
              <div className="nut-meal-card-header" style={{ gap: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h4 className="nut-meal-title" style={{ margin: 0 }}>{mealTitle}</h4>
                  {timeMeta && (
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: 2,
                        fontSize: 11,
                        fontWeight: isRetro ? 700 : 500,
                        color: isRetro ? 'var(--fb-warning-text)' : 'var(--fb-text-muted)',
                      }}
                    >
                      {timeMeta}
                    </span>
                  )}
                </div>

                {onTogglePin && (
                  <button
                    type="button"
                    className={`nut-pin-btn ${isPinned ? 'is-pinned' : ''}`}
                    onClick={() => onTogglePin(meal, isPinned)}
                    aria-label={isPinned ? 'Unpin staple meal' : 'Pin as staple meal'}
                    title={isPinned ? 'Pinned staple (synced)' : 'Pin to Staples'}
                  >
                    {isPinned ? '★' : '☆'}
                  </button>
                )}
              </div>

              {breakdownText && breakdownText !== mealTitle && (
                <p className="nut-meal-desc">{breakdownText}</p>
              )}

              <div className="nut-meal-macros">
                <div>
                  <div className="nut-macro-val">{meal.calories}</div>
                  <div className="nut-macro-lbl">kcal</div>
                </div>
                <div>
                  <div className="nut-macro-val">{meal.protein}g</div>
                  <div className="nut-macro-lbl">Protein</div>
                </div>
                <div>
                  <div className="nut-macro-val">{meal.carbs}g</div>
                  <div className="nut-macro-lbl">Carbs</div>
                </div>
                <div>
                  <div className="nut-macro-val">{meal.fat}g</div>
                  <div className="nut-macro-lbl">Fat</div>
                </div>
              </div>

              {(onEditMeal || onDeleteMeal || onMoveMeal || (isViewingPast && onLogAgainToday)) && (
                <div className="nut-meal-actions">
                  {onEditMeal && (
                    <button type="button" className="nut-meal-action-btn" onClick={() => onEditMeal(meal)}>
                      Edit
                    </button>
                  )}
                  {onMoveMeal && (
                    <button
                      type="button"
                      className="nut-meal-action-btn"
                      onClick={() => {
                        if (isMoving) {
                          setMovingMealId(null);
                        } else {
                          setMoveDateVal(selectedDateStr === todayStr ? yesterdayStr : todayStr);
                          setMovingMealId(meal.id);
                        }
                      }}
                    >
                      {isMoving ? 'Close Move' : 'Move Date'}
                    </button>
                  )}
                  {isViewingPast && onLogAgainToday && (
                    <button type="button" className="nut-meal-action-btn is-accent" onClick={() => onLogAgainToday(meal)}>
                      Log Again Today
                    </button>
                  )}
                  {onDeleteMeal && (
                    <button type="button" className="nut-meal-action-btn is-danger" onClick={() => onDeleteMeal(meal)}>
                      Delete
                    </button>
                  )}
                </div>
              )}

              {isMoving && onMoveMeal && (
                <div className="nut-move-popover">
                  {selectedDateStr === todayStr ? (
                    <button
                      type="button"
                      className="nut-meal-action-btn is-accent"
                      onClick={() => {
                        setMovingMealId(null);
                        onMoveMeal(meal, yesterdayStr);
                      }}
                    >
                      Move to Yesterday
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="nut-meal-action-btn is-accent"
                      onClick={() => {
                        setMovingMealId(null);
                        onMoveMeal(meal, todayStr);
                      }}
                    >
                      Move to Today
                    </button>
                  )}
                  <button
                    type="button"
                    className="nut-meal-action-btn"
                    onClick={() => setMovePickerMeal(meal)}
                  >
                    Pick Date…
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {onMoveMeal && (
        <MealDateCalendarPicker
          userId={userId}
          mode="modal"
          title="Move Meal to Date"
          selectedDateStr={moveDateVal}
          maxDateStr={todayStr}
          todayStr={todayStr}
          yesterdayStr={yesterdayStr}
          isOpen={Boolean(movePickerMeal)}
          onClose={() => setMovePickerMeal(null)}
          onSelectDate={(pickedDate) => {
            if (movePickerMeal && pickedDate && pickedDate !== selectedDateStr && pickedDate <= todayStr) {
              setMoveDateVal(pickedDate);
              setMovingMealId(null);
              onMoveMeal(movePickerMeal, pickedDate);
            }
            setMovePickerMeal(null);
          }}
        />
      )}
    </div>
  );
};

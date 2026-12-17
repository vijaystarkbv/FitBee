import React, { useState, useEffect, useRef } from 'react';
import { parseMealMultimodal } from '../../services/geminiService';
import { ParsedFoodItem } from '../../types/database.types';
import { compressImageFileForMeal, CompressedMealPhoto } from '../../utils/mealImageHelper';
import { MealPhotoCaptureModal } from './MealPhotoCapture';

interface MealInputProps {
  onMealParsed?: (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: { calories: number; protein: number; carbs: number; fat: number }
  ) => void;
  isExternalSaved?: boolean;
}

export const MealInput: React.FC<MealInputProps> = ({
  onMealParsed,
  isExternalSaved,
}) => {
  const [entryMode, setEntryMode] = useState<'ai' | 'manual'>('ai');
  const [mealText, setMealText] = useState<string>('');
  const [attachedPhoto, setAttachedPhoto] = useState<CompressedMealPhoto | null>(null);
  const [photoModalState, setPhotoModalState] = useState<{
    open: boolean;
    mode: 'camera' | 'upload_preview';
    initialPhoto?: CompressedMealPhoto | null;
  }>({ open: false, mode: 'camera', initialPhoto: null });
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Manual entry fields
  const [manualName, setManualName] = useState<string>('');
  const [manualCalories, setManualCalories] = useState<string>('');
  const [manualProtein, setManualProtein] = useState<string>('');
  const [manualCarbs, setManualCarbs] = useState<string>('');
  const [manualFat, setManualFat] = useState<string>('');
  const [autoCalcCal, setAutoCalcCal] = useState<boolean>(true);

  // Clear inputs when meal is saved externally
  useEffect(() => {
    if (isExternalSaved) {
      setMealText('');
      setAttachedPhoto(null);
      setManualName('');
      setManualCalories('');
      setManualProtein('');
      setManualCarbs('');
      setManualFat('');
      setAutoCalcCal(true);
    }
  }, [isExternalSaved]);

  const handleGalleryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMessage(null);
    setIsCompressingPhoto(true);
    try {
      const compressed = await compressImageFileForMeal(file);
      setPhotoModalState({
        open: true,
        mode: 'upload_preview',
        initialPhoto: compressed,
      });
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not load the selected image.');
    } finally {
      setIsCompressingPhoto(false);
    }
  };

  const notifyParsedState = (items: ParsedFoodItem[], text: string) => {
    if (onMealParsed) {
      const totals = items.reduce(
        (acc, item) => ({
          calories: acc.calories + item.calories,
          protein: acc.protein + item.protein,
          carbs: acc.carbs + item.carbs,
          fat: acc.fat + item.fat,
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      );
      onMealParsed(text || 'Custom Logged Meal', items, totals);
    }
  };

  const handleParseMeal = async () => {
    if (!mealText.trim() && !attachedPhoto) return;
    setIsParsing(true);
    setErrorMessage(null);

    try {
      const response = await parseMealMultimodal({
        description: mealText,
        image: attachedPhoto?.image,
      });
      notifyParsedState(response.foods, response.mealSummaryLabel);
    } catch (err: any) {
      console.error('Meal parse error:', err);
      setErrorMessage(err.message || 'Error parsing meal');
    } finally {
      setIsParsing(false);
    }
  };

  const handleManualMacroChange = (
    field: 'protein' | 'carbs' | 'fat',
    val: string
  ) => {
    const nextP = field === 'protein' ? val : manualProtein;
    const nextC = field === 'carbs' ? val : manualCarbs;
    const nextF = field === 'fat' ? val : manualFat;
    if (field === 'protein') setManualProtein(val);
    if (field === 'carbs') setManualCarbs(val);
    if (field === 'fat') setManualFat(val);

    if (autoCalcCal) {
      const p = Math.max(0, Number(nextP) || 0);
      const c = Math.max(0, Number(nextC) || 0);
      const f = Math.max(0, Number(nextF) || 0);
      const computed = Math.round(p * 4 + c * 4 + f * 9);
      setManualCalories(computed > 0 ? String(computed) : '');
    }
  };

  const handleManualSubmit = () => {
    setErrorMessage(null);
    const p = Math.max(0, Math.round(Number(manualProtein) || 0));
    const c = Math.max(0, Math.round(Number(manualCarbs) || 0));
    const f = Math.max(0, Math.round(Number(manualFat) || 0));
    const cal = Math.max(
      0,
      Math.round(Number(manualCalories) || (p * 4 + c * 4 + f * 9))
    );

    if (cal <= 0 && p <= 0 && c <= 0 && f <= 0) {
      setErrorMessage('Enter calories or at least one macro value greater than 0.');
      return;
    }

    const label = manualName.trim() || 'Manual Meal Entry';
    const item: ParsedFoodItem = {
      name: label,
      quantity: '1 serving',
      calories: cal,
      protein: p,
      carbs: c,
      fat: f,
    };
    notifyParsedState([item], label);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Mode Switcher */}
      <div
        style={{
          display: 'flex',
          backgroundColor: 'var(--fb-surface-subtle)',
          border: '1px solid var(--fb-border)',
          borderRadius: 12,
          padding: 3,
        }}
      >
        <button
          type="button"
          onClick={() => {
            setEntryMode('ai');
            setErrorMessage(null);
          }}
          style={{
            flex: 1,
            padding: '8px 12px',
            borderRadius: 9,
            border: 'none',
            backgroundColor: entryMode === 'ai' ? 'var(--fb-accent)' : 'transparent',
            color: entryMode === 'ai' ? 'var(--fb-accent-on)' : 'var(--fb-text-secondary)',
            fontSize: 13,
            fontWeight: 650,
            cursor: 'pointer',
            transition: 'all 150ms ease',
          }}
        >
          Describe with AI
        </button>
        <button
          type="button"
          onClick={() => {
            setEntryMode('manual');
            setErrorMessage(null);
          }}
          style={{
            flex: 1,
            padding: '8px 12px',
            borderRadius: 9,
            border: 'none',
            backgroundColor: entryMode === 'manual' ? 'var(--fb-accent)' : 'transparent',
            color: entryMode === 'manual' ? 'var(--fb-accent-on)' : 'var(--fb-text-secondary)',
            fontSize: 13,
            fontWeight: 650,
            cursor: 'pointer',
            transition: 'all 150ms ease',
          }}
        >
          Manual Entry
        </button>
      </div>

      {errorMessage && (
        <div className="nut-error-banner">
          {errorMessage}
        </div>
      )}

      {entryMode === 'ai' ? (
        <>
          {/* Hidden Gallery Input */}
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleGalleryFileChange}
          />

          {/* Photo Capture / Upload Controls */}
          <div className="nut-photo-triggers">
            <button
              type="button"
              className="nut-photo-trigger-btn"
              disabled={isParsing || isCompressingPhoto}
              onClick={() => {
                setErrorMessage(null);
                setPhotoModalState({ open: true, mode: 'camera', initialPhoto: null });
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                <circle cx="12" cy="13" r="3" />
              </svg>
              <span>Take a Photo</span>
            </button>

            <button
              type="button"
              className="nut-photo-trigger-btn"
              disabled={isParsing || isCompressingPhoto}
              onClick={() => {
                setErrorMessage(null);
                galleryInputRef.current?.click();
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <circle cx="9" cy="9" r="2" />
                <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
              </svg>
              <span>{isCompressingPhoto ? 'Preparing...' : 'Upload Photo'}</span>
            </button>
          </div>

          {/* Attached Photo Thumbnail Card */}
          {attachedPhoto && (
            <div className="nut-attached-photo-card">
              <img
                src={attachedPhoto.previewDataUrl}
                alt="Attached meal preview"
                className="nut-attached-photo-thumb"
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <span className="nut-attached-mode-badge">
                    {mealText.trim() ? 'Photo + Text Mode' : 'Photo Only Mode'}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--fb-text-muted)' }}>
                    {attachedPhoto.approxKb} KB
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fb-text-secondary)', lineHeight: 1.35 }}>
                  {mealText.trim()
                    ? 'Photo scale and your written notes will be analyzed together.'
                    : 'Ready to analyze photo directly, or add optional details below.'}
                </p>
              </div>
              <button
                type="button"
                className="nut-remove-photo-btn"
                onClick={() => setAttachedPhoto(null)}
                aria-label="Remove attached photo"
              >
                Remove
              </button>
            </div>
          )}

          <div>
            <label className="nut-input-label">
              {attachedPhoto ? 'Meal Details (Optional)' : 'Describe Your Meal'}
            </label>
            <textarea
              rows={3}
              value={mealText}
              onChange={(e) => setMealText(e.target.value)}
              placeholder={
                attachedPhoto
                  ? 'Optional: add cooking oil/ghee, ingredients, or portion eaten (e.g., "home-cooked extra ghee", "ate half")'
                  : 'e.g., "2 bananas", "250ml milk", "150g rice and paneer", "3 chapatis with dal"'
              }
              className="nut-textarea"
            />
          </div>

          <button
            type="button"
            onClick={handleParseMeal}
            disabled={isParsing || (!mealText.trim() && !attachedPhoto)}
            className="nut-parse-btn"
          >
            {isParsing ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  style={{ animation: 'fitbeeSpin 0.8s linear infinite' }}
                >
                  <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
                  <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
                </svg>
                {attachedPhoto && mealText.trim()
                  ? 'Analyzing Photo & Notes with Gemini...'
                  : attachedPhoto
                  ? 'Analyzing Meal Photo with Gemini...'
                  : 'Parsing Meal with Gemini...'}
              </span>
            ) : attachedPhoto ? (
              'Analyze Meal Photo & Calculate Nutrition'
            ) : (
              'Parse Meal & Calculate Nutrition'
            )}
          </button>

          {photoModalState.open && (
            <MealPhotoCaptureModal
              mode={photoModalState.mode}
              initialPhoto={photoModalState.initialPhoto}
              onSelectPhoto={(photo) => {
                setAttachedPhoto(photo);
                setPhotoModalState({ open: false, mode: 'camera', initialPhoto: null });
              }}
              onClose={() =>
                setPhotoModalState({ open: false, mode: 'camera', initialPhoto: null })
              }
            />
          )}
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="nut-input-label">Meal Name</label>
            <input
              type="text"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder='e.g., "Greek Yogurt & Berries"'
              style={{
                width: '100%',
                height: 44,
                borderRadius: 12,
                border: '1.5px solid var(--fb-border-strong)',
                padding: '0 14px',
                fontSize: 14,
                fontFamily: 'inherit',
                color: 'var(--fb-text)',
                backgroundColor: 'var(--fb-input-bg)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
            <div>
              <label className="nut-input-label">Calories (kcal)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={manualCalories}
                onChange={(e) => {
                  setAutoCalcCal(false);
                  setManualCalories(e.target.value);
                }}
                placeholder="0"
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 12,
                  border: '1.5px solid var(--fb-border-strong)',
                  padding: '0 12px',
                  fontSize: 14,
                  fontFamily: 'inherit',
                  color: 'var(--fb-text)',
                  backgroundColor: 'var(--fb-input-bg)',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label className="nut-input-label">Protein (g)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={manualProtein}
                onChange={(e) => handleManualMacroChange('protein', e.target.value)}
                placeholder="0"
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 12,
                  border: '1.5px solid var(--fb-border-strong)',
                  padding: '0 12px',
                  fontSize: 14,
                  fontFamily: 'inherit',
                  color: 'var(--fb-text)',
                  backgroundColor: 'var(--fb-input-bg)',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label className="nut-input-label">Carbs (g)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={manualCarbs}
                onChange={(e) => handleManualMacroChange('carbs', e.target.value)}
                placeholder="0"
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 12,
                  border: '1.5px solid var(--fb-border-strong)',
                  padding: '0 12px',
                  fontSize: 14,
                  fontFamily: 'inherit',
                  color: 'var(--fb-text)',
                  backgroundColor: 'var(--fb-input-bg)',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label className="nut-input-label">Fat (g)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={manualFat}
                onChange={(e) => handleManualMacroChange('fat', e.target.value)}
                placeholder="0"
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 12,
                  border: '1.5px solid var(--fb-border-strong)',
                  padding: '0 12px',
                  fontSize: 14,
                  fontFamily: 'inherit',
                  color: 'var(--fb-text)',
                  backgroundColor: 'var(--fb-input-bg)',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--fb-text-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoCalcCal}
              onChange={(e) => {
                const checked = e.target.checked;
                setAutoCalcCal(checked);
                if (checked) {
                  const p = Math.max(0, Number(manualProtein) || 0);
                  const c = Math.max(0, Number(manualCarbs) || 0);
                  const f = Math.max(0, Number(manualFat) || 0);
                  const computed = Math.round(p * 4 + c * 4 + f * 9);
                  setManualCalories(computed > 0 ? String(computed) : '');
                }
              }}
            />
            <span>Auto-calculate calories from macros (4P + 4C + 9F)</span>
          </label>

          <button
            type="button"
            onClick={handleManualSubmit}
            className="nut-parse-btn"
          >
            Review &amp; Log Meal
          </button>
        </div>
      )}
    </div>
  );
};

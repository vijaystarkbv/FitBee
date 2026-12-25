import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { MealInput } from './MealInput';
import { MealReviewCard, EditableMacros } from './MealReviewCard';
import { MealHistoryList } from './MealHistoryList';
import { MealDateCalendarPicker } from './MealDateCalendarPicker';
import { PortalModal } from '../common/PortalModal';
import {
  deleteMealEntry,
  fetchNutritionDayBundle,
  getFrequentMealEntries,
  getOrCreateTodayNutritionLog,
  getPinnedMeals,
  getRecentMealEntries,
  moveMealEntryToDate,
  normalizeMealKey,
  saveMealEntry,
  setNutritionDayLoggingStatus,
  togglePinMeal,
} from '../../services/nutritionService';
import { updateMealEntry } from '../../services/nutritionService';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { formatDateKey } from '../../services/streakService';
import { getTodayDateString } from '../../utils/formatters';
import {
  MealEntry,
  NutritionLog,
  NutritionLoggingStatus,
  ParsedFoodItem,
  PinnedMeal,
  Profile,
} from '../../types/database.types';
import './nutrition.css';

interface MealLogPageProps {
  profile: Profile;
  todayNutrition: NutritionLog | null;
  todayMeals: MealEntry[];
  onSaveMeal: (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: EditableMacros,
    targetDateStr?: string
  ) => Promise<MealEntry>;
  onBackToHome: () => void;
  onNavigateWalking?: () => void;
  initialDateStr?: string | null;
  onConsumeInitialDate?: () => void;
}

function parseDateKeyLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function shiftDateKey(dateStr: string, deltaDays: number): string {
  const dt = parseDateKeyLocal(dateStr);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateKey(dt);
}

function formatShortDate(dateStr: string): string {
  const dt = parseDateKeyLocal(dateStr);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatFullDayLabel(dateStr: string, todayStr: string, yesterdayStr: string): string {
  const dt = parseDateKeyLocal(dateStr);
  const short = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  if (dateStr === todayStr) return `Today · ${short}`;
  if (dateStr === yesterdayStr) return `Yesterday · ${short}`;
  return short;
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
  initialDateStr = null,
  onConsumeInitialDate,
}) => {
  const todayStr = getTodayDateString();
  const yesterdayStr = useMemo(() => shiftDateKey(todayStr, -1), [todayStr]);

  const [selectedDateStr, setSelectedDateStr] = useState<string>(() =>
    initialDateStr && initialDateStr <= todayStr ? initialDateStr : todayStr
  );

  useEffect(() => {
    if (initialDateStr && initialDateStr <= todayStr) {
      setSelectedDateStr(initialDateStr);
      onConsumeInitialDate?.();
    }
  }, [initialDateStr, todayStr, onConsumeInitialDate]);

  const isViewingToday = selectedDateStr === todayStr;
  const isViewingYesterday = selectedDateStr === yesterdayStr;

  // Past-date bundle state (when viewing any date !== today)
  const [pastNutrition, setPastNutrition] = useState<NutritionLog | null>(null);
  const [pastMeals, setPastMeals] = useState<MealEntry[]>([]);
  const [loadingPastDay, setLoadingPastDay] = useState<boolean>(false);

  // Yesterday incomplete nudge state
  const [yesterdaySummary, setYesterdaySummary] = useState<{
    status: NutritionLoggingStatus;
    calories: number;
    mealCount: number;
  } | null>(null);
  const [nudgeDismissed, setNudgeDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(`fitbee_dismiss_yday_${todayStr}`) === '1';
    } catch {
      return false;
    }
  });

  // New meal parse review OR edit existing meal state
  const [parsedMealState, setParsedMealState] = useState<{
    rawText: string;
    foods: ParsedFoodItem[];
    initialTotals: EditableMacros;
  } | null>(null);

  const [editingMeal, setEditingMeal] = useState<MealEntry | null>(null);
  const [showDatePicker, setShowDatePicker] = useState<boolean>(false);
  const dateAnchorRef = useRef<HTMLDivElement | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  // Dedicated "+ Add / Edit Meal" modal scoped to selectedDateStr
  const [showMealModal, setShowMealModal] = useState<boolean>(false);
  const [modalParsedState, setModalParsedState] = useState<{
    rawText: string;
    foods: ParsedFoodItem[];
    initialTotals: EditableMacros;
  } | null>(null);
  const [modalSaved, setModalSaved] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Quick Re-Log: Recent vs Staples ★ (synced via Supabase pinned_meals + frequent meals)
  const [relogTab, setRelogTab] = useState<'recent' | 'staples'>('recent');
  const [recentMeals, setRecentMeals] = useState<MealEntry[]>([]);
  const [frequentMeals, setFrequentMeals] = useState<Array<{ entry: MealEntry; count: number; mealKey: string }>>([]);
  const [pinnedMeals, setPinnedMeals] = useState<PinnedMeal[]>([]);

  const pinnedKeys = useMemo(
    () => new Set(pinnedMeals.map((p) => p.meal_key)),
    [pinnedMeals]
  );

  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [optimisticStatus, setOptimisticStatus] = useState<NutritionLoggingStatus | null>(null);

  // Toast / Undo Delete
  const [toast, setToast] = useState<{
    message: string;
    undoPayload?: { meal: MealEntry; dateStr: string };
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (message: string, undoPayload?: { meal: MealEntry; dateStr: string }) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ message, undoPayload });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, undoPayload ? 6000 : 3500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const activeNutrition = isViewingToday ? todayNutrition : pastNutrition;
  const activeMeals = isViewingToday ? todayMeals : pastMeals;

  useEffect(() => {
    setOptimisticStatus(activeNutrition?.logging_status || null);
  }, [activeNutrition?.logging_status, selectedDateStr]);

  const effectiveDayStatus: NutritionLoggingStatus = (() => {
    const raw = optimisticStatus || activeNutrition?.logging_status;
    if (activeMeals.length > 0) {
      return raw === 'partial' ? 'partial' : 'logged';
    }
    if (raw === 'unable_to_log' || raw === 'fasted') return raw;
    return 'unlogged';
  })();

  const loadSelectedPastDay = useCallback(async () => {
    if (!profile.id || isViewingToday) return;
    setLoadingPastDay(true);
    try {
      const bundle = await fetchNutritionDayBundle(profile.id, selectedDateStr);
      setPastNutrition(bundle.log);
      setPastMeals(bundle.meals);
    } finally {
      setLoadingPastDay(false);
    }
  }, [profile.id, selectedDateStr, isViewingToday]);

  const loadYesterdayStatus = useCallback(async () => {
    if (!profile.id) return;
    try {
      const bundle = await fetchNutritionDayBundle(profile.id, yesterdayStr);
      const rawStatus = bundle.log?.logging_status;
      const mealCount = bundle.meals.length;
      const effective: NutritionLoggingStatus =
        mealCount > 0
          ? rawStatus === 'partial'
            ? 'partial'
            : 'logged'
          : rawStatus === 'fasted' || rawStatus === 'unable_to_log'
          ? rawStatus
          : 'unlogged';
      setYesterdaySummary({
        status: effective,
        calories: Number(bundle.log?.total_calories) || 0,
        mealCount,
      });
    } catch {
      setYesterdaySummary(null);
    }
  }, [profile.id, yesterdayStr]);

  const loadQuickLists = useCallback(async () => {
    if (!profile.id) return;
    const [recent, frequent, pinned] = await Promise.all([
      getRecentMealEntries(profile.id, 6),
      getFrequentMealEntries(profile.id, 6),
      getPinnedMeals(profile.id),
    ]);
    setRecentMeals(recent);
    setFrequentMeals(frequent);
    setPinnedMeals(pinned);
  }, [profile.id]);

  useEffect(() => {
    loadQuickLists();
    loadYesterdayStatus();
  }, [loadQuickLists, loadYesterdayStatus]);

  useEffect(() => {
    if (!isViewingToday) {
      loadSelectedPastDay();
    }
  }, [isViewingToday, loadSelectedPastDay]);

  useEffect(() => {
    const handleSync = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      loadQuickLists();
      loadYesterdayStatus();
      if (!isViewingToday) {
        loadSelectedPastDay();
      }
    };
    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, [loadQuickLists, loadYesterdayStatus, loadSelectedPastDay, isViewingToday]);

  const switchDate = (nextDateStr: string) => {
    if (!nextDateStr || nextDateStr > todayStr) return;
    setSelectedDateStr(nextDateStr);
    setEditingMeal(null);
    setParsedMealState(null);
    setIsSaved(false);
    setSaveError(null);
  };

  const handleSetDayStatus = async (next: NutritionLoggingStatus, dateOverride?: string) => {
    const targetDate = dateOverride || selectedDateStr;
    if (!profile.id || statusUpdating) return;
    setStatusUpdating(true);
    setSaveError(null);
    const prev = optimisticStatus;
    if (targetDate === selectedDateStr) setOptimisticStatus(next);
    try {
      const updated = await setNutritionDayLoggingStatus(profile.id, targetDate, next);
      if (targetDate === selectedDateStr && !isViewingToday) {
        setPastNutrition(updated);
      }
      if (targetDate === yesterdayStr) {
        loadYesterdayStatus();
      }
      if (next === 'logged' && targetDate === selectedDateStr) {
        showToast(`Marked ${formatShortDate(targetDate)} complete ✓`);
      } else if (next === 'fasted') {
        showToast(`Marked ${formatShortDate(targetDate)} as Fasted`);
      } else if (next === 'unable_to_log') {
        showToast(`Marked ${formatShortDate(targetDate)} as Unable to log`);
      }
    } catch (err: any) {
      if (targetDate === selectedDateStr) setOptimisticStatus(prev);
      setSaveError(err?.message || 'Could not update meal tracking status.');
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleMealParsed = (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: EditableMacros
  ) => {
    setEditingMeal(null);
    setParsedMealState({ rawText, foods, initialTotals: totals });
    setIsSaved(false);
    setSaveError(null);
  };

  const handleQuickRelog = (
    meal: Pick<MealEntry, 'raw_text' | 'calories' | 'protein' | 'carbs' | 'fat' | 'parsed_breakdown'>
  ) => {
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
    setEditingMeal(null);
    setIsSaved(false);
    setSaveError(null);
  };

  const openAddMealModal = () => {
    setEditingMeal(null);
    setModalParsedState(null);
    setModalSaved(false);
    setModalError(null);
    setShowMealModal(true);
  };

  const openEditMealModal = (meal: MealEntry) => {
    setModalParsedState(null);
    setModalSaved(false);
    setModalError(null);
    setEditingMeal(meal);
    setShowMealModal(true);
  };

  const closeMealModal = () => {
    setShowMealModal(false);
    setEditingMeal(null);
    setModalParsedState(null);
    setModalSaved(false);
    setModalError(null);
  };

  const handleModalMealParsed = (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: EditableMacros
  ) => {
    setEditingMeal(null);
    setModalParsedState({ rawText, foods, initialTotals: totals });
    setModalSaved(false);
    setModalError(null);
  };

  const handleSaveModalMeal = async (
    adjustedMacros: EditableMacros,
    updatedTitle?: string,
    updatedFoods?: ParsedFoodItem[]
  ) => {
    if (isSaving) return;

    if (editingMeal) {
      setIsSaving(true);
      setModalError(null);
      try {
        const finalTitle = (updatedTitle || editingMeal.raw_text || 'Logged Meal').trim();
        const finalFoods = updatedFoods
          ? updatedFoods
          : syncFoodBreakdownToTotals(
              editingMeal.parsed_breakdown || [],
              {
                calories: editingMeal.calories,
                protein: editingMeal.protein,
                carbs: editingMeal.carbs,
                fat: editingMeal.fat,
              },
              adjustedMacros
            );
        const { log } = await updateMealEntry(editingMeal.id, selectedDateStr, {
          raw_text: finalTitle,
          parsed_breakdown: finalFoods,
          totals: adjustedMacros,
        });
        if (!isViewingToday) {
          setPastNutrition(log);
          await loadSelectedPastDay();
        }
        closeMealModal();
        showToast('Meal updated ✓');
      } catch (err: any) {
        setModalError(err?.message || 'Failed to update meal.');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (!modalParsedState || modalSaved) return;
    setIsSaving(true);
    setModalError(null);
    try {
      const prevStatus = activeNutrition?.logging_status;
      const finalTitle = (updatedTitle || modalParsedState.rawText).trim();
      const syncedFoods = updatedFoods
        ? updatedFoods
        : syncFoodBreakdownToTotals(
            modalParsedState.foods,
            modalParsedState.initialTotals,
            adjustedMacros
          );

      if (isViewingToday) {
        await onSaveMeal(finalTitle, syncedFoods, adjustedMacros, todayStr);
      } else {
        const log = await getOrCreateTodayNutritionLog(profile.id, selectedDateStr);
        await saveMealEntry(log.id, finalTitle, syncedFoods, adjustedMacros, profile.id, selectedDateStr);
        await loadSelectedPastDay();
        if (selectedDateStr === yesterdayStr) loadYesterdayStatus();
      }

      setModalSaved(true);
      loadQuickLists();
      closeMealModal();
      if (prevStatus === 'fasted' || prevStatus === 'unable_to_log') {
        showToast(`Updated ${formatShortDate(selectedDateStr)} status from ${prevStatus === 'fasted' ? 'Fasted' : 'Unable to log'} → Logged`);
      } else {
        showToast(`Added meal to ${formatShortDate(selectedDateStr)} ✓`);
      }
    } catch (err: any) {
      setModalError(err?.message || 'Failed to save meal.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveMealClick = async (
    adjustedMacros: EditableMacros,
    updatedTitle?: string,
    updatedFoods?: ParsedFoodItem[]
  ) => {
    if (isSaving) return;

    // ── Edit Existing Meal ──
    if (editingMeal) {
      setIsSaving(true);
      setSaveError(null);
      try {
        const finalTitle = (updatedTitle || editingMeal.raw_text || 'Logged Meal').trim();
        const finalFoods = updatedFoods
          ? updatedFoods
          : syncFoodBreakdownToTotals(
              editingMeal.parsed_breakdown || [],
              {
                calories: editingMeal.calories,
                protein: editingMeal.protein,
                carbs: editingMeal.carbs,
                fat: editingMeal.fat,
              },
              adjustedMacros
            );
        const { log } = await updateMealEntry(editingMeal.id, selectedDateStr, {
          raw_text: finalTitle,
          parsed_breakdown: finalFoods,
          totals: adjustedMacros,
        });
        if (!isViewingToday) {
          setPastNutrition(log);
          await loadSelectedPastDay();
        }
        setEditingMeal(null);
        showToast('Meal updated ✓');
      } catch (err: any) {
        setSaveError(err?.message || 'Failed to update meal.');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    // ── Save New Meal (Today or Past Date) ──
    if (!parsedMealState || isSaved) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const prevStatus = activeNutrition?.logging_status;
      const finalTitle = (updatedTitle || parsedMealState.rawText).trim();
      const syncedFoods = updatedFoods
        ? updatedFoods
        : syncFoodBreakdownToTotals(
            parsedMealState.foods,
            parsedMealState.initialTotals,
            adjustedMacros
          );

      if (isViewingToday) {
        await onSaveMeal(finalTitle, syncedFoods, adjustedMacros, todayStr);
      } else {
        const log = await getOrCreateTodayNutritionLog(profile.id, selectedDateStr);
        await saveMealEntry(log.id, finalTitle, syncedFoods, adjustedMacros, profile.id, selectedDateStr);
        await loadSelectedPastDay();
        if (selectedDateStr === yesterdayStr) loadYesterdayStatus();
      }

      setIsSaved(true);
      loadQuickLists();
      if (prevStatus === 'fasted' || prevStatus === 'unable_to_log') {
        showToast(`Updated ${formatShortDate(selectedDateStr)} status from ${prevStatus === 'fasted' ? 'Fasted' : 'Unable to log'} → Logged`);
      } else if (!isViewingToday) {
        showToast(`Saved to ${formatShortDate(selectedDateStr)} ✓`);
      }
    } catch (err: any) {
      console.error('Error saving meal:', err);
      setSaveError(err?.message || 'Failed to save meal. Please check connection and try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteMeal = async (meal: MealEntry) => {
    try {
      const updatedLog = await deleteMealEntry(meal.id, selectedDateStr);
      if (!isViewingToday) {
        setPastNutrition(updatedLog);
        setPastMeals((prev) => prev.filter((m) => m.id !== meal.id));
      }
      if (editingMeal?.id === meal.id) setEditingMeal(null);
      if (selectedDateStr === yesterdayStr) loadYesterdayStatus();
      showToast(`Deleted "${meal.raw_text.split('\n')[0]}" (${meal.calories} kcal)`, {
        meal,
        dateStr: selectedDateStr,
      });
    } catch (err: any) {
      setSaveError(err?.message || 'Could not delete meal.');
    }
  };

  const handleUndoDelete = async () => {
    if (!toast?.undoPayload) return;
    const { meal, dateStr } = toast.undoPayload;
    setToast(null);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    try {
      const log = await getOrCreateTodayNutritionLog(profile.id, dateStr);
      await saveMealEntry(
        log.id,
        meal.raw_text,
        Array.isArray(meal.parsed_breakdown) ? meal.parsed_breakdown : [],
        {
          calories: meal.calories,
          protein: meal.protein,
          carbs: meal.carbs,
          fat: meal.fat,
        },
        profile.id,
        dateStr
      );
      if (dateStr === selectedDateStr && !isViewingToday) {
        await loadSelectedPastDay();
      }
      if (dateStr === yesterdayStr) loadYesterdayStatus();
      showToast('Meal restored ✓');
    } catch (err: any) {
      setSaveError(err?.message || 'Could not restore deleted meal.');
    }
  };

  const handleMoveMeal = async (meal: MealEntry, targetDateStr: string) => {
    if (!targetDateStr || targetDateStr === selectedDateStr || targetDateStr > todayStr) return;
    try {
      const res = await moveMealEntryToDate(meal.id, targetDateStr);
      if (!isViewingToday) {
        await loadSelectedPastDay();
      }
      if (selectedDateStr === yesterdayStr || targetDateStr === yesterdayStr) {
        loadYesterdayStatus();
      }
      const prevStatusNote =
        res.previousTargetStatus === 'fasted' || res.previousTargetStatus === 'unable_to_log'
          ? ` (status → Logged)`
          : '';
      showToast(`Moved to ${formatShortDate(targetDateStr)}${prevStatusNote} ✓`);
    } catch (err: any) {
      setSaveError(err?.message || 'Could not move meal.');
    }
  };

  const handleLogAgainToday = async (meal: MealEntry) => {
    try {
      const foods: ParsedFoodItem[] =
        Array.isArray(meal.parsed_breakdown) && meal.parsed_breakdown.length > 0
          ? meal.parsed_breakdown
          : [];
      await onSaveMeal(
        meal.raw_text,
        foods,
        {
          calories: meal.calories,
          protein: meal.protein,
          carbs: meal.carbs,
          fat: meal.fat,
        },
        todayStr
      );
      showToast(`Logged "${meal.raw_text.split('\n')[0]}" on Today ✓`);
    } catch (err: any) {
      setSaveError(err?.message || 'Could not log meal today.');
    }
  };

  const handleTogglePin = async (meal: MealEntry, currentlyPinned: boolean) => {
    if (!profile.id) return;
    try {
      const nowPinned = await togglePinMeal(profile.id, meal, currentlyPinned);
      await loadQuickLists();
      showToast(nowPinned ? 'Pinned to Staples ★' : 'Removed from Staples');
    } catch (err: any) {
      setSaveError(err?.message || 'Could not update pinned meal.');
    }
  };

  const staplesItems = useMemo(() => {
    const merged: Array<{
      key: string;
      isPinned: boolean;
      count?: number;
      meal: Pick<MealEntry, 'id' | 'raw_text' | 'calories' | 'protein' | 'carbs' | 'fat' | 'parsed_breakdown'>;
    }> = [];
    const seen = new Set<string>();

    for (const p of pinnedMeals) {
      seen.add(p.meal_key);
      merged.push({ key: p.meal_key, isPinned: true, meal: p });
    }
    for (const f of frequentMeals) {
      if (seen.has(f.mealKey)) continue;
      seen.add(f.mealKey);
      merged.push({ key: f.mealKey, isPinned: false, count: f.count, meal: f.entry });
    }
    return merged.slice(0, 8);
  }, [pinnedMeals, frequentMeals]);

  const showYesterdayNudge =
    isViewingToday &&
    !nudgeDismissed &&
    yesterdaySummary &&
    (yesterdaySummary.status === 'unlogged' || yesterdaySummary.status === 'partial');

  const saveCtaLabel = editingMeal
    ? 'Save Changes'
    : isViewingToday
    ? 'Save Meal'
    : isViewingYesterday
    ? `Save to Yesterday (${formatShortDate(selectedDateStr)})`
    : `Save to ${formatShortDate(selectedDateStr)}`;

  const listHeading = isViewingToday
    ? "Today's Saved Meals"
    : `Saved Meals · ${formatFullDayLabel(selectedDateStr, todayStr, yesterdayStr)}`;

  return (
    <div className="nut-container fitbee-page-enter">
      {/* ── Header ── */}
      <div className="nut-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 8, flexWrap: 'wrap' }}>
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

        {/* Date Switcher Bar (Botanical / Forest themed calendar picker) */}
        <div className="nut-date-bar">
          <div className="nut-date-anchor" ref={dateAnchorRef}>
            <div className="nut-date-switcher">
              <button
                type="button"
                className="nut-date-nav-btn"
                onClick={() => switchDate(shiftDateKey(selectedDateStr, -1))}
                aria-label="Previous day"
              >
                ‹
              </button>
              <button
                type="button"
                className="nut-date-picker-btn"
                aria-haspopup="dialog"
                aria-expanded={showDatePicker}
                aria-label="Open meal calendar"
                onClick={() => setShowDatePicker((v) => !v)}
              >
                <span>{formatFullDayLabel(selectedDateStr, todayStr, yesterdayStr)}</span>
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ opacity: 0.72 }}
                  aria-hidden="true"
                >
                  <rect x="3" y="4" width="18" height="18" rx="3" ry="3" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              </button>
              <button
                type="button"
                className="nut-date-nav-btn"
                disabled={isViewingToday}
                onClick={() => switchDate(shiftDateKey(selectedDateStr, 1))}
                aria-label="Next day"
              >
                ›
              </button>
            </div>

            <MealDateCalendarPicker
              userId={profile.id}
              mode="popover"
              title="Pick Meal Date"
              anchorRef={dateAnchorRef}
              selectedDateStr={selectedDateStr}
              maxDateStr={todayStr}
              todayStr={todayStr}
              yesterdayStr={yesterdayStr}
              isOpen={showDatePicker}
              onClose={() => setShowDatePicker(false)}
              onSelectDate={(d) => switchDate(d)}
            />
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {isViewingToday ? (
              <button
                type="button"
                className="nut-date-chip"
                onClick={() => switchDate(yesterdayStr)}
              >
                Yesterday
              </button>
            ) : (
              <button
                type="button"
                className="nut-date-chip is-today-return"
                onClick={() => switchDate(todayStr)}
              >
                Back to Today ↵
              </button>
            )}
            <button
              type="button"
              className="nut-summary-add-btn"
              onClick={openAddMealModal}
            >
              {isViewingToday ? '+ Add Meal' : `+ Add Meal to ${formatShortDate(selectedDateStr)}`}
            </button>
          </div>
        </div>

        <h1 className="nut-title">{isViewingToday ? 'Log Your Meal' : `Edit Meals · ${formatShortDate(selectedDateStr)}`}</h1>
        <p className="nut-subtitle">
          {isViewingToday
            ? 'Describe your meal, enter macros manually, or quickly re-log a staple.'
            : 'Add forgotten meals, edit entries, or update status for this date.'}
        </p>
      </div>

      {/* Wrong-Day Guardrail Banner */}
      {!isViewingToday && (
        <div className="nut-past-banner" role="status">
          <span>
            Editing {isViewingYesterday ? 'Yesterday' : formatShortDate(selectedDateStr)} ({formatFullDayLabel(selectedDateStr, todayStr, yesterdayStr)}) — meals saved here count toward {formatShortDate(selectedDateStr)}.
          </span>
          <button
            type="button"
            className="nut-meal-action-btn"
            style={{ background: 'var(--fb-surface)', color: 'var(--fb-text)' }}
            onClick={() => switchDate(todayStr)}
          >
            Switch to Today
          </button>
        </div>
      )}

      {/* Morning "Finish Yesterday" Nudge */}
      {showYesterdayNudge && (
        <div className="nut-yesterday-nudge">
          <span>
            <strong>Yesterday is {yesterdaySummary.status === 'partial' ? 'partial' : 'unlogged'}</strong>
            {yesterdaySummary.calories > 0 ? ` (${yesterdaySummary.calories.toLocaleString()} kcal logged)` : ''}.
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="nut-meal-action-btn is-accent"
              onClick={() => switchDate(yesterdayStr)}
            >
              Finish Yesterday →
            </button>
            {yesterdaySummary.mealCount === 0 && (
              <>
                <button
                  type="button"
                  className="nut-meal-action-btn"
                  disabled={statusUpdating}
                  onClick={() => handleSetDayStatus('fasted', yesterdayStr)}
                >
                  Mark Fasted
                </button>
                <button
                  type="button"
                  className="nut-meal-action-btn"
                  disabled={statusUpdating}
                  onClick={() => handleSetDayStatus('unable_to_log', yesterdayStr)}
                >
                  Unable to log
                </button>
              </>
            )}
            <button
              type="button"
              className="nut-link-btn"
              style={{ color: 'var(--fb-text-muted)', padding: '0 4px' }}
              aria-label="Dismiss yesterday reminder"
              onClick={() => {
                setNudgeDismissed(true);
                try {
                  sessionStorage.setItem(`fitbee_dismiss_yday_${todayStr}`, '1');
                } catch {}
              }}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* ── Responsive Desktop 2-Column Layout ── */}
      <div className="nut-desktop-grid">
        {/* Left Column: Meal Input + Error + Review/Edit Card */}
        <div>
          <div className="nut-card" style={{ marginBottom: 20 }}>
            <h3 className="nut-card-title">
              {isViewingToday ? '+ Log Meal' : `+ Add Meal to ${formatShortDate(selectedDateStr)}`}
            </h3>
            <p className="nut-card-subtitle">
              Choose AI natural language, photo, or direct manual macros
            </p>
            <MealInput
              onMealParsed={handleMealParsed}
              isExternalSaved={isSaved}
            />
          </div>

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

          {parsedMealState && !showMealModal && (
            <div style={{ marginBottom: 20 }}>
              <MealReviewCard
                mealTitle={parsedMealState.rawText}
                initialFoods={parsedMealState.foods}
                initialMacros={parsedMealState.initialTotals}
                onSave={handleSaveMealClick}
                onDiscard={handleDiscardMeal}
                isSaving={isSaving}
                isSaved={isSaved}
                saveButtonLabel={saveCtaLabel}
                editMode={false}
              />
            </div>
          )}
        </div>

        {/* Right Column: Summary + Quick Re-Log (Recent / Staples) + Saved Meals */}
        <div>
          <div className="nut-card" style={{ marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
              <div>
                <h3 className="nut-card-title" style={{ marginBottom: 2 }}>
                  {isViewingToday ? "Today's Nutrition Summary" : `${formatShortDate(selectedDateStr)} Summary`}
                </h3>
                <p className="nut-card-subtitle" style={{ marginBottom: 0 }}>
                  {loadingPastDay ? 'Loading date…' : 'Authoritative daily intake totals'}
                </p>
              </div>
              <button
                type="button"
                className="nut-summary-add-btn"
                onClick={openAddMealModal}
              >
                {isViewingToday ? '+ Add Meal' : `+ Add to ${formatShortDate(selectedDateStr)}`}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, textAlign: 'center' }}>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {activeNutrition?.total_calories || 0}
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-text-muted)', fontWeight: 500, marginTop: 2 }}>
                  / {profile.target_calories || 2000} kcal
                </div>
              </div>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {activeNutrition?.total_protein || 0}g
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-macro-protein)', fontWeight: 600, marginTop: 2 }}>
                  / {profile.target_protein || 120}g P
                </div>
              </div>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {activeNutrition?.total_carbs || 0}g
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-macro-carbs)', fontWeight: 600, marginTop: 2 }}>
                  / {profile.target_carbs || 250}g C
                </div>
              </div>
              <div style={{ background: 'var(--fb-surface-2)', border: '1px solid var(--fb-border)', borderRadius: 12, padding: '12px 6px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {activeNutrition?.total_fat || 0}g
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-macro-fat)', fontWeight: 600, marginTop: 2 }}>
                  / {profile.target_fat || 55}g F
                </div>
              </div>
            </div>

            {/* Honest Meal Day Status Controls */}
            <div
              style={{
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--fb-border)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              {activeMeals.length === 0 ? (
                <>
                  <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>
                    {effectiveDayStatus === 'unable_to_log'
                      ? 'Marked Unable to log — excluded from averages'
                      : effectiveDayStatus === 'fasted'
                      ? 'Marked Fasted (0 kcal) — counted in averages'
                      : isViewingToday
                      ? 'Couldn’t track meals today?'
                      : `No meals logged on ${formatShortDate(selectedDateStr)}`}
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      disabled={statusUpdating}
                      onClick={() =>
                        handleSetDayStatus(effectiveDayStatus === 'unable_to_log' ? 'unlogged' : 'unable_to_log')
                      }
                      style={{
                        border: `1px solid ${effectiveDayStatus === 'unable_to_log' ? 'var(--fb-accent)' : 'var(--fb-border)'}`,
                        background: effectiveDayStatus === 'unable_to_log' ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                        color: effectiveDayStatus === 'unable_to_log' ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                        fontSize: 12,
                        fontWeight: 700,
                        padding: '6px 11px',
                        borderRadius: 999,
                        cursor: 'pointer',
                      }}
                    >
                      {effectiveDayStatus === 'unable_to_log' ? '✓ Unable to log' : 'Unable to log'}
                    </button>
                    <button
                      type="button"
                      disabled={statusUpdating}
                      onClick={() =>
                        handleSetDayStatus(effectiveDayStatus === 'fasted' ? 'unlogged' : 'fasted')
                      }
                      style={{
                        border: `1px solid ${effectiveDayStatus === 'fasted' ? '#6366F1' : 'var(--fb-border)'}`,
                        background: effectiveDayStatus === 'fasted' ? 'rgba(99, 102, 241, 0.16)' : 'var(--fb-surface-2)',
                        color: effectiveDayStatus === 'fasted' ? 'var(--fb-text)' : 'var(--fb-text-muted)',
                        fontSize: 12,
                        fontWeight: 700,
                        padding: '6px 11px',
                        borderRadius: 999,
                        cursor: 'pointer',
                      }}
                    >
                      {effectiveDayStatus === 'fasted' ? '✓ Fasted (0 kcal)' : 'Fasted'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)', fontWeight: 600 }}>
                    {effectiveDayStatus === 'partial'
                      ? `Marked Partial — done logging ${formatShortDate(selectedDateStr)}?`
                      : 'Complete day — included in averages'}
                  </span>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {effectiveDayStatus === 'partial' ? (
                      <button
                        type="button"
                        disabled={statusUpdating}
                        onClick={() => handleSetDayStatus('logged')}
                        className="nut-meal-action-btn is-accent"
                      >
                        Mark Complete ✓
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={statusUpdating}
                        onClick={() => handleSetDayStatus('partial')}
                        style={{
                          border: '1px solid var(--fb-border)',
                          background: 'var(--fb-surface-2)',
                          color: 'var(--fb-text-secondary)',
                          fontSize: 12,
                          fontWeight: 700,
                          padding: '6px 11px',
                          borderRadius: 999,
                          cursor: 'pointer',
                        }}
                      >
                        Mark as partial
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* ── Quick Re-Log (Recent | Staples ★) ── */}
          {(recentMeals.length > 0 || staplesItems.length > 0) && (
            <div className="nut-card" style={{ marginBottom: 20, padding: '18px 20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <h3 className="nut-card-title" style={{ marginBottom: 0 }}>
                  {isViewingToday ? 'Quick Re-Log' : `Quick Add to ${formatShortDate(selectedDateStr)}`}
                </h3>
                <div className="nut-relog-tabs" role="tablist" aria-label="Quick meal lists">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={relogTab === 'recent'}
                    className={`nut-relog-tab ${relogTab === 'recent' ? 'is-active' : ''}`}
                    onClick={() => setRelogTab('recent')}
                  >
                    Recent
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={relogTab === 'staples'}
                    className={`nut-relog-tab ${relogTab === 'staples' ? 'is-active' : ''}`}
                    onClick={() => setRelogTab('staples')}
                  >
                    Staples ★{pinnedMeals.length > 0 ? ` (${pinnedMeals.length})` : ''}
                  </button>
                </div>
              </div>

              {relogTab === 'recent' ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {recentMeals.map((m) => {
                    const isPin = pinnedKeys.has(normalizeMealKey(m.raw_text));
                    return (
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
                        {isPin && <span style={{ color: 'var(--fb-warning)' }}>★</span>}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                          {m.raw_text}
                        </span>
                        <span style={{ color: 'var(--fb-accent-text)', fontWeight: 700, flexShrink: 0 }}>
                          {m.calories} kcal
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : staplesItems.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fb-text-muted)' }}>
                  Tap ★ on any saved meal to pin it across your phone and laptop.
                </p>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {staplesItems.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleQuickRelog(item.meal)}
                      style={{
                        backgroundColor: 'var(--fb-surface-2)',
                        border: `1px solid ${item.isPinned ? 'var(--fb-warning-border)' : 'var(--fb-border)'}`,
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
                      <span style={{ color: item.isPinned ? 'var(--fb-warning)' : 'var(--fb-text-muted)' }}>
                        {item.isPinned ? '★' : `${item.count}×`}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                        {item.meal.raw_text}
                      </span>
                      <span style={{ color: 'var(--fb-accent-text)', fontWeight: 700, flexShrink: 0 }}>
                        {item.meal.calories} kcal
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Saved Meals List (Add / Edit / Delete / Move / Pin) ── */}
          <MealHistoryList
            meals={activeMeals}
            userId={profile.id}
            title={listHeading}
            selectedDateStr={selectedDateStr}
            todayStr={todayStr}
            yesterdayStr={yesterdayStr}
            pinnedKeys={pinnedKeys}
            onAddMeal={openAddMealModal}
            addMealLabel={isViewingToday ? '+ Add Meal' : `+ Add Meal to ${formatShortDate(selectedDateStr)}`}
            onEditMeal={openEditMealModal}
            onDeleteMeal={handleDeleteMeal}
            onMoveMeal={handleMoveMeal}
            onTogglePin={handleTogglePin}
            onLogAgainToday={handleLogAgainToday}
          />
        </div>
      </div>

      {/* Dedicated Add / Edit Meal Modal (desktop dialog / mobile bottom sheet) */}
      {showMealModal && (
        <PortalModal
          isOpen={showMealModal}
          onClose={closeMealModal}
          labelledBy="nut-meal-modal-title"
          align={isMobileViewport ? 'bottom' : 'center'}
          zIndex={1300}
        >
          <div className="nut-modal-shell">
            {isMobileViewport && <div className="fb-sheet-handle" aria-hidden="true" />}
            <div className="nut-modal-header">
              <div>
                <span className="nut-cal-eyebrow">
                  {formatFullDayLabel(selectedDateStr, todayStr, yesterdayStr)}
                </span>
                <h2
                  id="nut-meal-modal-title"
                  style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 800, color: 'var(--fb-text)' }}
                >
                  {editingMeal
                    ? 'Edit Meal'
                    : isViewingToday
                    ? 'Add Meal to Today'
                    : `Add Meal to ${formatShortDate(selectedDateStr)}`}
                </h2>
              </div>
              <button
                type="button"
                className="fb-sheet-close-btn"
                aria-label="Close meal modal"
                onClick={closeMealModal}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {modalError && (
              <div
                style={{
                  background: 'var(--fb-danger-soft)',
                  border: '1px solid var(--fb-danger-border)',
                  borderRadius: 11,
                  padding: '9px 12px',
                  color: 'var(--fb-danger-text)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
              >
                {modalError}
              </div>
            )}

            {!editingMeal && !modalParsedState && (
              <MealInput
                onMealParsed={handleModalMealParsed}
                isExternalSaved={modalSaved}
              />
            )}

            {(editingMeal || modalParsedState) && (
              <MealReviewCard
                mealTitle={editingMeal ? editingMeal.raw_text : modalParsedState?.rawText}
                initialFoods={editingMeal ? editingMeal.parsed_breakdown : modalParsedState?.foods}
                initialMacros={
                  editingMeal
                    ? {
                        calories: editingMeal.calories,
                        protein: editingMeal.protein,
                        carbs: editingMeal.carbs,
                        fat: editingMeal.fat,
                      }
                    : modalParsedState!.initialTotals
                }
                onSave={handleSaveModalMeal}
                onDiscard={() => {
                  if (editingMeal) {
                    closeMealModal();
                  } else {
                    setModalParsedState(null);
                    setModalSaved(false);
                    setModalError(null);
                  }
                }}
                isSaving={isSaving}
                isSaved={!editingMeal && modalSaved}
                saveButtonLabel={saveCtaLabel}
                editMode={Boolean(editingMeal)}
              />
            )}
          </div>
        </PortalModal>
      )}

      {/* Toast / Undo Delete Bar */}
      {toast && (
        <div className="nut-undo-toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.undoPayload && (
            <button type="button" className="nut-undo-btn" onClick={handleUndoDelete}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
};

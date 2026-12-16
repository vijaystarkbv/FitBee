import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Profile, NutritionProgressUpdate } from '../../types/database.types';
import { supabase } from '../../services/supabaseClient';
import { clock } from '../../services/clock';
import {
  createTargetVersion,
  recordProgressUpdate,
  getRecentProgressUpdates,
  updateProgressAction,
  calculateLiveCaloriePreview,
  evaluateLiveMacroSuitability,
  validateMacroCalorieConsistency,
  ensureTargetMatchesGoalInvariants,
} from '../../services/nutritionTargetService';
import {
  recommendLongitudinalTargets,
  calculateDeterministicTargets,
  LongitudinalRecommendationResult,
} from '../../services/geminiService';
import { getStatementsFromIds } from '../../services/nutritionStatementLibrary';
import { calculateWeeklyAdherenceSummaries } from '../../services/nutritionHistoryService';
import { getTodayDateString } from '../../utils/formatters';

import { PortalModal } from '../common/PortalModal';

interface ProfileSettingsProps {
  profile: Profile;
  userEmail: string;
  onProfileUpdated: () => void;
  onSignOut?: () => void;
  onBack?: () => void;
  backLabel?: string;
}

export const ProfileSettings: React.FC<ProfileSettingsProps> = ({
  profile,
  userEmail,
  onProfileUpdated,
  onSignOut,
  onBack,
  backLabel = 'Back to Settings',
}) => {
  // ── Form State ──
  const [displayName, setDisplayName] = useState<string>(profile.display_name || '');
  const [sex, setSex] = useState<string>((profile.gender || 'male').toLowerCase());
  const [age, setAge] = useState<number | string>(profile.age || 25);
  const [heightCm, setHeightCm] = useState<number | string>(profile.height_cm || 170);
  const [weightKg, setWeightKg] = useState<number | string>(profile.weight_kg || 70);
  const [targetWeightKg, setTargetWeightKg] = useState<number | string>(profile.target_weight_kg || profile.weight_kg || 70);
  const [goal, setGoal] = useState<string>(profile.goal || 'maintain_weight');
  const [activityLevel, setActivityLevel] = useState<string>(profile.activity_level || 'moderate');
  const [heightUnit] = useState<'cm' | 'ft'>(profile.height_unit || 'cm');
  const [weightUnit] = useState<'kg' | 'lbs'>(profile.weight_unit || 'kg');

  // ── Active Target & Editor State ──
  const [activeCalories, setActiveCalories] = useState<number>(profile.target_calories || 2000);
  const [activeProtein, setActiveProtein] = useState<number>(profile.target_protein || 120);
  const [activeCarbs, setActiveCarbs] = useState<number>(profile.target_carbs || 250);
  const [activeFat, setActiveFat] = useState<number>(profile.target_fat || 55);

  // Manual editor inputs
  const [isEditingTargets, setIsEditingTargets] = useState<boolean>(false);
  const [editCalories, setEditCalories] = useState<number | string>(profile.target_calories || 2000);
  const [editProtein, setEditProtein] = useState<number | string>(profile.target_protein || 120);
  const [editCarbs, setEditCarbs] = useState<number | string>(profile.target_carbs || 250);
  const [editFat, setEditFat] = useState<number | string>(profile.target_fat || 55);

  // ── Gemini Recommendation & History State ──
  const [pendingRecommendation, setPendingRecommendation] = useState<LongitudinalRecommendationResult | null>(null);
  const [recentUpdates, setRecentUpdates] = useState<NutritionProgressUpdate[]>([]);
  const [latestProgressId, setLatestProgressId] = useState<string | null>(null);
  const [isGeneratingRec, setIsGeneratingRec] = useState<boolean>(false);
  const [isSavingProfile, setIsSavingProfile] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // ── Weight History Modal State ──
  const [isWeightHistoryModalOpen, setIsWeightHistoryModalOpen] = useState<boolean>(false);
  const [allHistoryUpdates, setAllHistoryUpdates] = useState<NutritionProgressUpdate[]>([]);
  const [selectedPointIndex, setSelectedPointIndex] = useState<number | null>(null);

  // Load recent check-in updates (limit 6 for longitudinal context)
  const loadUpdates = useCallback(async () => {
    if (!profile.id) return;
    try {
      const updates = await getRecentProgressUpdates(profile.id, 6);
      setRecentUpdates(updates);
    } catch (err) {
      console.error('Failed to load recent check-ins:', err);
    }
  }, [profile.id]);

  // Load all check-in updates for weight history graph (limit 50)
  const loadAllHistoryUpdates = useCallback(async () => {
    if (!profile.id) return;
    try {
      const updates = await getRecentProgressUpdates(profile.id, 50);
      setAllHistoryUpdates(updates);
    } catch (err) {
      console.error('Failed to load all history updates:', err);
    }
  }, [profile.id]);

  useEffect(() => {
    loadUpdates();
  }, [loadUpdates]);

  useEffect(() => {
    if (isWeightHistoryModalOpen) {
      loadAllHistoryUpdates();
    }
  }, [isWeightHistoryModalOpen, loadAllHistoryUpdates]);

  // Sync state if profile prop changes & enforce goal invariants
  const [isSavingTarget, setIsSavingTarget] = useState(false);

  useEffect(() => {
    setDisplayName(profile.display_name || '');
    setSex((profile.gender || 'male').toLowerCase());
    setAge(profile.age || 25);
    setHeightCm(profile.height_cm || 170);
    setWeightKg(profile.weight_kg || 70);
    setTargetWeightKg(profile.target_weight_kg || profile.weight_kg || 70);
    setGoal(profile.goal || 'maintain_weight');
    setActivityLevel(profile.activity_level || 'moderate');

    const currentTargets = {
      calories: profile.target_calories || 2000,
      protein: profile.target_protein || 120,
      carbs: profile.target_carbs || 250,
      fat: profile.target_fat || 55,
    };

    // Guarantee that targets never contradict the profile's fitness goal direction
    const invariantCheck = ensureTargetMatchesGoalInvariants(currentTargets, {
      goal: profile.goal || 'maintain_weight',
      gender: profile.gender || undefined,
      sex: profile.gender || undefined,
      age: profile.age || undefined,
      height_cm: profile.height_cm || undefined,
      weight_kg: profile.weight_kg || undefined,
      target_weight_kg: profile.target_weight_kg || undefined,
      activity_level: profile.activity_level || undefined,
    });
    const resolvedTargets = {
      calories: invariantCheck.calories,
      protein: invariantCheck.protein,
      carbs: invariantCheck.carbs,
      fat: invariantCheck.fat,
    };

    setActiveCalories(resolvedTargets.calories);
    setActiveProtein(resolvedTargets.protein);
    setActiveCarbs(resolvedTargets.carbs);
    setActiveFat(resolvedTargets.fat);
    setEditCalories(resolvedTargets.calories);
    setEditProtein(resolvedTargets.protein);
    setEditCarbs(resolvedTargets.carbs);
    setEditFat(resolvedTargets.fat);

    // If targets were repaired to resolve a contradiction, persist repair to DB once
    if (invariantCheck.wasRepaired && profile.id) {
      let cancelled = false;
      (async () => {
        try {
          const { error: repairErr } = await supabase
            .from('profiles')
            .update({
              target_calories: resolvedTargets.calories,
              target_protein: resolvedTargets.protein,
              target_carbs: resolvedTargets.carbs,
              target_fat: resolvedTargets.fat,
              updated_at: clock.now().toISOString(),
            })
            .eq('id', profile.id);
          if (!repairErr && !cancelled) {
            await createTargetVersion(profile.id, resolvedTargets, 'system_invariant_repair');
            onProfileUpdated?.();
          }
        } catch (err: any) {
          console.warn('Failed to persist invariant repair:', err);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [
    profile.id,
    profile.display_name,
    profile.gender,
    profile.age,
    profile.height_cm,
    profile.weight_kg,
    profile.target_weight_kg,
    profile.goal,
    profile.activity_level,
    profile.target_calories,
    profile.target_protein,
    profile.target_carbs,
    profile.target_fat,
  ]);

  // ── Live Previews for Active Target Card ──
  const activeTargetPreview = useMemo(() => {
    return calculateLiveCaloriePreview(activeCalories, {
      weight_kg: Number(weightKg) || Number(profile.weight_kg) || 70,
      height_cm: Number(heightCm) || Number(profile.height_cm) || 170,
      age: Number(age) || Number(profile.age) || 25,
      gender: sex,
      activity_level: activityLevel,
      goal,
    });
  }, [activeCalories, weightKg, heightCm, age, sex, activityLevel, goal, profile.weight_kg, profile.height_cm, profile.age]);

  // ── Live Previews for Manual Target Editor ──
  const liveCaloriePreview = useMemo(() => {
    return calculateLiveCaloriePreview(Number(editCalories) || Number(profile.target_calories) || 2000, {
      weight_kg: Number(weightKg) || Number(profile.weight_kg) || 70,
      height_cm: Number(heightCm) || Number(profile.height_cm) || 170,
      age: Number(age) || Number(profile.age) || 25,
      gender: sex,
      activity_level: activityLevel,
      goal,
    });
  }, [editCalories, weightKg, heightCm, age, sex, activityLevel, goal, profile.target_calories, profile.weight_kg, profile.height_cm, profile.age]);

  const liveMacroSuitability = useMemo(() => {
    const numCalories = Number(editCalories) || 0;
    const numProtein = Number(editProtein) || 0;
    const numCarbs = Number(editCarbs) || 0;
    const numFat = Number(editFat) || 0;
    const numWeight = Number(weightKg) || Number(profile.weight_kg) || 70;

    return evaluateLiveMacroSuitability(
      { protein: numProtein, carbs: numCarbs, fat: numFat },
      numCalories,
      { weight_kg: numWeight, goal }
    );
  }, [editProtein, editCarbs, editFat, weightKg, editCalories, goal, profile.weight_kg]);

  const liveConsistency = useMemo(() => {
    const numCalories = Number(editCalories) || 0;
    const numProtein = Number(editProtein) || 0;
    const numCarbs = Number(editCarbs) || 0;
    const numFat = Number(editFat) || 0;

    return validateMacroCalorieConsistency(numCalories, {
      protein: numProtein,
      carbs: numCarbs,
      fat: numFat,
    });
  }, [editCalories, editProtein, editCarbs, editFat]);

  // ── Auto-balance Helpers ──
  const handleAutoBalanceCarbs = () => {
    const cal = Number(editCalories) || 2000;
    const prot = Number(editProtein) || 0;
    const fat = Number(editFat) || 0;
    const remainingCal = cal - (prot * 4) - (fat * 9);
    const balancedCarbs = Math.max(0, Math.round(remainingCal / 4));
    setEditCarbs(balancedCarbs);
  };

  const handleSyncCaloriesToMacros = () => {
    const prot = Number(editProtein) || 0;
    const carbs = Number(editCarbs) || 0;
    const fat = Number(editFat) || 0;
    const sum = (prot * 4) + (carbs * 4) + (fat * 9);
    setEditCalories(Math.round(sum / 10) * 10);
  };

  // ── 1. Save Profile Changes (Triggers Recalculation if Goal/Activity/Weight Changed) ──
  const handleSaveProfile = async () => {
    setIsSavingProfile(true);
    setFeedback(null);

    const previousWeight = profile.weight_kg || 70;
    const previousTargetWeight = profile.target_weight_kg || profile.weight_kg || 70;
    const previousHeight = profile.height_cm || 170;
    const previousAge = profile.age || 25;

    const parsedWeight = weightKg === '' ? previousWeight : Number(weightKg);
    const parsedTargetWeight = targetWeightKg === '' ? previousTargetWeight : Number(targetWeightKg);
    const parsedHeight = heightCm === '' ? previousHeight : Number(heightCm);
    const parsedAge = age === '' ? previousAge : Number(age);

    const safeWeight = Number.isFinite(parsedWeight) ? parsedWeight : previousWeight;
    const safeTargetWeight = Number.isFinite(parsedTargetWeight) ? parsedTargetWeight : previousTargetWeight;
    const safeHeight = Number.isFinite(parsedHeight) ? parsedHeight : previousHeight;
    const safeAge = Number.isFinite(parsedAge) ? parsedAge : previousAge;

    const cleanWeight = Math.min(300, Math.max(30, Math.round(safeWeight * 10) / 10));
    const cleanTargetWeight = Math.min(300, Math.max(30, Math.round(safeTargetWeight * 10) / 10));
    const cleanHeight = Math.min(250, Math.max(100, Math.round(safeHeight * 10) / 10));
    const cleanAge = Math.min(120, Math.max(12, Math.round(safeAge)));

    setWeightKg(cleanWeight);
    setTargetWeightKg(cleanTargetWeight);
    setHeightCm(cleanHeight);
    setAge(cleanAge);

    const isWeightChanged = Math.abs(cleanWeight - previousWeight) >= 0.1;
    const isGoalChanged = goal !== (profile.goal || 'maintain_weight');
    const isActivityChanged = activityLevel !== (profile.activity_level || 'moderate');

    try {
      // Build profile update object
      const profileUpdates: any = {
        display_name: displayName || null,
        gender: sex,
        age: cleanAge,
        height_cm: cleanHeight,
        weight_kg: cleanWeight,
        target_weight_kg: cleanTargetWeight,
        goal,
        activity_level: activityLevel,
        height_unit: heightUnit,
        weight_unit: weightUnit,
        updated_at: clock.now().toISOString(),
      };

      // If fitness goal or activity level changed, recalculate targets to align with goal!
      const didRecalculateBaseline = isGoalChanged || isActivityChanged;
      if (didRecalculateBaseline) {
        const newBaseline = calculateDeterministicTargets({
          gender: sex as any,
          age: cleanAge,
          height_cm: cleanHeight,
          weight_kg: cleanWeight,
          target_weight_kg: cleanTargetWeight,
          goal: goal as any,
          activity_level: activityLevel as any,
        });

        profileUpdates.target_calories = newBaseline.calories;
        profileUpdates.target_protein = newBaseline.protein;
        profileUpdates.target_carbs = newBaseline.carbs;
        profileUpdates.target_fat = newBaseline.fat;

        setActiveCalories(newBaseline.calories);
        setActiveProtein(newBaseline.protein);
        setActiveCarbs(newBaseline.carbs);
        setActiveFat(newBaseline.fat);
        setEditCalories(newBaseline.calories);
        setEditProtein(newBaseline.protein);
        setEditCarbs(newBaseline.carbs);
        setEditFat(newBaseline.fat);

        if (profile.id) {
          await createTargetVersion(profile.id, newBaseline, 'system_recalculation');
        }
      }

      // 1. Update profiles table
      const { error } = await supabase
        .from('profiles')
        .update(profileUpdates)
        .eq('id', profile.id);

      if (error) throw error;

      // 2. If weight changed, trigger longitudinal recalibration event!
      if (isWeightChanged) {
        setIsGeneratingRec(true);

        const currentActiveCal = profileUpdates.target_calories || activeCalories;
        const currentActiveProt = profileUpdates.target_protein || activeProtein;
        const currentActiveCarb = profileUpdates.target_carbs || activeCarbs;
        const currentActiveFat = profileUpdates.target_fat || activeFat;
        const currentTargetSource = didRecalculateBaseline
          ? 'system_recalculation'
          : (recentUpdates[0]?.target_source_at_time || 'onboarding');

        // Record progress update event
        const progressUpdate = await recordProgressUpdate({
          user_id: profile.id,
          weight: cleanWeight,
          previous_weight: previousWeight,
          target_calories_at_time: currentActiveCal,
          target_protein_at_time: currentActiveProt,
          target_carbs_at_time: currentActiveCarb,
          target_fat_at_time: currentActiveFat,
          target_source_at_time: currentTargetSource,
        });

        setLatestProgressId(progressUpdate.id);
        const latestUpdates = await getRecentProgressUpdates(profile.id, 6);
        const priorUpdates = latestUpdates.filter((u) => u.id !== progressUpdate.id);
        setRecentUpdates(latestUpdates);
        await loadAllHistoryUpdates();

        // Determine evaluation period: from earliest recent update (or 14 days ago) up to today
        const todayStr = progressUpdate.recorded_at
          ? progressUpdate.recorded_at.split('T')[0]
          : getTodayDateString();

        let startPeriodStr = '';
        if (priorUpdates.length > 0) {
          const sorted = [...priorUpdates].sort(
            (a, b) =>
              new Date(a.recorded_at || a.date || '').getTime() -
              new Date(b.recorded_at || b.date || '').getTime()
          );
          const earliest = sorted[0];
          startPeriodStr = earliest.recorded_at
            ? earliest.recorded_at.split('T')[0]
            : (earliest.date || todayStr);
        }

        if (!startPeriodStr || startPeriodStr === todayStr) {
          const d = new Date(todayStr + 'T00:00:00');
          d.setDate(d.getDate() - 14);
          startPeriodStr = d.toISOString().split('T')[0];
        }

        // Calculate weekly adherence summaries for this period
        const adherenceHistory = await calculateWeeklyAdherenceSummaries(
          profile.id,
          startPeriodStr,
          todayStr,
          profile
        );

        if (import.meta.env.DEV) {
          console.log('[FitBee] Gemini Nutrition Adherence Context:', {
            period: `${startPeriodStr} to ${todayStr}`,
            weeksCount: adherenceHistory.length,
            adherenceHistory,
          });
        }

        // Call Gemini for longitudinal recommendation
        const recommendation = await recommendLongitudinalTargets({
          profile: {
            sex,
            age: cleanAge,
            height: cleanHeight,
            current_weight: cleanWeight,
            target_weight: cleanTargetWeight,
            goal,
            activity_level: activityLevel,
          },
          active_target: {
            calories: currentActiveCal,
            protein_g: currentActiveProt,
            carbs_g: currentActiveCarb,
            fat_g: currentActiveFat,
            source:
              currentTargetSource === 'gemini_recommendation'
                ? 'gemini_recommendation'
                : currentTargetSource === 'user_override'
                  ? 'user_override'
                  : 'onboarding',
          },
          recent_updates: [
            ...priorUpdates.map((u) => ({
              date: u.recorded_at ? u.recorded_at.split('T')[0] : (u.date || getTodayDateString()),
              weight: Number(u.weight_kg ?? u.weight ?? 70),
              previous_weight: u.previous_weight_kg ?? u.previous_weight ?? undefined,
              target_calories_at_time: Number(u.active_target_calories ?? u.target_calories_at_time ?? 2000),
              target_protein_at_time: Number(u.active_target_protein ?? u.target_protein_at_time ?? 120),
              target_carbs_at_time: Number(u.active_target_carbs ?? u.target_carbs_at_time ?? 250),
              target_fat_at_time: Number(u.active_target_fat ?? u.target_fat_at_time ?? 55),
              target_source_at_time: u.target_source_at_time || 'onboarding',
              user_action: u.user_action,
            })),
            {
              date: progressUpdate.recorded_at ? progressUpdate.recorded_at.split('T')[0] : getTodayDateString(),
              weight: Number(progressUpdate.weight_kg ?? progressUpdate.weight ?? cleanWeight),
              previous_weight: progressUpdate.previous_weight_kg ?? progressUpdate.previous_weight ?? previousWeight,
              target_calories_at_time: Number(progressUpdate.active_target_calories ?? progressUpdate.target_calories_at_time ?? currentActiveCal),
              target_protein_at_time: Number(progressUpdate.active_target_protein ?? progressUpdate.target_protein_at_time ?? currentActiveProt),
              target_carbs_at_time: Number(progressUpdate.active_target_carbs ?? progressUpdate.target_carbs_at_time ?? currentActiveCarb),
              target_fat_at_time: Number(progressUpdate.active_target_fat ?? progressUpdate.target_fat_at_time ?? currentActiveFat),
            },
          ],
          adherence_history: adherenceHistory,
        });

        setPendingRecommendation(recommendation);
        setIsGeneratingRec(false);
        setFeedback({
          type: 'success',
          message: '✓ Weight update saved! FitBee generated a new nutrition recommendation below.',
        });
      } else if (isGoalChanged || isActivityChanged) {
        setFeedback({
          type: 'success',
          message: '✓ Goal updated! Nutrition targets recalibrated to match your new fitness goal.',
        });
      } else {
        setFeedback({
          type: 'success',
          message: '✓ Profile updated successfully.',
        });
      }

      onProfileUpdated();
    } catch (err: any) {
      console.error('Save profile error:', err);
      setFeedback({
        type: 'error',
        message: err.message || 'Failed to update profile.',
      });
      setIsGeneratingRec(false);
    } finally {
      setIsSavingProfile(false);
    }
  };

  // ── 2. Accept Recommendation ──
  const handleAcceptRecommendation = async () => {
    if (!pendingRecommendation || !profile.id || isSavingTarget) return;
    setIsSavingTarget(true);

    try {
      const newTargets = {
        calories: pendingRecommendation.recommended_calories,
        protein: pendingRecommendation.recommended_protein_g,
        carbs: pendingRecommendation.recommended_carbs_g,
        fat: pendingRecommendation.recommended_fat_g,
      };

      // Create new immutable target version
      await createTargetVersion(profile.id, newTargets, 'gemini_recommendation');

      // Update local and profile state
      setActiveCalories(newTargets.calories);
      setActiveProtein(newTargets.protein);
      setActiveCarbs(newTargets.carbs);
      setActiveFat(newTargets.fat);
      setEditCalories(newTargets.calories);
      setEditProtein(newTargets.protein);
      setEditCarbs(newTargets.carbs);
      setEditFat(newTargets.fat);

      // Record action on progress update
      if (latestProgressId) {
        await updateProgressAction(profile.id, latestProgressId, 'accepted');
      }

      setPendingRecommendation(null);
      setFeedback({
        type: 'success',
        message: '✓ Recommendation applied! Your new targets are now active.',
      });
      onProfileUpdated();
    } catch (err: any) {
      console.error('Accept recommendation error:', err);
      setFeedback({ type: 'error', message: err.message || 'Failed to apply recommendation.' });
    } finally {
      setIsSavingTarget(false);
    }
  };

  // ── 3. Keep Current Targets ──
  const handleKeepCurrent = async () => {
    if (isSavingTarget) return;
    setIsSavingTarget(true);
    try {
      if (latestProgressId && profile.id) {
        await updateProgressAction(profile.id, latestProgressId, 'rejected');
      }
      setPendingRecommendation(null);
      setFeedback({
        type: 'success',
        message: 'Kept your current nutrition targets.',
      });
    } catch (err: any) {
      console.error('Keep current targets error:', err);
      setFeedback({ type: 'error', message: err.message || 'Failed to save target choice.' });
    } finally {
      setIsSavingTarget(false);
    }
  };

  // ── 4. Customize from Recommendation ──
  const handleCustomizeFromRecommendation = () => {
    if (pendingRecommendation) {
      setEditCalories(pendingRecommendation.recommended_calories);
      setEditProtein(pendingRecommendation.recommended_protein_g);
      setEditCarbs(pendingRecommendation.recommended_carbs_g);
      setEditFat(pendingRecommendation.recommended_fat_g);
    }
    setIsEditingTargets(true);
  };

  // ── 5. Save Custom Manual Target ──
  const handleSaveCustomTarget = async () => {
    if (!profile.id || isSavingTarget) return;
    setIsSavingTarget(true);

    try {
      const prevCal = profile.target_calories || 2000;
      const prevProt = profile.target_protein || 120;
      const prevCarbs = profile.target_carbs || 250;
      const prevFat = profile.target_fat || 55;

      const numCal = editCalories === '' ? prevCal : Number(editCalories);
      const numProt = editProtein === '' ? prevProt : Number(editProtein);
      const numCarbs = editCarbs === '' ? prevCarbs : Number(editCarbs);
      const numFat = editFat === '' ? prevFat : Number(editFat);

      const cleanCal = Math.max(800, Math.min(6000, Math.round(Number.isFinite(numCal) ? numCal : prevCal)));
      const cleanProt = Math.max(20, Math.min(500, Math.round(Number.isFinite(numProt) ? numProt : prevProt)));
      const cleanCarbs = Math.max(20, Math.min(800, Math.round(Number.isFinite(numCarbs) ? numCarbs : prevCarbs)));
      const cleanFat = Math.max(10, Math.min(300, Math.round(Number.isFinite(numFat) ? numFat : prevFat)));

      setEditCalories(cleanCal);
      setEditProtein(cleanProt);
      setEditCarbs(cleanCarbs);
      setEditFat(cleanFat);

      const customTargets = {
        calories: cleanCal,
        protein: cleanProt,
        carbs: cleanCarbs,
        fat: cleanFat,
      };

      // Create new target version with user_override
      await createTargetVersion(profile.id, customTargets, 'user_override');

      setActiveCalories(customTargets.calories);
      setActiveProtein(customTargets.protein);
      setActiveCarbs(customTargets.carbs);
      setActiveFat(customTargets.fat);

      if (latestProgressId) {
        await updateProgressAction(profile.id, latestProgressId, 'manual_override', customTargets);
      }

      setIsEditingTargets(false);
      setPendingRecommendation(null);
      setFeedback({
        type: 'success',
        message: '✓ Custom targets saved! Active as of today.',
      });
      onProfileUpdated();
    } catch (err: any) {
      console.error('Save custom target error:', err);
      setFeedback({ type: 'error', message: err.message || 'Failed to save targets.' });
    } finally {
      setIsSavingTarget(false);
    }
  };

  // Predefined statement human-readable details
  const recommendationStatements = useMemo(() => {
    if (!pendingRecommendation) return [];
    return getStatementsFromIds(pendingRecommendation.statement_ids);
  }, [pendingRecommendation]);

  // ── SVG Weight Graph Calculations ──
  const graphData = useMemo(() => {
    const currentWeightNum = Number(weightKg) || Number(profile.weight_kg) || 70;
    const currentTargetWeightNum = Number(targetWeightKg) || Number(profile.target_weight_kg) || Number(profile.weight_kg) || 70;

    // Collect all chronological entries
    const points: Array<{ date: string; weight: number; target: number; delta?: number; raw: NutritionProgressUpdate }> = [];

    // Reverse allHistoryUpdates to ensure chronological (oldest to newest)
    const list = [...allHistoryUpdates];
    list.forEach((u) => {
      const w = Number(u.weight_kg ?? u.weight ?? 0);
      const prevW = u.previous_weight_kg ?? u.previous_weight;
      const d = prevW !== undefined ? w - prevW : undefined;
      const dateStr = u.recorded_at ? u.recorded_at.split('T')[0] : (u.date || '');
      if (w > 0) {
        points.push({
          date: dateStr,
          weight: w,
          target: currentTargetWeightNum,
          delta: d,
          raw: u,
        });
      }
    });

    // If no updates in DB but current weight exists, provide single point
    if (points.length === 0 && currentWeightNum > 0) {
      points.push({
        date: getTodayDateString(),
        weight: currentWeightNum,
        target: currentTargetWeightNum,
        raw: {} as any,
      });
    }

    if (points.length === 0) {
      return { isEmpty: true, points: [], targetY: 105, minY: 50, maxY: 100, coords: [] };
    }

    const weights = points.map((p) => p.weight);
    weights.push(currentTargetWeightNum);

    const minWeight = Math.min(...weights);
    const maxWeight = Math.max(...weights);
    const buffer = Math.max(1.5, (maxWeight - minWeight) * 0.15);
    const minY = Math.floor(minWeight - buffer);
    const maxY = Math.ceil(maxWeight + buffer);
    const yRange = Math.max(1, maxY - minY);

    // SVG coordinate space: width 460, height 210
    // Padding: left 45, right 25, top 25, bottom 35
    const left = 45;
    const right = 435;
    const top = 25;
    const bottom = 175;
    const plotW = right - left;
    const plotH = bottom - top;

    const targetY = top + ((maxY - currentTargetWeightNum) / yRange) * plotH;

    const coords = points.map((p, idx) => {
      const x = points.length === 1 ? left + plotW / 2 : left + (idx / (points.length - 1)) * plotW;
      const y = top + ((maxY - p.weight) / yRange) * plotH;
      return { ...p, x, y, idx };
    });

    const polylineStr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaStr = coords.length > 1
      ? `${polylineStr} ${coords[coords.length - 1].x.toFixed(1)},${bottom} ${coords[0].x.toFixed(1)},${bottom}`
      : '';

    return {
      isEmpty: false,
      points,
      targetY,
      minY,
      maxY,
      coords,
      polylineStr,
      areaStr,
      left,
      right,
      top,
      bottom,
      plotW,
      plotH,
    };
  }, [allHistoryUpdates, weightKg, targetWeightKg]);

  return (
    <div
      style={{
        maxWidth: 'var(--fb-page-max-width)',
        margin: '0 auto',
        padding: '20px 16px 100px',
        fontFamily: "'Inter', sans-serif",
        boxSizing: 'border-box',
      }}
    >
      {/* ── Top Bar ── */}
      {onBack && (
        <button
          onClick={onBack}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            background: 'none',
            border: 'none',
            fontSize: 13,
            fontWeight: 600,
            color: 'var(--fb-accent-text)',
            cursor: 'pointer',
            padding: '2px 0 14px',
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          {backLabel}
        </button>
      )}

      <div style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 4px', letterSpacing: '-0.3px' }}>
          Profile & Nutrition Targets
        </h1>
        <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: 0, lineHeight: 1.4 }}>
          Manage your body metrics, track periodic weight check-ins, and evolve your nutrition targets.
          {userEmail && <span style={{ display: 'block', marginTop: 2, fontSize: 11, color: 'var(--fb-text-muted)' }}>{userEmail}</span>}
        </p>
      </div>

      {/* ── Feedback Message ── */}
      {feedback && (
        <div
          style={{
            marginBottom: 14,
            padding: '9px 12px',
            borderRadius: 8,
            fontSize: 12,
            fontWeight: 500,
            background: feedback.type === 'success' ? 'var(--fb-success-soft)' : 'var(--fb-danger-soft)',
            border: `1px solid ${feedback.type === 'success' ? 'var(--fb-success)' : 'var(--fb-danger)'}`,
            color: feedback.type === 'success' ? 'var(--fb-success-text)' : 'var(--fb-danger-text)',
          }}
        >
          {feedback.message}
        </div>
      )}

      <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
        {/* Left Column: Active Nutrition Target & Gemini Recalibration */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ── 1. ACTIVE NUTRITION TARGET CARD ── */}
      <div
        className="hd-card"
        style={{
          background: 'var(--fb-surface)',
          borderRadius: 14,
          border: '1px solid var(--fb-border)',
          padding: '16px 18px',
          boxShadow: 'var(--fb-shadow-card)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
          <div>
            <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--fb-accent-text)' }}>
              Active Target
            </span>
            <h3 style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 700, color: 'var(--fb-text)' }}>
              {activeCalories} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fb-text-secondary)' }}>kcal / day</span>
            </h3>

            {/* Live Subtitle Badge matching authoritative goal invariants */}
            {activeTargetPreview && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 12,
                    background: activeTargetPreview.isMismatch ? 'var(--fb-danger-soft)' : 'var(--fb-info-soft)',
                    color: activeTargetPreview.isMismatch ? 'var(--fb-danger-text)' : 'var(--fb-info)',
                    border: `1px solid ${activeTargetPreview.isMismatch ? 'var(--fb-danger)' : 'var(--fb-info)'}`,
                  }}
                >
                  {activeTargetPreview.paceLabel}
                </span>
                <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                  Est. TDEE: {activeTargetPreview.tdee} kcal ({activeTargetPreview.dailySurplusDeficit >= 0 ? '+' : ''}{activeTargetPreview.dailySurplusDeficit} kcal/day)
                </span>
              </div>
            )}
          </div>

          <button
            onClick={() => setIsEditingTargets(!isEditingTargets)}
            style={{
              padding: '5px 10px',
              borderRadius: 8,
              border: '1px solid var(--fb-accent)',
              background: isEditingTargets ? 'var(--fb-accent)' : 'var(--fb-surface)',
              color: isEditingTargets ? 'var(--fb-accent-on)' : 'var(--fb-accent-text)',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            {isEditingTargets ? 'Cancel Edit' : 'Customize Targets'}
          </button>
        </div>

        {/* Macro Chips */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <div style={{ background: 'var(--fb-surface-2)', borderRadius: 8, padding: '8px 10px', textAlign: 'center', border: '1px solid var(--fb-border)' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>Protein</span>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)', marginTop: 1 }}>{activeProtein}g</div>
          </div>
          <div style={{ background: 'var(--fb-surface-2)', borderRadius: 8, padding: '8px 10px', textAlign: 'center', border: '1px solid var(--fb-border)' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>Carbs</span>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)', marginTop: 1 }}>{activeCarbs}g</div>
          </div>
          <div style={{ background: 'var(--fb-surface-2)', borderRadius: 8, padding: '8px 10px', textAlign: 'center', border: '1px solid var(--fb-border)' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>Fat</span>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)', marginTop: 1 }}>{activeFat}g</div>
          </div>
        </div>

        {/* ── DYNAMIC MANUAL MACRO EDITOR (Expandable) ── */}
        {isEditingTargets && (
          <div
            style={{
              marginTop: 14,
              paddingTop: 14,
              borderTop: '1px solid var(--fb-border)',
            }}
          >
            <h4 style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 10px' }}>
              Custom Target Editor
            </h4>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
                  Calories (kcal)
                </label>
                <input
                  type="number"
                  id="fitbee-edit-calories-input"
                  value={editCalories}
                  onChange={(e) => setEditCalories(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '7px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--fb-border-strong)',
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--fb-text)',
                    background: 'var(--fb-surface-2)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
                  Protein (g)
                </label>
                <input
                  type="number"
                  id="fitbee-edit-protein-input"
                  value={editProtein}
                  onChange={(e) => setEditProtein(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '7px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--fb-border-strong)',
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--fb-text)',
                    background: 'var(--fb-surface-2)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
                  Carbs (g)
                </label>
                <input
                  type="number"
                  id="fitbee-edit-carbs-input"
                  value={editCarbs}
                  onChange={(e) => setEditCarbs(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '7px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--fb-border-strong)',
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--fb-text)',
                    background: 'var(--fb-surface-2)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
                  Fat (g)
                </label>
                <input
                  type="number"
                  id="fitbee-edit-fat-input"
                  value={editFat}
                  onChange={(e) => setEditFat(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '7px 9px',
                    borderRadius: 6,
                    border: '1px solid var(--fb-border-strong)',
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--fb-text)',
                    background: 'var(--fb-surface-2)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>

            {/* Live Calorie & Weight Change Preview */}
            <div
              style={{
                background: 'var(--fb-surface-2)',
                border: '1px solid var(--fb-border)',
                borderRadius: 8,
                padding: '10px 12px',
                marginBottom: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text)' }}>
                  Projected Pace:
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 12,
                    background: liveCaloriePreview.isMismatch ? 'var(--fb-danger-soft)' : 'var(--fb-info-soft)',
                    color: liveCaloriePreview.isMismatch ? 'var(--fb-danger-text)' : 'var(--fb-info)',
                  }}
                >
                  {liveCaloriePreview.paceLabel}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)', lineHeight: 1.4 }}>
                Est. TDEE: <strong>{liveCaloriePreview.tdee} kcal</strong> ({liveCaloriePreview.dailySurplusDeficit >= 0 ? '+' : ''}{liveCaloriePreview.dailySurplusDeficit} kcal/day). Estimated bodyweight change: <strong>~{liveCaloriePreview.estimatedMonthlyChangeKg} kg / month</strong>.
              </div>
            </div>

            {/* Dynamic Macro Suitability Badges */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: 6,
                  background: liveMacroSuitability.protein.isOptimal ? 'var(--fb-success-soft)' : 'var(--fb-warning-soft)',
                  color: liveMacroSuitability.protein.isOptimal ? 'var(--fb-success-text)' : 'var(--fb-warning-text)',
                  border: `1px solid ${liveMacroSuitability.protein.isOptimal ? 'var(--fb-success)' : 'var(--fb-warning)'}`,
                }}
              >
                Protein: {liveMacroSuitability.protein.gPerKg} g/kg ({liveMacroSuitability.protein.label})
              </span>

              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: 6,
                  background: liveMacroSuitability.fat.isOptimal ? 'var(--fb-success-soft)' : 'var(--fb-warning-soft)',
                  color: liveMacroSuitability.fat.isOptimal ? 'var(--fb-success-text)' : 'var(--fb-warning-text)',
                  border: `1px solid ${liveMacroSuitability.fat.isOptimal ? 'var(--fb-success)' : 'var(--fb-warning)'}`,
                }}
              >
                Fat: {liveMacroSuitability.fat.percentage}% of calories ({liveMacroSuitability.fat.label})
              </span>

              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: 6,
                  background: liveMacroSuitability.carbs.isOptimal ? 'var(--fb-success-soft)' : 'var(--fb-warning-soft)',
                  color: liveMacroSuitability.carbs.isOptimal ? 'var(--fb-success-text)' : 'var(--fb-warning-text)',
                  border: `1px solid ${liveMacroSuitability.carbs.isOptimal ? 'var(--fb-success)' : 'var(--fb-warning)'}`,
                }}
              >
                Carbs: {liveMacroSuitability.carbs.label}
              </span>
            </div>

            {/* Mathematical Consistency Warning / Info */}
            <div
              style={{
                fontSize: 11,
                padding: '7px 10px',
                borderRadius: 8,
                marginBottom: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: liveConsistency.isValid ? 'var(--fb-success-soft)' : 'var(--fb-warning-soft)',
                border: `1px solid ${liveConsistency.isValid ? 'var(--fb-success)' : 'var(--fb-warning)'}`,
                color: liveConsistency.isValid ? 'var(--fb-success-text)' : 'var(--fb-warning-text)',
              }}
            >
              <span>{liveConsistency.message}</span>
              {!liveConsistency.isValid && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    onClick={handleAutoBalanceCarbs}
                    style={{
                      padding: '2px 7px',
                      fontSize: 10,
                      fontWeight: 600,
                      borderRadius: 4,
                      background: 'var(--fb-warning)',
                      color: '#FFFFFF',
                      border: 'none',
                      cursor: 'pointer',
                    }}
                  >
                    Balance Carbs
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncCaloriesToMacros}
                    style={{
                      padding: '2px 7px',
                      fontSize: 10,
                      fontWeight: 600,
                      borderRadius: 4,
                      background: 'var(--fb-surface-subtle)',
                      color: 'var(--fb-text)',
                      border: '1px solid var(--fb-border-strong)',
                      cursor: 'pointer',
                    }}
                  >
                    Sync Cals
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={handleSaveCustomTarget}
                disabled={isSavingTarget}
                style={{
                  flex: 1,
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'var(--fb-accent)',
                  color: 'var(--fb-accent-on)',
                  fontSize: 12,
                  fontWeight: 600,
                  border: 'none',
                  cursor: isSavingTarget ? 'not-allowed' : 'pointer',
                  opacity: isSavingTarget ? 0.65 : 1,
                }}
              >
                {isSavingTarget ? 'Saving...' : 'Save As Active Target'}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingTargets(false)}
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'var(--fb-surface-subtle)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 12,
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── 2. GEMINI RECALIBRATION CARD (When Weight Update Occurs) ── */}
      {isGeneratingRec && (
        <div
          style={{
            background: 'var(--fb-accent-soft)',
            border: '1px solid var(--fb-border-strong)',
            borderRadius: 14,
            padding: 16,
            textAlign: 'center',
            color: 'var(--fb-accent-text)',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          <div style={{ fontSize: 18, marginBottom: 4 }}>✨</div>
          FitBee AI is evaluating your progress and recalibrating nutrition recommendations...
        </div>
      )}

      {pendingRecommendation && !isGeneratingRec && (
        <div
          id="fitbee-gemini-recalibration-card"
          style={{
            background: 'var(--fb-accent-soft)',
            border: '2px solid var(--fb-accent)',
            borderRadius: 14,
            padding: 16,
            boxShadow: 'var(--fb-shadow-card)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 16 }}>✨</span>
            <div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>
                FitBee Recommended Recalibration
              </h3>
              <p style={{ margin: 0, fontSize: 11, color: 'var(--fb-accent-text)' }}>
                Based on your latest weight check-in and trajectory history
              </p>
            </div>
          </div>

          {/* Recommended Numbers */}
          <div
            style={{
              background: 'var(--fb-surface)',
              borderRadius: 10,
              padding: 12,
              border: '1px solid var(--fb-border)',
              marginBottom: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>Recommended Calories:</span>
              <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-accent-text)' }}>
                {pendingRecommendation.recommended_calories} <span style={{ fontSize: 11, fontWeight: 500 }}>kcal</span>
              </span>
            </div>

            <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--fb-text-secondary)' }}>
              <span>Protein: <strong>{pendingRecommendation.recommended_protein_g}g</strong></span>
              <span>•</span>
              <span>Carbs: <strong>{pendingRecommendation.recommended_carbs_g}g</strong></span>
              <span>•</span>
              <span>Fat: <strong>{pendingRecommendation.recommended_fat_g}g</strong></span>
            </div>
          </div>

          {/* Mapped Predefined Statements (Zero Hallucinations, 100% Deterministic Text) */}
          <div style={{ marginBottom: 14 }}>
            <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--fb-accent-text)' }}>
              FitBee Assessment:
            </span>
            <div style={{ marginTop: 5, display: 'flex', flexDirection: 'column', gap: 5 }}>
              {recommendationStatements.map((stmt) => (
                <div
                  key={stmt.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 6,
                    fontSize: 11,
                    color: 'var(--fb-text)',
                    lineHeight: 1.4,
                  }}
                >
                  <span style={{ color: 'var(--fb-accent-text)', fontWeight: 700 }}>•</span>
                  <span>{stmt.text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Decision Buttons */}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              id="fitbee-accept-rec-btn"
              onClick={handleAcceptRecommendation}
              disabled={isSavingTarget}
              style={{
                flex: 1,
                padding: '9px 12px',
                borderRadius: 8,
                background: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                fontSize: 12,
                fontWeight: 600,
                border: 'none',
                cursor: isSavingTarget ? 'not-allowed' : 'pointer',
                opacity: isSavingTarget ? 0.65 : 1,
              }}
            >
              {isSavingTarget ? 'Saving...' : 'Use Recommendation'}
            </button>
            <button
              type="button"
              onClick={handleCustomizeFromRecommendation}
              disabled={isSavingTarget}
              style={{
                padding: '9px 10px',
                borderRadius: 8,
                background: 'var(--fb-surface)',
                color: 'var(--fb-accent-text)',
                fontSize: 12,
                fontWeight: 600,
                border: '1px solid var(--fb-border-strong)',
                cursor: isSavingTarget ? 'not-allowed' : 'pointer',
                opacity: isSavingTarget ? 0.65 : 1,
              }}
            >
              Customize
            </button>
            <button
              type="button"
              onClick={handleKeepCurrent}
              disabled={isSavingTarget}
              style={{
                padding: '9px 10px',
                borderRadius: 8,
                background: 'var(--fb-surface-subtle)',
                color: 'var(--fb-text-secondary)',
                fontSize: 12,
                fontWeight: 600,
                border: 'none',
                cursor: isSavingTarget ? 'not-allowed' : 'pointer',
                opacity: isSavingTarget ? 0.65 : 1,
              }}
            >
              Keep Current
            </button>
          </div>
        </div>
      )}
        </div>

        {/* Right Column: Body Stats & Recent Weight Check-ins */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ── 3. EDITABLE PROFILE & WEIGHT SECTION ── */}
      <div
        className="hd-card"
        style={{
          background: 'var(--fb-surface)',
          borderRadius: 14,
          border: '1px solid var(--fb-border)',
          padding: '16px 18px',
          boxShadow: 'var(--fb-shadow-card)',
        }}
      >
        <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 14px' }}>
          Body Stats & Goal Settings
        </h3>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: 12 }}>
          {/* Display Name */}
          <div style={{ gridColumn: 'span 2' }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Display Name
            </label>
            <input
              type="text"
              id="fitbee-display-name-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                background: 'var(--fb-surface-2)',
                fontSize: 13,
                color: 'var(--fb-text)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Biological Sex */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Biological Sex
            </label>
            <select
              value={sex}
              onChange={(e) => setSex(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                fontSize: 13,
                color: 'var(--fb-text)',
                background: 'var(--fb-surface-2)',
                boxSizing: 'border-box',
              }}
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
          </div>

          {/* Age */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Age (years)
            </label>
            <input
              type="number"
              value={age}
              min={12}
              max={100}
              onChange={(e) => setAge(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                background: 'var(--fb-surface-2)',
                fontSize: 13,
                color: 'var(--fb-text)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Height */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Height (cm)
            </label>
            <input
              type="number"
              step="0.1"
              value={heightCm}
              min={100}
              max={250}
              onChange={(e) => setHeightCm(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                background: 'var(--fb-surface-2)',
                fontSize: 13,
                color: 'var(--fb-text)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Current Weight (Check-in Trigger) */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-accent-text)', marginBottom: 3 }}>
              Current Weight (kg) ★
            </label>
            <input
              type="number"
              step="0.1"
              id="fitbee-current-weight-input"
              value={weightKg}
              min={30}
              max={300}
              onChange={(e) => setWeightKg(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '2px solid var(--fb-accent)',
                background: 'var(--fb-surface-2)',
                fontSize: 13,
                fontWeight: 700,
                color: 'var(--fb-text)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Target Goal Weight */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Target Goal Weight (kg)
            </label>
            <input
              type="number"
              step="0.1"
              value={targetWeightKg}
              min={30}
              max={300}
              onChange={(e) => setTargetWeightKg(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                background: 'var(--fb-surface-2)',
                fontSize: 13,
                color: 'var(--fb-text)',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Goal Dropdown */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Fitness Goal
            </label>
            <select
              id="fitbee-goal-select"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                fontSize: 13,
                color: 'var(--fb-text)',
                background: 'var(--fb-surface-2)',
                boxSizing: 'border-box',
              }}
            >
              <option value="lose_fat">Lose Fat & Lean Down</option>
              <option value="lose_weight">Lose Weight</option>
              <option value="gain_muscle">Build Muscle (Hypertrophy)</option>
              <option value="gain_weight">Gain Weight</option>
              <option value="maintain_weight">Maintain Weight</option>
              <option value="improve_fitness">Improve Fitness & Energy</option>
            </select>
          </div>

          {/* Activity Level Dropdown */}
          <div style={{ gridColumn: 'span 2' }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fb-text-secondary)', marginBottom: 3 }}>
              Daily Activity Level
            </label>
            <select
              value={activityLevel}
              onChange={(e) => setActivityLevel(e.target.value)}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-border-strong)',
                fontSize: 13,
                color: 'var(--fb-text)',
                background: 'var(--fb-surface-2)',
                boxSizing: 'border-box',
              }}
            >
              <option value="sedentary">Sedentary (Little/no exercise)</option>
              <option value="light">Lightly Active (1–3 days / week)</option>
              <option value="moderate">Moderately Active (3–5 days / week)</option>
              <option value="active">Very Active (6–7 days / week)</option>
            </select>
          </div>
        </div>

        <button
          type="button"
          id="fitbee-save-profile-btn"
          onClick={handleSaveProfile}
          disabled={isSavingProfile}
          style={{
            width: '100%',
            padding: '10px 14px',
            borderRadius: 8,
            background: 'var(--fb-accent)',
            color: 'var(--fb-accent-on)',
            fontSize: 13,
            fontWeight: 600,
            border: 'none',
            cursor: isSavingProfile ? 'not-allowed' : 'pointer',
            opacity: isSavingProfile ? 0.7 : 1,
            transition: 'all 0.15s ease',
          }}
        >
          {isSavingProfile ? 'Saving Changes...' : 'Save Profile Changes'}
        </button>
      </div>

      {/* ── 4. RECENT CHECK-IN TRAJECTORY HISTORY ── */}
      <div
        className="hd-card"
        style={{
          background: 'var(--fb-surface)',
          borderRadius: 14,
          border: '1px solid var(--fb-border)',
          padding: '16px 18px',
          boxShadow: 'var(--fb-shadow-card)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: recentUpdates.length > 0 ? 12 : 6 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
            Recent Weight Check-ins ({recentUpdates.length})
          </h3>
          <button
            type="button"
            id="fitbee-view-weight-history-btn"
            onClick={() => setIsWeightHistoryModalOpen(true)}
              style={{
                padding: '5px 10px',
                borderRadius: 7,
                border: '1px solid var(--fb-accent)',
                background: 'var(--fb-accent-soft)',
                color: 'var(--fb-accent-text)',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                transition: 'all 0.15s ease',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 3v18h18" />
                <path d="m19 9-5 5-4-4-3 3" />
              </svg>
              View Weight History
            </button>
          </div>

        {recentUpdates.length === 0 ? (
          <div style={{ padding: '6px 0', fontSize: 12, color: 'var(--fb-text-secondary)' }}>
            No recent check-ins logged. Enter your current weight in Body Stats above to log a check-in.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {recentUpdates.map((u, idx) => {
              const currentWeight = u.weight_kg ?? u.weight ?? 0;
              const prevWeight = u.previous_weight_kg ?? u.previous_weight;
              const delta = prevWeight !== undefined ? currentWeight - prevWeight : 0;
              return (
                <div
                  key={u.id || idx}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '7px 10px',
                    borderRadius: 7,
                    background: 'var(--fb-surface-2)',
                    border: '1px solid var(--fb-border)',
                    fontSize: 11,
                  }}
                >
                  <div>
                    <span style={{ fontWeight: 600, color: 'var(--fb-text)' }}>{(u.recorded_at ? u.recorded_at.split('T')[0] : u.date) || 'Check-in'}</span>
                    <span style={{ color: 'var(--fb-text-secondary)', marginLeft: 8 }}>
                      Target: {u.active_target_calories ?? u.target_calories_at_time ?? 2000} kcal
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, color: 'var(--fb-text)' }}>{currentWeight} kg</span>
                    {prevWeight !== undefined && (
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: 10,
                          color: delta < 0 ? 'var(--fb-success-text)' : delta > 0 ? 'var(--fb-warning-text)' : 'var(--fb-text-secondary)',
                        }}
                      >
                        {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)} kg
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
        </div>
      </div>

      {/* ── 5. WEIGHT CHECK-IN HISTORY MODAL ── */}
      {isWeightHistoryModalOpen && (
        <PortalModal
          isOpen={isWeightHistoryModalOpen}
          onClose={() => setIsWeightHistoryModalOpen(false)}
          ariaLabel="Weight History"
          zIndex={1250}
          align="center"
        >
          <div
            id="fitbee-weight-history-modal"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'var(--fb-surface)',
              borderRadius: 24,
              width: '100%',
              maxWidth: 520,
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: 24,
              boxShadow: 'var(--fb-shadow-modal)',
              border: '1px solid var(--fb-border)',
              animation: 'scaleIn 220ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>
                  Weight Check-In History
                </h2>
                <p style={{ fontSize: 12, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>
                  Progress trajectory and target adjustments over time
                </p>
              </div>

              <button
                type="button"
                id="fitbee-close-weight-history-modal"
                onClick={() => setIsWeightHistoryModalOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--fb-text-secondary)',
                  cursor: 'pointer',
                  padding: 4,
                  borderRadius: 6,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Quick Metrics Header Bar */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 8,
                background: 'var(--fb-surface-2)',
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--fb-border)',
                marginBottom: 16,
              }}
            >
              <div>
                <div style={{ fontSize: 10, color: 'var(--fb-text-secondary)', fontWeight: 600, textTransform: 'uppercase' }}>Current</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>{weightKg} kg</div>
              </div>
              <div>
                <div style={{ fontSize: 10, color: 'var(--fb-info)', fontWeight: 600, textTransform: 'uppercase' }}>Target Goal</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-info)' }}>{targetWeightKg} kg</div>
              </div>
              <div>
                <div style={{ fontSize: 10, color: 'var(--fb-text-secondary)', fontWeight: 600, textTransform: 'uppercase' }}>Check-ins</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)' }}>
                  {graphData.points.length} entries
                </div>
              </div>
            </div>

            {/* Interactive SVG Chart */}
            <div
              style={{
                background: 'var(--fb-surface)',
                borderRadius: 12,
                border: '1px solid var(--fb-border)',
                padding: '12px 10px',
                marginBottom: 16,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, padding: '0 6px' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-text)' }}>
                  Weight Trajectory vs Goal
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 11 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--fb-accent-text)', fontWeight: 600 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--fb-accent)' }} />
                    Weight
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--fb-info)', fontWeight: 600 }}>
                    <span style={{ width: 12, height: 2, background: 'var(--fb-info)', borderTop: '1px dashed var(--fb-info)' }} />
                    Target ({targetWeightKg} kg)
                  </span>
                </div>
              </div>

              <div style={{ width: '100%', overflowX: 'auto' }}>
                <svg
                  viewBox="0 0 460 210"
                  style={{ width: '100%', height: 'auto', display: 'block' }}
                >
                  <defs>
                    <linearGradient id="weightAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--fb-accent)" stopOpacity="0.25" />
                      <stop offset="100%" stopColor="var(--fb-accent)" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>

                  {/* Empty state when 0 points */}
                  {graphData.isEmpty && (
                    <g>
                      <rect x="45" y="25" width="390" height="150" fill="var(--fb-surface-2)" rx="8" stroke="var(--fb-border-strong)" strokeDasharray="4 4" />
                      <text x="240" y="95" textAnchor="middle" fill="var(--fb-text-secondary)" fontSize="13" fontWeight="600">
                        No weight check-ins recorded yet
                      </text>
                      <text x="240" y="115" textAnchor="middle" fill="var(--fb-text-muted)" fontSize="11">
                        Enter your weight in Profile Settings to record your first entry
                      </text>
                    </g>
                  )}

                  {!graphData.isEmpty && (
                    <g>
                      {/* Grid Lines */}
                      <line x1="45" y1="25" x2="435" y2="25" stroke="var(--fb-border)" strokeWidth="1" />
                      <line x1="45" y1="100" x2="435" y2="100" stroke="var(--fb-border)" strokeWidth="1" />
                      <line x1="45" y1="175" x2="435" y2="175" stroke="var(--fb-border-strong)" strokeWidth="1" />

                      {/* Y-axis Labels */}
                      <text x="38" y="29" textAnchor="end" fill="var(--fb-text-muted)" fontSize="10" fontWeight="500">
                        {graphData.maxY}
                      </text>
                      <text x="38" y="104" textAnchor="end" fill="var(--fb-text-muted)" fontSize="10" fontWeight="500">
                        {Math.round((graphData.maxY + graphData.minY) / 2)}
                      </text>
                      <text x="38" y="179" textAnchor="end" fill="var(--fb-text-muted)" fontSize="10" fontWeight="500">
                        {graphData.minY}
                      </text>

                      {/* Target Weight Dashed Reference Line */}
                      {graphData.targetY >= 20 && graphData.targetY <= 180 && (
                        <g id="fitbee-svg-target-line">
                          <line
                            x1="45"
                            y1={graphData.targetY}
                            x2="435"
                            y2={graphData.targetY}
                            stroke="var(--fb-info)"
                            strokeWidth="1.75"
                            strokeDasharray="5 4"
                          />
                          <rect
                            x="355"
                            y={graphData.targetY - 18}
                            width="80"
                            height="15"
                            rx="4"
                            fill="var(--fb-info-soft)"
                            stroke="var(--fb-info)"
                            strokeWidth="0.8"
                          />
                          <text
                            x="395"
                            y={graphData.targetY - 7}
                            textAnchor="middle"
                            fill="var(--fb-info)"
                            fontSize="9"
                            fontWeight="700"
                          >
                            Goal: {targetWeightKg} kg
                          </text>
                        </g>
                      )}

                      {/* Gradient Filled Area (when 2+ points) */}
                      {graphData.coords.length > 1 && (
                        <polygon
                          points={graphData.areaStr}
                          fill="url(#weightAreaGrad)"
                        />
                      )}

                      {/* Connecting Line (when 2+ points) */}
                      {graphData.coords.length > 1 && (
                        <polyline
                          points={graphData.polylineStr}
                          fill="none"
                          stroke="var(--fb-accent)"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      {/* Single Point / Multiple Points */}
                      {graphData.coords.map((c, i) => {
                        const isSelected = selectedPointIndex === i;
                        const totalPts = graphData.coords.length;
                        const labelStep = Math.max(1, Math.ceil(totalPts / 5));
                        const showXAxisLabel =
                          totalPts <= 6 ||
                          i === 0 ||
                          i === totalPts - 1 ||
                          (i % labelStep === 0 && totalPts - 1 - i >= Math.ceil(labelStep / 2));
                        return (
                          <g
                            key={i}
                            style={{ cursor: 'pointer' }}
                            onClick={() => setSelectedPointIndex(isSelected ? null : i)}
                          >
                            {/* Selected Point Ring */}
                            {isSelected && (
                              <circle
                                cx={c.x}
                                cy={c.y}
                                r="9"
                                fill="none"
                                stroke="var(--fb-accent)"
                                strokeWidth="2"
                                opacity="0.4"
                              />
                            )}

                            {/* Data Point Dot */}
                            <circle
                              cx={c.x}
                              cy={c.y}
                              r={graphData.coords.length === 1 ? '6' : '4.5'}
                              fill="var(--fb-accent)"
                              stroke="var(--fb-surface)"
                              strokeWidth="2"
                            />

                            {/* X-axis Date Labels */}
                            {showXAxisLabel && (
                              <text
                                x={c.x}
                                y="193"
                                textAnchor="middle"
                                fill="var(--fb-text-secondary)"
                                fontSize="9.5"
                                fontWeight={isSelected ? '700' : '500'}
                              >
                                {c.date.slice(5)}
                              </text>
                            )}

                            {/* Tooltip / Value on Point */}
                            {(isSelected || graphData.coords.length === 1) && (
                              <g>
                                <rect
                                  x={c.x - 30}
                                  y={c.y - 26}
                                  width="60"
                                  height="18"
                                  rx="4"
                                  fill="var(--fb-text)"
                                />
                                <text
                                  x={c.x}
                                  y={c.y - 14}
                                  textAnchor="middle"
                                  fill="var(--fb-bg)"
                                  fontSize="10"
                                  fontWeight="700"
                                >
                                  {c.weight} kg
                                </text>
                              </g>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  )}
                </svg>
              </div>
            </div>

            {/* Historical Check-ins Log List */}
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 8px' }}>
              Check-In History Records ({graphData.points.length})
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
              {allHistoryUpdates.length === 0 ? (
                <div style={{ padding: '12px', textAlign: 'center', color: 'var(--fb-text-muted)', fontSize: 12 }}>
                  No historical records logged yet.
                </div>
              ) : (
                allHistoryUpdates.map((u, idx) => {
                  const currentWeight = u.weight_kg ?? u.weight ?? 0;
                  const prevWeight = u.previous_weight_kg ?? u.previous_weight;
                  const delta = prevWeight !== undefined ? currentWeight - prevWeight : null;
                  const dateStr = u.recorded_at ? u.recorded_at.split('T')[0] : (u.date || 'Check-in');

                  return (
                    <div
                      key={u.id || idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        background: 'var(--fb-surface-2)',
                        borderRadius: 8,
                        border: '1px solid var(--fb-border)',
                        fontSize: 12,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, color: 'var(--fb-text)' }}>
                          {dateStr}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--fb-text-secondary)' }}>
                          Active Target: <strong>{u.active_target_calories || u.target_calories_at_time || 2000} kcal</strong>
                          {u.user_action && (
                            <span style={{ marginLeft: 6, color: 'var(--fb-success-text)', fontWeight: 500 }}>
                              ({u.user_action.replace(/_/g, ' ')})
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 700, color: 'var(--fb-text)' }}>
                          {currentWeight} kg
                        </div>
                        {delta !== null && (
                          <div
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              color: delta < 0 ? 'var(--fb-success-text)' : delta > 0 ? 'var(--fb-warning-text)' : 'var(--fb-text-secondary)',
                            }}
                          >
                            {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)} kg
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Note Guarantee: view-only history modal */}
            <div
              style={{
                marginTop: 14,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--fb-success-soft)',
                border: '1px solid var(--fb-success)',
                fontSize: 11,
                color: 'var(--fb-success-text)',
                lineHeight: 1.4,
              }}
            >
              🔒 <strong>Historical Record:</strong> Tracking weight and target revisions does not alter your saved meal plans, intake logs, or workout records.
            </div>

            {/* Done Button */}
            <button
              type="button"
              onClick={() => setIsWeightHistoryModalOpen(false)}
              style={{
                width: '100%',
                marginTop: 14,
                padding: '9px 14px',
                borderRadius: 8,
                background: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                fontSize: 13,
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
              }}
            >
              Done
            </button>
          </div>
        </PortalModal>
      )}

      {/* ── Sign Out ── */}
      {onSignOut && (
        <div style={{ textAlign: 'center', marginTop: 24 }}>
          <button
            type="button"
            onClick={onSignOut}
            style={{
              background: 'none',
              border: 'none',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--fb-danger-text)',
              cursor: 'pointer',
              padding: '6px 12px',
            }}
          >
            Sign Out of FitBee
          </button>
        </div>
      )}
    </div>
  );
};

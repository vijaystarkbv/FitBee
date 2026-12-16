import React, { useState, useEffect } from 'react';
import { supabase } from '../../services/supabaseClient';
import { WorkoutTemplateDay, UserWorkoutExercise } from '../../types/database.types';
import { ExerciseLibraryFlow } from './ExerciseLibrary/ExerciseLibraryFlow';
import { recordTemplateVersion } from '../../services/workoutTemplateVersionService';

interface CreateTemplateFlowProps {
  onBack: () => void;
  onComplete: () => void;
  editTemplateId?: string;
}

type WizardStep = 'name' | 'days' | 'choose_method' | 'build';

const DAYS_OF_WEEK = [
  { id: 'Sunday', label: 'SUN' },
  { id: 'Monday', label: 'MON' },
  { id: 'Tuesday', label: 'TUE' },
  { id: 'Wednesday', label: 'WED' },
  { id: 'Thursday', label: 'THU' },
  { id: 'Friday', label: 'FRI' },
  { id: 'Saturday', label: 'SAT' },
];

export const CreateTemplateFlow: React.FC<CreateTemplateFlowProps> = ({ onBack, onComplete, editTemplateId }) => {
  const [step, setStep] = useState<WizardStep>(editTemplateId ? 'build' : 'name');
  const [templateName, setTemplateName] = useState('');
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  
  const [templateId, setTemplateId] = useState<string | null>(editTemplateId || null);
  const [days, setDays] = useState<WorkoutTemplateDay[]>([]);
  const [exercises, setExercises] = useState<UserWorkoutExercise[]>([]);

  // State for Add Exercise flow
  const [addingToDayId, setAddingToDayId] = useState<string | null>(null);
  // State for Day View (viewing & managing a specific day's exercises)
  const [selectedDayForEdit, setSelectedDayForEdit] = useState<WorkoutTemplateDay | null>(null);
  // State for Add/Remove Days modal
  const [showDaySelectorModal, setShowDaySelectorModal] = useState<boolean>(false);
  const [tempSelectedDays, setTempSelectedDays] = useState<string[]>([]);
  const [isSavingDays, setIsSavingDays] = useState<boolean>(false);

  // State for inline renaming template
  const [isEditingName, setIsEditingName] = useState<boolean>(false);
  const [editedName, setEditedName] = useState<string>('');
  const [isSavingName, setIsSavingName] = useState<boolean>(false);

  const handleSaveTemplateName = async () => {
    if (!templateId || !editedName.trim()) {
      setIsEditingName(false);
      return;
    }
    setIsSavingName(true);
    try {
      const trimmed = editedName.trim();
      const { error } = await supabase
        .from('workout_templates')
        .update({ name: trimmed })
        .eq('id', templateId);
      if (error) throw error;
      setTemplateName(trimmed);
      setIsEditingName(false);
    } catch (err) {
      console.error('Failed to update template name:', err);
    } finally {
      setIsSavingName(false);
    }
  };

  // If editing an existing template, load its data
  useEffect(() => {
    if (!editTemplateId) return;

    const loadExistingTemplate = async () => {
      try {
        const { data: tmpl, error: tmplErr } = await supabase
          .from('workout_templates')
          .select('*, workout_template_days(*)')
          .eq('id', editTemplateId)
          .single();

        if (tmplErr) throw tmplErr;

        setTemplateName(tmpl.name);
        const dayList = (tmpl.workout_template_days || []).sort((a: any, b: any) => (a.order_index ?? 0) - (b.order_index ?? 0));
        setDays(dayList);
        setSelectedDays(dayList.map((d: any) => d.day_name || d.name));
        setTemplateId(editTemplateId);
        setStep('build');

        await loadExercisesForTemplate(editTemplateId);
      } catch (err) {
        console.error('Failed to load existing template for edit:', err);
      }
    };

    loadExistingTemplate();
  }, [editTemplateId]);

  const handleNextFromName = () => {
    if (templateName.trim()) {
      setStep('days');
    }
  };

  const handleCreateTemplateAndProceed = async () => {
    setIsSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return;

      // 1. Create the template
      const { data: templateData, error: templateError } = await supabase
        .from('workout_templates')
        .insert({
          user_id: session.user.id,
          name: templateName.trim(),
          template_type: 'user',
        })
        .select()
        .single();

      if (templateError) throw templateError;

      // 2. Create the days
      const daysToInsert = selectedDays.map((dayName, index) => ({
        template_id: templateData.id,
        day_name: dayName,
        order_index: index,
        is_enabled: true
      }));

      const { data: createdDays, error: daysError } = await supabase
        .from('workout_template_days')
        .insert(daysToInsert)
        .select();

      if (daysError) throw daysError;

      setTemplateId(templateData.id);
      setDays(createdDays);
      setStep('build');
      await syncTemplateVersionSnapshot(templateData.id);
    } catch (err) {
      console.error('Failed to create template:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const syncTemplateVersionSnapshot = async (tmplId: string) => {
    try {
      const { data: tmpl } = await supabase
        .from('workout_templates')
        .select('id, user_id')
        .eq('id', tmplId)
        .single();
      if (!tmpl || !tmpl.user_id) return;

      const { data: dayList } = await supabase
        .from('workout_template_days')
        .select('id, day_name, is_enabled, order_index')
        .eq('template_id', tmplId)
        .order('order_index', { ascending: true });

      const dayIds = (dayList || []).map((d: any) => d.id);
      let exList: any[] = [];
      if (dayIds.length > 0) {
        const { data: exercisesData } = await supabase
          .from('workout_template_exercises')
          .select('id, template_day_id, exercise_id, order_index, target_sets, target_reps, target_time_seconds, default_weight_kg')
          .in('template_day_id', dayIds)
          .order('order_index', { ascending: true });
        exList = exercisesData || [];
      }

      const scheduledDays = (dayList || [])
        .filter((d: any) => d.is_enabled && d.day_name)
        .map((d: any) => d.day_name.trim());

      const daysConfig = (dayList || []).map((d: any) => ({
        id: d.id,
        day_name: d.day_name,
        is_enabled: d.is_enabled,
        order_index: d.order_index,
        exercises: exList
          .filter((e: any) => e.template_day_id === d.id)
          .map((e: any) => ({
            id: e.id,
            exercise_id: e.exercise_id,
            order_index: e.order_index,
            target_sets: e.target_sets,
            target_reps: e.target_reps,
            target_time_seconds: e.target_time_seconds,
            default_weight_kg: e.default_weight_kg,
          })),
      }));

      await recordTemplateVersion(
        tmplId,
        tmpl.user_id,
        new Date().toISOString(),
        scheduledDays,
        daysConfig
      );
    } catch (err) {
      console.warn('Error recording template version snapshot:', err);
    }
  };

  const loadExercisesForTemplate = async (tmplId: string) => {
    // 1. Get day IDs for this template
    const { data: dayList } = await supabase
      .from('workout_template_days')
      .select('id')
      .eq('template_id', tmplId);

    const dayIds = (dayList || []).map(d => d.id);
    if (dayIds.length === 0) {
      setExercises([]);
      return;
    }

    // 2. Get exercises belonging to these days
    const { data, error } = await supabase
      .from('workout_template_exercises')
      .select('*, master_exercises(*)')
      .in('template_day_id', dayIds)
      .order('order_index', { ascending: true });

    if (error) {
      console.error('Error fetching template exercises:', error);
    } else {
      const normalized = (data || []).map((item: any) => ({
        ...item,
        exercise: item.master_exercises || item.exercise,
      }));
      setExercises(normalized);
    }
  };

  useEffect(() => {
    if (step === 'build' && templateId) {
      loadExercisesForTemplate(templateId);
    }
  }, [step, templateId]);

  // Remove an individual exercise from a template day, re-index sequentially, and sync version snapshot
  const handleRemoveExerciseFromDay = async (exerciseTemplateId: string) => {
    try {
      const removedItem = exercises.find((e) => e.id === exerciseTemplateId);
      const { error } = await supabase
        .from('workout_template_exercises')
        .delete()
        .eq('id', exerciseTemplateId);
      if (error) throw error;

      if (removedItem?.template_day_id) {
        const remainingForDay = exercises
          .filter((e) => e.template_day_id === removedItem.template_day_id && e.id !== exerciseTemplateId)
          .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));

        await Promise.all(
          remainingForDay.map((item, idx) =>
            item.order_index === idx
              ? Promise.resolve()
              : supabase.from('workout_template_exercises').update({ order_index: idx }).eq('id', item.id)
          )
        );
      }

      if (templateId) {
        await loadExercisesForTemplate(templateId);
        await syncTemplateVersionSnapshot(templateId);
      }
    } catch (err) {
      console.error('Failed to remove exercise from day:', err);
    }
  };

  // Update target sets / reps / duration for a scheduled exercise
  const handleUpdateExerciseTargets = async (
    exerciseTemplateId: string,
    updates: { target_sets?: number; target_reps?: number | null; target_time_seconds?: number | null }
  ) => {
    setExercises((prev) =>
      prev.map((item) => (item.id === exerciseTemplateId ? { ...item, ...updates } : item))
    );
    try {
      const { error } = await supabase
        .from('workout_template_exercises')
        .update(updates)
        .eq('id', exerciseTemplateId);
      if (error) throw error;
      if (templateId) {
        await syncTemplateVersionSnapshot(templateId);
      }
    } catch (err) {
      console.error('Failed to update exercise targets:', err);
    }
  };

  // Reorder exercises within a template day sequentially (0..n-1)
  const handleReorderExercise = async (dayId: string, exerciseTemplateId: string, direction: 'up' | 'down') => {
    const dayEx = exercises
      .filter((e) => e.template_day_id === dayId)
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
    const curIdx = dayEx.findIndex((e) => e.id === exerciseTemplateId);
    if (curIdx === -1) return;
    const swapIdx = direction === 'up' ? curIdx - 1 : curIdx + 1;
    if (swapIdx < 0 || swapIdx >= dayEx.length) return;

    const reordered = [...dayEx];
    const [moved] = reordered.splice(curIdx, 1);
    reordered.splice(swapIdx, 0, moved);

    const newOrderMap = new Map<string, number>();
    reordered.forEach((item, idx) => newOrderMap.set(item.id, idx));

    setExercises((prev) =>
      prev
        .map((item) =>
          newOrderMap.has(item.id) ? { ...item, order_index: newOrderMap.get(item.id)! } : item
        )
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    );

    try {
      await Promise.all(
        reordered.map((item, idx) =>
          supabase.from('workout_template_exercises').update({ order_index: idx }).eq('id', item.id)
        )
      );
      if (templateId) {
        await syncTemplateVersionSnapshot(templateId);
      }
    } catch (err) {
      console.error('Failed to reorder exercise:', err);
    }
  };

  // Save changes from Add/Remove Days modal
  const handleSaveAddRemoveDays = async () => {
    if (!templateId) return;
    setIsSavingDays(true);
    try {
      const currentDayNames = days.map(d => d.day_name || d.name || '');
      const addedNames = tempSelectedDays.filter(name => !currentDayNames.includes(name));
      const removedDays = days.filter(d => !tempSelectedDays.includes(d.day_name || d.name || ''));

      // 1. Remove deselected days
      if (removedDays.length > 0) {
        const removedIds = removedDays.map(d => d.id);
        await supabase
          .from('workout_template_exercises')
          .delete()
          .in('template_day_id', removedIds);

        await supabase
          .from('workout_template_days')
          .delete()
          .in('id', removedIds);
      }

      // 2. Add newly selected days using canonical Mon-Sun order
      if (addedNames.length > 0) {
        const monSunOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        let maxOrder = days.length > 0 ? Math.max(...days.map(d => d.order_index ?? 0)) : -1;
        const sortedAdded = [...addedNames].sort(
          (a, b) => monSunOrder.indexOf(a) - monSunOrder.indexOf(b)
        );
        const toInsert = sortedAdded.map((dayName, idx) => ({
          template_id: templateId,
          day_name: dayName,
          order_index: maxOrder + 1 + idx,
          is_enabled: true,
        }));

        await supabase
          .from('workout_template_days')
          .insert(toInsert);
      }

      // 3. Reload days and normalize Mon-Sun order_index
      const { data: updatedDays } = await supabase
        .from('workout_template_days')
        .select('*')
        .eq('template_id', templateId);

      const monSunOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      const sortedDays = (updatedDays || []).sort((a: any, b: any) => {
        const aIdx = monSunOrder.indexOf((a.day_name || a.name || '').trim());
        const bIdx = monSunOrder.indexOf((b.day_name || b.name || '').trim());
        if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
        return (a.order_index ?? 0) - (b.order_index ?? 0);
      });
      await Promise.all(
        sortedDays.map((d: any, idx: number) =>
          d.order_index === idx
            ? Promise.resolve()
            : supabase.from('workout_template_days').update({ order_index: idx }).eq('id', d.id)
        )
      );
      setDays(sortedDays);
      setSelectedDays(sortedDays.map((d: any) => d.day_name || d.name || ''));
      await loadExercisesForTemplate(templateId);
      await syncTemplateVersionSnapshot(templateId);

      // If the currently edited day was removed, exit day view
      if (selectedDayForEdit && !tempSelectedDays.includes(selectedDayForEdit.day_name || selectedDayForEdit.name || '')) {
        setSelectedDayForEdit(null);
      }

      setShowDaySelectorModal(false);
    } catch (err) {
      console.error('Failed to update template days:', err);
      alert('Failed to update days. Please try again.');
    } finally {
      setIsSavingDays(false);
    }
  };

  const handleSelectMultipleExercises = async (exerciseNames: string[]) => {
    if (!addingToDayId || !templateId) return;

    try {
      // 1. Existing exercises for this day
      const currentDayExercises = exercises.filter(e => e.template_day_id === addingToDayId);
      const existingNames = currentDayExercises
        .map(e => (e.exercise?.exercise_name || e.exercise?.name || '').trim())
        .filter((n): n is string => Boolean(n));

      // Determine additions and removals
      const toRemove = currentDayExercises.filter(e => {
        const name = (e.exercise?.exercise_name || e.exercise?.name || '').trim().toLowerCase();
        return name && !exerciseNames.some(en => en.trim().toLowerCase() === name);
      });

      const toAddNames = exerciseNames.filter(n => !existingNames.some(en => en.toLowerCase() === n.trim().toLowerCase()));

      // Remove unselected exercises for this day
      if (toRemove.length > 0) {
        const removeIds = toRemove.map(e => e.id);
        await supabase
          .from('workout_template_exercises')
          .delete()
          .in('id', removeIds);
      }

      // Add newly selected exercises (deduplicating to avoid multiple rows from master_exercises)
      const uniqueToAdd = Array.from(new Set(toAddNames.map(n => n.trim()).filter(Boolean)));
      if (uniqueToAdd.length > 0) {
        const { data: masterExList, error: findError } = await supabase
          .from('master_exercises')
          .select('id, exercise_name, tracking_type')
          .in('exercise_name', uniqueToAdd);

        if (findError) throw findError;

        // Index master exercises by lowercase name to ensure 1 DB row per exercise
        const exMap = new Map<string, any>();
        (masterExList || []).forEach((ex) => {
          const key = (ex.exercise_name || '').trim().toLowerCase();
          if (key && !exMap.has(key)) {
            exMap.set(key, ex);
          }
        });

        let startIndex = currentDayExercises.length;
        const exercisesToInsert: any[] = [];

        uniqueToAdd.forEach((name) => {
          const masterEx = exMap.get(name.toLowerCase());
          if (masterEx) {
            exercisesToInsert.push({
              template_day_id: addingToDayId,
              exercise_id: masterEx.id,
              order_index: startIndex++,
              target_sets: 3,
              target_reps: masterEx.tracking_type === 'reps' ? 10 : null,
              target_time_seconds: masterEx.tracking_type === 'timer' ? 60 : null,
            });
          }
        });

        if (exercisesToInsert.length > 0) {
          const { error: insertError } = await supabase
            .from('workout_template_exercises')
            .insert(exercisesToInsert);

          if (insertError) throw insertError;
        }
      }

      await loadExercisesForTemplate(templateId);
      await syncTemplateVersionSnapshot(templateId);
    } catch (err) {
      console.error('Failed to update template day exercises:', err);
    } finally {
      setAddingToDayId(null);
    }
  };

  if (addingToDayId) {
    const currentDayExercises = exercises
      .filter(e => e.template_day_id === addingToDayId)
      .map(e => e.exercise?.exercise_name || e.exercise?.name)
      .filter((name): name is string => Boolean(name));

    const otherDaysExercisesMap: Record<string, string[]> = {};
    exercises.forEach(e => {
      if (e.template_day_id !== addingToDayId) {
        const dayObj = days.find(d => d.id === e.template_day_id);
        const dayName = dayObj?.day_name || 'Another day';
        const exName = e.exercise?.exercise_name || e.exercise?.name;
        if (exName) {
          if (!otherDaysExercisesMap[exName]) {
            otherDaysExercisesMap[exName] = [];
          }
          if (!otherDaysExercisesMap[exName].includes(dayName)) {
            otherDaysExercisesMap[exName].push(dayName);
          }
        }
      }
    });

    return (
      <ExerciseLibraryFlow 
        onBackToWorkout={() => setAddingToDayId(null)}
        mode="select"
        onSelectMultipleForTemplate={handleSelectMultipleExercises}
        initialSelectedExercises={currentDayExercises}
        otherDaysExercises={otherDaysExercisesMap}
      />
    );
  }

  return (
    <div className="fb-page-container" style={{ paddingBottom: 40 }}>
      {step !== 'build' && (
        <div style={{ maxWidth: 560, margin: '0 auto' }}>
          <button
            className="workout-back-btn"
            onClick={() => {
              if (step === 'days') setStep('name');
              else onBack();
            }}
            style={{ marginBottom: 28 }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>Back</span>
          </button>
        </div>
      )}

      {step === 'name' && (
        <div style={{ maxWidth: 560, margin: '0 auto', animation: 'fadeInUp 0.3s ease-out' }}>
          <h1 style={{ fontSize: 28, fontWeight: 700, color: 'var(--fb-text)', marginBottom: 12 }}>Name your routine</h1>
          <p style={{ fontSize: 16, color: 'var(--fb-text-secondary)', marginBottom: 32 }}>Give your new workout template a memorable name.</p>
          
          <input
            type="text"
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            placeholder="e.g., Push Pull Legs"
            style={{
              width: '100%',
              height: 54,
              borderRadius: 16,
              border: '1.5px solid var(--fb-border-strong)',
              backgroundColor: 'var(--fb-surface)',
              color: 'var(--fb-text)',
              padding: '0 16px',
              fontSize: 16,
              marginBottom: 32,
              outline: 'none',
              boxSizing: 'border-box',
              transition: 'all 0.2s',
            }}
            onFocus={(e) => {
              e.target.style.borderColor = 'var(--fb-accent)';
              e.target.style.boxShadow = '0 0 0 4px var(--fb-accent-glow)';
            }}
            onBlur={(e) => {
              e.target.style.borderColor = 'var(--fb-border-strong)';
              e.target.style.boxShadow = 'none';
            }}
            autoFocus
          />

          <button
            onClick={handleNextFromName}
            disabled={!templateName.trim()}
            style={{
              width: '100%',
              height: 54,
              borderRadius: 18,
              backgroundColor: templateName.trim() ? 'var(--fb-accent)' : 'var(--fb-surface-subtle)',
              color: templateName.trim() ? 'var(--fb-accent-on)' : 'var(--fb-text-muted)',
              fontSize: 16,
              fontWeight: 600,
              border: 'none',
              cursor: templateName.trim() ? 'pointer' : 'not-allowed',
              transition: 'all 0.2s ease',
            }}
          >
            Next
          </button>
        </div>
      )}

      {step === 'days' && (
        <div style={{ maxWidth: 560, margin: '0 auto', animation: 'fadeInUp 0.3s ease-out' }}>
          <h1 style={{ fontSize: 26, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 6px', letterSpacing: '-0.02em' }}>Select your workout days</h1>
          <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', margin: '0 0 28px' }}>Choose the days you usually train.</p>
          
          {/* Days Selection Card Container */}
          <div 
            style={{ 
              backgroundColor: 'var(--fb-surface)', 
              borderRadius: 24, 
              padding: '24px 20px', 
              border: '1px solid var(--fb-border)', 
              boxShadow: 'var(--fb-shadow-card)',
              marginBottom: 32 
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
              {DAYS_OF_WEEK.map(day => {
                const isSelected = selectedDays.includes(day.id);
                return (
                  <button
                    key={day.id}
                    onClick={() => {
                      if (isSelected) {
                        setSelectedDays(prev => prev.filter(d => d !== day.id));
                      } else {
                        setSelectedDays(prev => [...prev, day.id]);
                      }
                    }}
                    style={{
                      flex: 1,
                      height: 52,
                      borderRadius: 14,
                      border: `1.5px solid ${isSelected ? 'var(--fb-accent)' : 'var(--fb-border)'}`,
                      backgroundColor: isSelected ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      transition: 'all 200ms cubic-bezier(0.4, 0, 0.2, 1)',
                      transform: isSelected ? 'scale(1.04)' : 'scale(1)',
                      boxShadow: isSelected ? '0 4px 14px var(--fb-accent-glow)' : 'none',
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 650, color: isSelected ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)' }}>
                      {day.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            onClick={handleCreateTemplateAndProceed}
            disabled={isSaving || selectedDays.length === 0}
            style={{
              width: '100%',
              height: 54,
              borderRadius: 18,
              backgroundColor: (isSaving || selectedDays.length === 0) ? 'var(--fb-surface-subtle)' : 'var(--fb-accent)',
              color: (isSaving || selectedDays.length === 0) ? 'var(--fb-text-muted)' : 'var(--fb-accent-on)',
              fontSize: 16,
              fontWeight: 600,
              border: 'none',
              cursor: (isSaving || selectedDays.length === 0) ? 'not-allowed' : 'pointer',
              boxShadow: (isSaving || selectedDays.length === 0) ? 'none' : 'var(--fb-shadow-accent)',
              transition: 'all 200ms ease',
            }}
          >
            {isSaving ? 'Saving...' : 'Save & Continue'}
          </button>
        </div>
      )}

      {/* Placebo choose_method step removed: flow proceeds directly to build */}

      {step === 'build' && selectedDayForEdit && (
        <div style={{ animation: 'fadeInUp 0.3s ease-out' }}>
          {/* Day Detail Header */}
          <button
            className="workout-back-btn"
            onClick={() => setSelectedDayForEdit(null)}
            style={{ marginBottom: 24 }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>Back to Routine</span>
          </button>

          {(() => {
            const currentDayExercises = exercises.filter(e => e.template_day_id === selectedDayForEdit.id);
            const dayDisplayName = selectedDayForEdit.day_name || selectedDayForEdit.name || 'Workout Day';

            return (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <h1 style={{ fontSize: 26, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 4px', letterSpacing: '-0.02em' }}>
                      {dayDisplayName}
                    </h1>
                    <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', margin: 0 }}>
                      {currentDayExercises.length} {currentDayExercises.length === 1 ? 'exercise' : 'exercises'} configured
                    </p>
                  </div>

                  <button
                    onClick={() => setAddingToDayId(selectedDayForEdit.id)}
                    style={{
                      backgroundColor: 'var(--fb-accent)',
                      color: 'var(--fb-accent-on)',
                      border: 'none',
                      borderRadius: 20,
                      padding: '9px 18px',
                      fontWeight: 650,
                      fontSize: 14,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      boxShadow: 'var(--fb-shadow-accent)',
                      transition: 'transform 150ms ease, box-shadow 150ms ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.transform = 'translateY(-1px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = 'none';
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    <span>Add Exercise</span>
                  </button>
                </div>

                <div style={{ marginBottom: 12 }}>
                  <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--fb-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Existing Exercises
                  </span>
                </div>

                {/* Exercises List for Selected Day */}
                <div className={currentDayExercises.length > 0 ? 'fb-cards-auto-grid' : undefined} style={{ marginBottom: 32 }}>
                  {currentDayExercises.length === 0 ? (
                    <div
                      style={{
                        backgroundColor: 'var(--fb-surface)',
                        borderRadius: 24,
                        padding: '44px 24px',
                        border: '1px solid var(--fb-border)',
                        textAlign: 'center',
                        color: 'var(--fb-text-secondary)',
                        boxShadow: 'var(--fb-shadow-card)',
                      }}
                    >
                      <div style={{ width: 54, height: 54, borderRadius: '50%', backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                          <line x1="16" y1="2" x2="16" y2="6" />
                          <line x1="8" y1="2" x2="8" y2="6" />
                          <line x1="3" y1="10" x2="21" y2="10" />
                        </svg>
                      </div>
                      <h3 style={{ fontSize: 17, fontWeight: 650, color: 'var(--fb-text)', margin: '0 0 6px' }}>
                        No exercises for {dayDisplayName} yet
                      </h3>
                      <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', margin: '0 0 20px', maxWidth: 300, marginLeft: 'auto', marginRight: 'auto' }}>
                        Add exercises from the Exercise Library to build your routine for this day.
                      </p>
                      <button
                        onClick={() => setAddingToDayId(selectedDayForEdit.id)}
                        style={{
                          backgroundColor: 'var(--fb-accent)',
                          color: 'var(--fb-accent-on)',
                          border: 'none',
                          borderRadius: 16,
                          padding: '10px 22px',
                          fontWeight: 650,
                          fontSize: 14,
                          cursor: 'pointer',
                          boxShadow: 'var(--fb-shadow-accent)',
                        }}
                      >
                        + Add Exercises
                      </button>
                    </div>
                  ) : (
                    currentDayExercises
                      .slice()
                      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
                      .map((exItem, exIdx, sortedArr) => {
                      const ex = exItem.exercise;
                      const exName = ex?.exercise_name || ex?.name || 'Exercise';
                      const pMuscle = ex?.primary_muscles?.[0] || 'General';
                      const equip = ex?.equipment_required || 'Bodyweight';
                      const isTimer = ex?.tracking_type === 'timer';
                      const setsCount = exItem.target_sets || 3;
                      const repsOrSec = isTimer
                        ? (exItem.target_time_seconds || 60)
                        : (exItem.target_reps || 10);

                      return (
                        <div
                          key={exItem.id}
                          style={{
                            backgroundColor: 'var(--fb-surface)',
                            borderRadius: 20,
                            padding: '16px 18px',
                            border: '1px solid var(--fb-border)',
                            boxShadow: 'var(--fb-shadow-card)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 12,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <h4 style={{ fontSize: 16, fontWeight: 650, color: 'var(--fb-text)', margin: '0 0 6px' }}>
                                {exName}
                              </h4>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--fb-accent-text)', backgroundColor: 'var(--fb-accent-soft)', padding: '2px 8px', borderRadius: 8 }}>
                                  {pMuscle}
                                </span>
                                <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                                  {equip}
                                </span>
                              </div>
                            </div>

                            {/* Reorder & Remove Actions */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                              <button
                                type="button"
                                disabled={exIdx === 0}
                                onClick={() => handleReorderExercise(selectedDayForEdit.id, exItem.id, 'up')}
                                title={`Move ${exName} up`}
                                aria-label={`Move ${exName} up`}
                                style={{
                                  width: 30,
                                  height: 30,
                                  borderRadius: 8,
                                  border: '1px solid var(--fb-border-strong)',
                                  backgroundColor: exIdx === 0 ? 'var(--fb-surface-subtle)' : 'var(--fb-surface-2)',
                                  color: exIdx === 0 ? 'var(--fb-text-muted)' : 'var(--fb-text-secondary)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: exIdx === 0 ? 'not-allowed' : 'pointer',
                                  fontSize: 13,
                                  fontWeight: 700,
                                }}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={exIdx === sortedArr.length - 1}
                                onClick={() => handleReorderExercise(selectedDayForEdit.id, exItem.id, 'down')}
                                title={`Move ${exName} down`}
                                aria-label={`Move ${exName} down`}
                                style={{
                                  width: 30,
                                  height: 30,
                                  borderRadius: 8,
                                  border: '1px solid var(--fb-border-strong)',
                                  backgroundColor: exIdx === sortedArr.length - 1 ? 'var(--fb-surface-subtle)' : 'var(--fb-surface-2)',
                                  color: exIdx === sortedArr.length - 1 ? 'var(--fb-text-muted)' : 'var(--fb-text-secondary)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: exIdx === sortedArr.length - 1 ? 'not-allowed' : 'pointer',
                                  fontSize: 13,
                                  fontWeight: 700,
                                }}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveExerciseFromDay(exItem.id)}
                                title={`Remove ${exName}`}
                                aria-label={`Remove ${exName}`}
                                style={{
                                  width: 34,
                                  height: 34,
                                  borderRadius: '50%',
                                  border: 'none',
                                  backgroundColor: 'var(--fb-danger-soft)',
                                  color: 'var(--fb-danger-text)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: 'pointer',
                                  marginLeft: 2,
                                }}
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                </svg>
                              </button>
                            </div>
                          </div>

                          {/* Target Sets & Reps / Duration Stepper Row */}
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              paddingTop: 10,
                              borderTop: '1px solid var(--fb-border)',
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>Sets</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateExerciseTargets(exItem.id, {
                                    target_sets: Math.max(1, setsCount - 1),
                                  })
                                }
                                aria-label={`Decrease sets for ${exName}`}
                                style={{
                                  width: 28,
                                  height: 28,
                                  borderRadius: 8,
                                  border: '1px solid var(--fb-border-strong)',
                                  backgroundColor: 'var(--fb-surface-2)',
                                  color: 'var(--fb-text)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                -
                              </button>
                              <span style={{ minWidth: 20, textAlign: 'center', fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>
                                {setsCount}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateExerciseTargets(exItem.id, {
                                    target_sets: Math.min(20, setsCount + 1),
                                  })
                                }
                                aria-label={`Increase sets for ${exName}`}
                                style={{
                                  width: 28,
                                  height: 28,
                                  borderRadius: 8,
                                  border: '1px solid var(--fb-border-strong)',
                                  backgroundColor: 'var(--fb-surface-2)',
                                  color: 'var(--fb-text)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                +
                              </button>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)' }}>
                                {isTimer ? 'Seconds' : 'Reps'}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const delta = isTimer ? -5 : -1;
                                  const minVal = isTimer ? 5 : 1;
                                  const nextVal = Math.max(minVal, repsOrSec + delta);
                                  handleUpdateExerciseTargets(
                                    exItem.id,
                                    isTimer ? { target_time_seconds: nextVal } : { target_reps: nextVal }
                                  );
                                }}
                                aria-label={`Decrease ${isTimer ? 'seconds' : 'reps'} for ${exName}`}
                                style={{
                                  width: 28,
                                  height: 28,
                                  borderRadius: 8,
                                  border: '1px solid var(--fb-border-strong)',
                                  backgroundColor: 'var(--fb-surface-2)',
                                  color: 'var(--fb-text)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                -
                              </button>
                              <span style={{ minWidth: 28, textAlign: 'center', fontSize: 13.5, fontWeight: 700, color: 'var(--fb-text)' }}>
                                {isTimer ? `${repsOrSec}s` : repsOrSec}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const delta = isTimer ? 5 : 1;
                                  const maxVal = isTimer ? 600 : 100;
                                  const nextVal = Math.min(maxVal, repsOrSec + delta);
                                  handleUpdateExerciseTargets(
                                    exItem.id,
                                    isTimer ? { target_time_seconds: nextVal } : { target_reps: nextVal }
                                  );
                                }}
                                aria-label={`Increase ${isTimer ? 'seconds' : 'reps'} for ${exName}`}
                                style={{
                                  width: 28,
                                  height: 28,
                                  borderRadius: 8,
                                  border: '1px solid var(--fb-border-strong)',
                                  backgroundColor: 'var(--fb-surface-2)',
                                  color: 'var(--fb-text)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                +
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {step === 'build' && !selectedDayForEdit && (
        <div style={{ animation: 'fadeInUp 0.3s ease-out' }}>
          {/* Top App Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <div style={{ flex: 1, marginRight: 16 }}>
              {isEditingName ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <input
                    type="text"
                    value={editedName}
                    onChange={(e) => setEditedName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveTemplateName();
                      if (e.key === 'Escape') setIsEditingName(false);
                    }}
                    autoFocus
                    placeholder="Template name"
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      color: 'var(--fb-text)',
                      backgroundColor: 'var(--fb-surface)',
                      border: '1.5px solid var(--fb-accent)',
                      borderRadius: 10,
                      padding: '4px 10px',
                      outline: 'none',
                      width: '100%',
                      maxWidth: 260,
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleSaveTemplateName}
                    disabled={isSavingName}
                    style={{
                      backgroundColor: 'var(--fb-accent)',
                      color: 'var(--fb-accent-on)',
                      border: 'none',
                      borderRadius: 8,
                      padding: '6px 12px',
                      fontSize: 13,
                      fontWeight: 650,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {isSavingName ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingName(false)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--fb-text-secondary)',
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 2px' }}>
                  <h1 style={{ fontSize: 24, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>{templateName}</h1>
                  <button
                    type="button"
                    onClick={() => {
                      setEditedName(templateName);
                      setIsEditingName(true);
                    }}
                    title="Rename Template"
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 4,
                      cursor: 'pointer',
                      color: 'var(--fb-text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 6,
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 20h9"/>
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                    </svg>
                  </button>
                </div>
              )}
              <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', margin: 0 }}>Click a day to view or edit exercises.</p>
            </div>
            <button 
              onClick={onComplete}
              style={{
                backgroundColor: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                border: 'none',
                borderRadius: 20,
                padding: '8px 22px',
                fontWeight: 650,
                fontSize: 14,
                cursor: 'pointer',
                boxShadow: 'var(--fb-shadow-accent)',
              }}
            >
              Finish
            </button>
          </div>

          {/* Subheader with Add/Remove Days Button */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--fb-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Scheduled Days ({days.length})
            </span>

            <button
              type="button"
              onClick={() => {
                setTempSelectedDays(days.map(d => d.day_name || d.name || ''));
                setShowDaySelectorModal(true);
              }}
              style={{
                backgroundColor: 'var(--fb-surface)',
                border: '1.5px solid var(--fb-accent)',
                color: 'var(--fb-accent-text)',
                borderRadius: 16,
                padding: '6px 14px',
                fontSize: 13,
                fontWeight: 650,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                transition: 'all 150ms ease',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>Add / Remove Days</span>
            </button>
          </div>

          {/* Individual Day Cards (Sorted Mon–Sun without mutating state) */}
          <div className="fb-cards-auto-grid">
            {[...days]
              .sort((a, b) => {
                const order = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
                const aIdx = order.indexOf((a.day_name || a.name || '').trim());
                const bIdx = order.indexOf((b.day_name || b.name || '').trim());
                if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
                return (a.order_index ?? 0) - (b.order_index ?? 0);
              })
              .map(day => {
              const dayExercises = exercises.filter(e => e.template_day_id === day.id);
              const isAssigned = dayExercises.length > 0;
              
              return (
                <div 
                  key={day.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedDayForEdit(day)}
                  style={{ 
                    backgroundColor: 'var(--fb-surface)', 
                    borderRadius: 22, 
                    padding: '18px 22px', 
                    border: '1px solid var(--fb-border)',
                    boxShadow: 'var(--fb-shadow-card)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    boxSizing: 'border-box',
                    cursor: 'pointer',
                    transition: 'all 180ms ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = 'var(--fb-accent)';
                    e.currentTarget.style.transform = 'translateY(-1px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = 'var(--fb-border)';
                    e.currentTarget.style.transform = 'none';
                  }}
                >
                  {/* Left: Day Name & Exercise Count */}
                  <div>
                    <h3 style={{ fontSize: 17, fontWeight: 650, color: 'var(--fb-text)', margin: '0 0 4px' }}>
                      {day.day_name}
                    </h3>
                    <p style={{ fontSize: 13, color: isAssigned ? 'var(--fb-accent-text)' : 'var(--fb-text-muted)', fontWeight: isAssigned ? 550 : 400, margin: 0 }}>
                      {dayExercises.length} {dayExercises.length === 1 ? 'Exercise' : 'Exercises'}
                    </p>
                  </div>

                  {/* Right: Badge & Chevron */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {isAssigned && (
                      <span style={{ fontSize: 12, backgroundColor: 'var(--fb-success-soft)', color: 'var(--fb-success-text)', fontWeight: 600, padding: '3px 9px', borderRadius: 10 }}>
                        Configured
                      </span>
                    )}
                    <div style={{ color: 'var(--fb-text-muted)' }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 18l6-6-6-6" />
                      </svg>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add/Remove Days Modal */}
          {showDaySelectorModal && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="day-selector-modal-title"
              onClick={() => setShowDaySelectorModal(false)}
              style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'var(--fb-backdrop)',
                backdropFilter: 'blur(5px)',
                WebkitBackdropFilter: 'blur(5px)',
                zIndex: 1250,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 20,
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  backgroundColor: 'var(--fb-surface)',
                  borderRadius: 24,
                  padding: '28px 24px',
                  maxWidth: 440,
                  width: '100%',
                  boxShadow: 'var(--fb-shadow-modal)',
                  border: '1px solid var(--fb-border)',
                  animation: 'scaleUp 200ms ease-out',
                }}
              >
                <h2 id="day-selector-modal-title" style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 6px' }}>
                  Add / Remove Days
                </h2>
                <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', margin: '0 0 24px', lineHeight: 1.4 }}>
                  Select the weekdays you want in your routine. Existing exercises on retained days will remain intact.
                </p>

                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginBottom: 28 }}>
                  {DAYS_OF_WEEK.map(day => {
                    const isSelected = tempSelectedDays.includes(day.id);
                    return (
                      <button
                        key={day.id}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            if (tempSelectedDays.length <= 1) {
                              alert('You must have at least one day in your routine.');
                              return;
                            }
                            setTempSelectedDays(prev => prev.filter(d => d !== day.id));
                          } else {
                            setTempSelectedDays(prev => [...prev, day.id]);
                          }
                        }}
                        style={{
                          flex: 1,
                          height: 52,
                          borderRadius: 14,
                          border: `1.5px solid ${isSelected ? 'var(--fb-accent)' : 'var(--fb-border)'}`,
                          backgroundColor: isSelected ? 'var(--fb-accent-soft)' : 'var(--fb-surface-2)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          transition: 'all 150ms ease',
                          transform: isSelected ? 'scale(1.04)' : 'scale(1)',
                        }}
                      >
                        <span style={{ fontSize: 12, fontWeight: 700, color: isSelected ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)' }}>
                          {day.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', gap: 12 }}>
                  <button
                    type="button"
                    onClick={() => setShowDaySelectorModal(false)}
                    style={{
                      flex: 1,
                      height: 48,
                      borderRadius: 16,
                      border: '1.5px solid var(--fb-border-strong)',
                      backgroundColor: 'var(--fb-surface-2)',
                      color: 'var(--fb-text-secondary)',
                      fontSize: 15,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSavingDays}
                    onClick={handleSaveAddRemoveDays}
                    style={{
                      flex: 1,
                      height: 48,
                      borderRadius: 16,
                      border: 'none',
                      backgroundColor: 'var(--fb-accent)',
                      color: 'var(--fb-accent-on)',
                      fontSize: 15,
                      fontWeight: 650,
                      cursor: isSavingDays ? 'not-allowed' : 'pointer',
                      boxShadow: 'var(--fb-shadow-accent)',
                    }}
                  >
                    {isSavingDays ? 'Saving...' : 'Save Days'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};


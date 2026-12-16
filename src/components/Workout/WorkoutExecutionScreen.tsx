import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { supabase } from '../../services/supabaseClient';
import { clock } from '../../services/clock';
import { useClock } from '../../hooks/useClock';
import { WorkoutTemplateDay, UserWorkoutExercise } from '../../types/database.types';
import { HorizontalWheelPicker } from './HorizontalWheelPicker';
import { ExerciseDetailView } from './ExerciseDetail/ExerciseDetailView';
import { PortalModal } from '../common/PortalModal';
import { RestTimer } from '../common/RestTimer';

interface WorkoutExecutionScreenProps {
  templateId: string;
  onClose: () => void;
  onEditTemplate?: (templateId: string) => void;
}

type ScreenState = 'no_workout_today' | 'select_day' | 'workout';

interface SetRecord {
  id?: string;
  setNumber: number;
  weight: number;
  reps: number;
  timeSeconds: number;
  isCompleted: boolean;
  hasUnsavedChanges?: boolean;
}

const DAYS_ORDER = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON_SUN_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function sortDaysMonSun(dayList: WorkoutTemplateDay[]): WorkoutTemplateDay[] {
  return [...dayList].sort((a, b) => {
    const aIdx = MON_SUN_ORDER.indexOf((a.day_name || a.name || '').trim());
    const bIdx = MON_SUN_ORDER.indexOf((b.day_name || b.name || '').trim());
    if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
    return (a.order_index || 0) - (b.order_index || 0);
  });
}

export const WorkoutExecutionScreen: React.FC<WorkoutExecutionScreenProps> = ({ 
  templateId, 
  onClose,
  onEditTemplate
}) => {
  const { now } = useClock();
  const [screen, setScreen] = useState<ScreenState>('select_day');
  const [days, setDays] = useState<WorkoutTemplateDay[]>([]);
  const [selectedDay, setSelectedDay] = useState<WorkoutTemplateDay | null>(null);
  const [exercises, setExercises] = useState<UserWorkoutExercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [nextWorkoutDayName, setNextWorkoutDayName] = useState<string>('Monday');
  const [templateName, setTemplateName] = useState<string>('Workout Routine');

  // Menu & Modal state
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showQuitConfirm, setShowQuitConfirm] = useState(false);
  const [showRestTimer, setShowRestTimer] = useState(false);
  const [restTimerTrigger, setRestTimerTrigger] = useState(0);
  const [finishNotice, setFinishNotice] = useState<string | null>(null);

  // Exercise Detail Overlay
  const [selectedDetailExerciseName, setSelectedDetailExerciseName] = useState<string | null>(null);

  // Expanded Muscle Groups Accordion State
  const [expandedMuscles, setExpandedMuscles] = useState<Record<string, boolean>>({});

  // Workout logging state
  const [workoutLogId, setWorkoutLogId] = useState<string | null>(null);
  const workoutLogIdRef = useRef<string | null>(null);
  const creatingLogPromiseRef = useRef<Promise<string | null> | null>(null);
  const [startTime, setStartTime] = useState<Date | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [savedSetsMap, setSavedSetsMap] = useState<Record<string, SetRecord[]>>({});
  const [loggedSetCount, setLoggedSetCount] = useState<number>(0);

  useEffect(() => {
    const fetchDaysAndCheckToday = async () => {
      try {
        const [daysRes, tmplRes] = await Promise.all([
          supabase
            .from('workout_template_days')
            .select('*')
            .eq('template_id', templateId)
            .order('order_index', { ascending: true }),
          supabase
            .from('workout_templates')
            .select('name')
            .eq('id', templateId)
            .maybeSingle(),
        ]);

        if (daysRes.error) throw daysRes.error;
        if (tmplRes.data?.name) setTemplateName(tmplRes.data.name);

        const dayList = sortDaysMonSun(daysRes.data || []);
        setDays(dayList);

        const todayIndex = clock.now().getDay();
        const todayName = DAYS_ORDER[todayIndex];

        // Check if today matches a workout day
        const todayDay = dayList.find(d => {
          const name = (d.day_name || d.name || '').trim().toLowerCase();
          return name === todayName.toLowerCase();
        });

        if (todayDay) {
          await handleStartDay(todayDay);
        } else {
          // Determine next upcoming workout day
          let upcoming = '';
          for (let i = 1; i <= 7; i++) {
            const checkName = DAYS_ORDER[(todayIndex + i) % 7];
            const match = dayList.find(d => (d.day_name || d.name || '').trim().toLowerCase() === checkName.toLowerCase());
            if (match) {
              upcoming = match.day_name || match.name || '';
              break;
            }
          }
          setNextWorkoutDayName(upcoming || (dayList[0]?.day_name || dayList[0]?.name || 'Monday'));
          setScreen('no_workout_today');
        }
      } catch (err) {
        console.error('Error fetching template days:', err);
        setScreen('select_day');
      } finally {
        setLoading(false);
      }
    };

    fetchDaysAndCheckToday();
  }, [templateId]);

  const handleStartDay = async (day: WorkoutTemplateDay) => {
    setSelectedDay(day);
    setLoading(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      
      // 1. Fetch exercises for this day
      const { data: exData } = await supabase
        .from('workout_template_exercises')
        .select('*, master_exercises(*)')
        .eq('template_day_id', day.id)
        .order('order_index', { ascending: true });

      const normalized = (exData || []).map((item: any) => ({
        ...item,
        exercise: item.master_exercises || item.exercise,
      }));

      setExercises(normalized);

      // Initialize accordion expansion state: all muscle groups expanded by default
      const muscleMap: Record<string, boolean> = {};
      normalized.forEach((ex: any) => {
        const pMuscle = ex.exercise?.primary_muscles?.[0] || 'Other';
        muscleMap[pMuscle] = true;
      });
      setExpandedMuscles(muscleMap);

      const todayIndex = clock.now().getDay();
      const todayName = DAYS_ORDER[todayIndex];
      const dayName = (day.day_name || day.name || '').trim().toLowerCase();
      const isToday = dayName === todayName.toLowerCase();

      // 2. Check for an existing workout_log for today (do NOT create an empty DB row until first set is saved!)
      if (isToday && session?.user) {
        const todayStart = clock.now();
        todayStart.setHours(0, 0, 0, 0);

        const { data: existingLog } = await supabase
          .from('workout_logs')
          .select('*')
          .eq('user_id', session.user.id)
          .eq('template_day_id', day.id)
          .gte('start_time', todayStart.toISOString())
          .order('start_time', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingLog) {
          workoutLogIdRef.current = existingLog.id;
          setWorkoutLogId(existingLog.id);
          setStartTime(new Date(existingLog.start_time));

          const { data: setsData } = await supabase
            .from('workout_log_sets')
            .select('*')
            .eq('workout_log_id', existingLog.id)
            .order('set_number', { ascending: true });

          if (setsData && setsData.length > 0) {
            const mapByEx: Record<string, SetRecord[]> = {};
            setsData.forEach((s: any) => {
              const exId = s.exercise_id;
              if (!mapByEx[exId]) mapByEx[exId] = [];
              mapByEx[exId].push({
                id: s.id,
                setNumber: s.set_number,
                weight: Number(s.weight_kg) || 0,
                reps: s.reps_completed ?? 10,
                timeSeconds: s.duration_seconds || 0,
                isCompleted: true,
              });
            });
            setSavedSetsMap(mapByEx);
            setLoggedSetCount(setsData.length);
          } else {
            setSavedSetsMap({});
            setLoggedSetCount(0);
          }
        } else {
          workoutLogIdRef.current = null;
          setWorkoutLogId(null);
          setStartTime(clock.now());
          setSavedSetsMap({});
          setLoggedSetCount(0);
        }
      } else {
        // View-only day: ensure no active log session or saved sets
        workoutLogIdRef.current = null;
        setWorkoutLogId(null);
        setStartTime(null);
        setSavedSetsMap({});
        setLoggedSetCount(0);
      }

      setScreen('workout');
    } catch (err) {
      console.error('Failed to load workout day:', err);
      setScreen('workout');
    } finally {
      setLoading(false);
    }
  };

  // Lazy shared workout_logs creator called on first saved set
  const ensureWorkoutLogId = useCallback(async (): Promise<string | null> => {
    if (workoutLogIdRef.current) return workoutLogIdRef.current;
    if (creatingLogPromiseRef.current) return creatingLogPromiseRef.current;

    const promise = (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.user) return null;
        const logStart = startTime || clock.now();
        const { data: newLog, error } = await supabase
          .from('workout_logs')
          .insert({
            user_id: session.user.id,
            template_id: templateId,
            template_day_id: selectedDay?.id || null,
            template_name: templateName || 'Workout Routine',
            day_name: selectedDay?.day_name || selectedDay?.name || 'Training Day',
            start_time: logStart.toISOString(),
            status: 'in_progress',
          })
          .select()
          .single();

        if (error) {
          console.error('Auto-create workout_log error:', error);
          return null;
        }
        if (newLog?.id) {
          workoutLogIdRef.current = newLog.id;
          setWorkoutLogId(newLog.id);
          return newLog.id as string;
        }
        return null;
      } finally {
        creatingLogPromiseRef.current = null;
      }
    })();

    creatingLogPromiseRef.current = promise;
    return promise;
  }, [templateId, templateName, selectedDay, startTime]);

  const handleFinishWorkout = async () => {
    setFinishNotice(null);
    const activeId = workoutLogIdRef.current || workoutLogId;
    if (!activeId || loggedSetCount === 0) {
      setFinishNotice('Log at least one set before finishing, or tap Quit to exit.');
      return;
    }

    try {
      const endNow = clock.now();
      const duration = startTime ? Math.max(0, Math.floor((endNow.getTime() - startTime.getTime()) / 1000)) : 0;
      await supabase
        .from('workout_logs')
        .update({
          end_time: endNow.toISOString(),
          status: 'completed',
          duration_seconds: duration,
        })
        .eq('id', activeId);
    } catch (err) {
      console.error('Failed to finish workout:', err);
    }
    onClose();
  };

  const handleConfirmQuit = async (action: 'save_exit' | 'discard') => {
    const activeId = workoutLogIdRef.current || workoutLogId;
    if (action === 'discard' && activeId) {
      try {
        await supabase.from('workout_log_sets').delete().eq('workout_log_id', activeId);
        await supabase.from('workout_logs').delete().eq('id', activeId);
      } catch (err) {
        console.error('Failed to discard workout log:', err);
      }
    } else if (action === 'save_exit' && activeId && loggedSetCount > 0) {
      try {
        const endNow = clock.now();
        const duration = startTime ? Math.max(0, Math.floor((endNow.getTime() - startTime.getTime()) / 1000)) : 0;
        await supabase
          .from('workout_logs')
          .update({
            end_time: endNow.toISOString(),
            status: 'completed',
            duration_seconds: duration,
          })
          .eq('id', activeId);
      } catch (err) {
        console.error('Failed to save workout on exit:', err);
      }
    }
    setShowQuitConfirm(false);
    onClose();
  };

  // Group exercises by primary muscle group
  const groupedExercises = useMemo(() => {
    const groups: { muscle: string; items: UserWorkoutExercise[] }[] = [];
    exercises.forEach((item) => {
      const pMuscle = item.exercise?.primary_muscles?.[0] || 'Other';
      let existingGroup = groups.find((g) => g.muscle.toLowerCase() === pMuscle.toLowerCase());
      if (!existingGroup) {
        existingGroup = { muscle: pMuscle, items: [] };
        groups.push(existingGroup);
      }
      existingGroup.items.push(item);
    });
    return groups;
  }, [exercises]);

  const isCurrentDayWorkout = useMemo(() => {
    if (!selectedDay) return false;
    const todayIndex = now.getDay();
    const todayName = DAYS_ORDER[todayIndex];
    const dayName = (selectedDay.day_name || selectedDay.name || '').trim().toLowerCase();
    return dayName === todayName.toLowerCase();
  }, [selectedDay, now]);

  useEffect(() => {
    if (screen !== 'workout' || !isCurrentDayWorkout || !startTime) {
      setElapsedSeconds(0);
      return;
    }
    const updateElapsed = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startTime.getTime()) / 1000)));
    };
    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [screen, isCurrentDayWorkout, startTime]);

  const formatElapsedClock = (totalSec: number) => {
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const getLocationClass = (location?: string) => {
    if (location === 'Home') return 'location-home';
    if (location === 'Home Equipment') return 'location-home-eq';
    return 'location-gym';
  };

  const getDifficultyClass = (diff?: string) => {
    if (diff === 'Beginner') return 'beginner';
    if (diff === 'Intermediate') return 'intermediate';
    return 'advanced';
  };

  if (loading) {
    return (
      <div className="fb-page-container" style={{ padding: '40px 24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
        Loading workout details...
      </div>
    );
  }

  // Render Exercise Detail overlay if selected
  if (selectedDetailExerciseName) {
    return (
      <ExerciseDetailView
        exerciseName={selectedDetailExerciseName}
        onBack={() => setSelectedDetailExerciseName(null)}
      />
    );
  }

  // Screen: No Workout Today Minimal Screen
  if (screen === 'no_workout_today') {
    return (
      <div className="fb-page-container" style={{ minHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
        {/* Header with Back & 3 Dots Menu */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 32, position: 'relative' }}>
          <button className="workout-back-btn" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>Back</span>
          </button>
        </div>

        {/* Minimal Rest Day Banner */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            backgroundColor: 'var(--fb-surface)',
            borderRadius: 24,
            padding: '48px 24px',
            border: '1px solid var(--fb-border)',
            boxShadow: 'var(--fb-shadow-card)',
            maxWidth: 440,
            margin: '0 auto',
            width: '100%',
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              backgroundColor: 'var(--fb-info-soft)',
              color: 'var(--fb-info)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 20,
            }}
          >
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
          </div>

          <h1 style={{ fontSize: 26, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 8px', letterSpacing: '-0.02em' }}>
            No workout today
          </h1>
          <p style={{ fontSize: 15, color: 'var(--fb-text-secondary)', margin: '0 0 32px', maxWidth: 300, lineHeight: 1.5 }}>
            Your next workout is <strong>{nextWorkoutDayName}</strong>. Rest up and recover!
          </p>

          <button
            type="button"
            onClick={() => setScreen('select_day')}
            style={{
              padding: '14px 28px',
              borderRadius: 18,
              backgroundColor: 'var(--fb-surface-2)',
              border: '1.5px solid var(--fb-border-strong)',
              color: 'var(--fb-text)',
              fontSize: 15,
              fontWeight: 650,
              cursor: 'pointer',
              boxShadow: 'var(--fb-shadow-card)',
              transition: 'all 200ms ease',
            }}
          >
            View All Days
          </button>
        </div>
      </div>
    );
  }

  // Screen: Select Day Screen
  if (screen === 'select_day') {
    return (
      <div className="fb-page-container">
        <button
          className="workout-back-btn"
          onClick={onClose}
          style={{ marginBottom: 28 }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          <span>Back</span>
        </button>

        {/* Title Header with 3 Vertical Dots */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, position: 'relative' }}>
          <h1 style={{ fontSize: 26, fontWeight: 700, color: 'var(--fb-text)', margin: 0, letterSpacing: '-0.02em' }}>Select Day</h1>
          
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                border: 'none',
                backgroundColor: isMenuOpen ? 'var(--fb-surface-subtle)' : 'transparent',
                color: 'var(--fb-text-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 150ms ease',
              }}
              aria-label="Template options"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="5" r="1.5" />
                <circle cx="12" cy="12" r="1.5" />
                <circle cx="12" cy="19" r="1.5" />
              </svg>
            </button>

            {isMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 46,
                  right: 0,
                  backgroundColor: 'var(--fb-surface)',
                  borderRadius: 16,
                  border: '1px solid var(--fb-border)',
                  boxShadow: 'var(--fb-shadow-modal)',
                  padding: '8px 0',
                  width: 170,
                  zIndex: 100,
                  animation: 'fadeInUp 150ms ease-out',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    if (onEditTemplate) onEditTemplate(templateId);
                  }}
                  style={{
                    width: '100%',
                    padding: '10px 16px',
                    textAlign: 'left',
                    border: 'none',
                    backgroundColor: 'transparent',
                    color: 'var(--fb-text)',
                    fontSize: 14,
                    fontWeight: 500,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                  Edit Template
                </button>
              </div>
            )}
          </div>
        </div>

        <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', marginBottom: 24 }}>Choose which day of the routine you want to perform.</p>

        <div className="fb-cards-auto-grid">
          {days.map((day) => {
            const todayIndex = now.getDay();
            const todayName = DAYS_ORDER[todayIndex];
            const isDayToday = (day.day_name || day.name || '').trim().toLowerCase() === todayName.toLowerCase();

            return (
              <div 
                key={day.id} 
                className="workout-entry-card"
                role="button"
                tabIndex={0}
                onClick={() => handleStartDay(day)}
              >
                <div 
                  className="workout-entry-icon" 
                  style={{ 
                    backgroundColor: isDayToday ? 'var(--fb-accent-soft)' : 'var(--fb-surface-subtle)', 
                    color: isDayToday ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)' 
                  }}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                    <line x1="16" y1="2" x2="16" y2="6" />
                    <line x1="8" y1="2" x2="8" y2="6" />
                    <line x1="3" y1="10" x2="21" y2="10" />
                  </svg>
                </div>

                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <h2 className="workout-entry-title">{day.day_name || day.name}</h2>
                    {isDayToday ? (
                      <span style={{ 
                        fontSize: 11, 
                        backgroundColor: 'var(--fb-accent-soft)', 
                        color: 'var(--fb-accent-text)', 
                        fontWeight: 700, 
                        padding: '2px 8px', 
                        borderRadius: 8,
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em'
                      }}>
                        Today
                      </span>
                    ) : (
                      <span style={{ 
                        fontSize: 11, 
                        backgroundColor: 'var(--fb-surface-subtle)', 
                        color: 'var(--fb-text-secondary)', 
                        fontWeight: 600, 
                        padding: '2px 8px', 
                        borderRadius: 8,
                        letterSpacing: '0.03em'
                      }}>
                        View Only
                      </span>
                    )}
                  </div>
                  <p className="workout-entry-desc" style={{ marginTop: 2 }}>
                    {isDayToday ? 'Start logging your workout' : 'Tap to preview scheduled exercises'}
                  </p>
                </div>

                <div style={{ color: isDayToday ? 'var(--fb-accent-text)' : 'var(--fb-text-muted)' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Screen: Workout Execution (Active Workout on current day, or View-Only Preview on other days)
  return (
    <div className="fb-page-container" style={{ paddingBottom: 100 }}>
      {/* Top Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 8 }}>
        <button
          type="button"
          className="workout-back-btn"
          onClick={() => {
            if (!isCurrentDayWorkout) {
              setScreen('select_day');
            } else if (loggedSetCount === 0 && !workoutLogIdRef.current) {
              onClose();
            } else {
              setShowQuitConfirm(true);
            }
          }}
          style={{ margin: 0 }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          <span>{isCurrentDayWorkout ? 'Quit' : 'Back'}</span>
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)' }}>
              {selectedDay?.day_name || selectedDay?.name || 'Workout'}
            </span>
            {!isCurrentDayWorkout && (
              <span style={{
                fontSize: 11,
                fontWeight: 700,
                backgroundColor: 'var(--fb-surface-subtle)',
                color: 'var(--fb-text-secondary)',
                padding: '3px 8px',
                borderRadius: 8,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
              }}>
                View Only
              </span>
            )}
          </div>
          {isCurrentDayWorkout && (
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-accent-text)', fontFamily: 'monospace' }}>
              {formatElapsedClock(elapsedSeconds)}
            </span>
          )}
        </div>

        {isCurrentDayWorkout ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => setShowRestTimer((prev) => !prev)}
              aria-label="Toggle rest timer"
              style={{
                backgroundColor: showRestTimer ? 'var(--fb-accent-soft)' : 'var(--fb-surface)',
                color: 'var(--fb-accent-text)',
                border: '1px solid var(--fb-border-strong)',
                borderRadius: 16,
                padding: '7px 11px',
                fontWeight: 650,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              Timer
            </button>
            <button
              type="button"
              onClick={handleFinishWorkout}
              style={{
                backgroundColor: 'var(--fb-accent)',
                color: 'var(--fb-accent-on)',
                border: 'none',
                borderRadius: 20,
                padding: '8px 18px',
                fontWeight: 650,
                fontSize: 14,
                cursor: 'pointer',
                boxShadow: 'var(--fb-shadow-accent)',
              }}
            >
              Finish
            </button>
          </div>
        ) : (
          <div style={{ width: 68 }} />
        )}
      </div>

      {finishNotice && (
        <div
          style={{
            backgroundColor: 'var(--fb-warning-soft)',
            border: '1px solid var(--fb-warning)',
            color: 'var(--fb-warning-text)',
            borderRadius: 14,
            padding: '10px 14px',
            fontSize: 13,
            fontWeight: 600,
            marginBottom: 14,
          }}
        >
          {finishNotice}
        </div>
      )}

      {isCurrentDayWorkout && showRestTimer && (
        <div style={{ marginBottom: 18 }}>
          <RestTimer defaultSeconds={60} autoStartTrigger={restTimerTrigger} />
        </div>
      )}

      {/* Info Banner when in View-Only Preview Mode */}
      {!isCurrentDayWorkout && (
        <div 
          style={{
            backgroundColor: 'var(--fb-surface-2)',
            border: '1px solid var(--fb-border)',
            borderRadius: 16,
            padding: '12px 16px',
            marginBottom: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ color: 'var(--fb-accent-text)', flexShrink: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
          </div>
          <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: 0, lineHeight: 1.4 }}>
            Previewing exercises for <strong>{selectedDay?.day_name || selectedDay?.name}</strong>. Logging data is only enabled when it's that exact workout day.
          </p>
        </div>
      )}

      {groupedExercises.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--fb-text-secondary)' }}>
          No exercises in this workout day.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {groupedExercises.map((group) => {
            const isExpanded = expandedMuscles[group.muscle] ?? true;

            return (
              <div key={group.muscle} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* Accordion Muscle Group Header Card */}
                <div
                  onClick={() => {
                    setExpandedMuscles((prev) => ({
                      ...prev,
                      [group.muscle]: !isExpanded,
                    }));
                  }}
                  style={{
                    backgroundColor: 'var(--fb-surface)',
                    borderRadius: 20,
                    padding: '16px 20px',
                    border: '1px solid var(--fb-border)',
                    boxShadow: 'var(--fb-shadow-card)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                    transition: 'all 200ms ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: 'var(--fb-accent-soft)', color: 'var(--fb-accent-text)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z" />
                        <line x1="16" y1="8" x2="2" y2="22" />
                        <line x1="17.5" y1="15" x2="9" y2="15" />
                      </svg>
                    </div>

                    <div>
                      <h2 style={{ fontSize: 17, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>{group.muscle}</h2>
                      <p style={{ fontSize: 13, color: 'var(--fb-text-secondary)', margin: '2px 0 0' }}>{group.items.length} {group.items.length === 1 ? 'Exercise' : 'Exercises'}</p>
                    </div>
                  </div>

                  <div style={{ color: 'var(--fb-text-secondary)', transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 200ms ease' }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </div>
                </div>

                {/* Exercises & Logging Sections (Visible when expanded) */}
                {isExpanded && (
                  <div className="fb-two-col-grid" style={{ paddingLeft: 2, paddingRight: 2, alignItems: 'start', animation: 'fadeInUp 200ms ease-out' }}>
                    {group.items.map((exItem) => (
                      isCurrentDayWorkout ? (
                        <ExerciseWorkoutItem
                          key={exItem.id}
                          exerciseItem={exItem}
                          workoutLogId={workoutLogId}
                          ensureWorkoutLogId={ensureWorkoutLogId}
                          savedSetsMap={savedSetsMap}
                          getLocationClass={getLocationClass}
                          getDifficultyClass={getDifficultyClass}
                          onOpenDetail={(name) => setSelectedDetailExerciseName(name)}
                          onSetCountDelta={(delta) => {
                            setFinishNotice(null);
                            setLoggedSetCount((c) => Math.max(0, c + delta));
                            if (delta > 0) {
                              setShowRestTimer(true);
                              setRestTimerTrigger((t) => t + 1);
                            }
                          }}
                        />
                      ) : (
                        <ExerciseReadOnlyCard
                          key={exItem.id}
                          exerciseItem={exItem}
                          getLocationClass={getLocationClass}
                          getDifficultyClass={getDifficultyClass}
                          onOpenDetail={(name) => setSelectedDetailExerciseName(name)}
                        />
                      )
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Quit Workout Confirmation Modal */}
      <PortalModal
        isOpen={showQuitConfirm}
        onClose={() => setShowQuitConfirm(false)}
        labelledBy="quit-workout-title"
        zIndex={1250}
        align="center"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            backgroundColor: 'var(--fb-surface)',
            border: '1px solid var(--fb-border)',
            borderRadius: 24,
            padding: '26px 24px',
            width: '100%',
            maxWidth: 380,
            boxShadow: 'var(--fb-shadow-modal)',
            textAlign: 'center',
          }}
        >
          <h2 id="quit-workout-title" style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 8px' }}>
            Quit Workout?
          </h2>
          <p style={{ fontSize: 14, color: 'var(--fb-text-secondary)', margin: '0 0 22px', lineHeight: 1.5 }}>
            {loggedSetCount > 0
              ? `You have ${loggedSetCount} saved ${loggedSetCount === 1 ? 'set' : 'sets'} logged in this session.`
              : 'No sets have been logged yet.'}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {loggedSetCount > 0 && (
              <button
                type="button"
                onClick={() => handleConfirmQuit('save_exit')}
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-accent)',
                  color: 'var(--fb-accent-on)',
                  border: 'none',
                  fontSize: 14.5,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Save Progress &amp; Finish
              </button>
            )}
            <button
              type="button"
              onClick={() => handleConfirmQuit('discard')}
              style={{
                width: '100%',
                height: 46,
                borderRadius: 14,
                backgroundColor: 'var(--fb-danger-soft)',
                color: 'var(--fb-danger-text)',
                border: 'none',
                fontSize: 14.5,
                fontWeight: 650,
                cursor: 'pointer',
              }}
            >
              Discard Session
            </button>
            <button
              type="button"
              onClick={() => setShowQuitConfirm(false)}
              style={{
                width: '100%',
                height: 44,
                borderRadius: 14,
                backgroundColor: 'var(--fb-surface-subtle)',
                color: 'var(--fb-text-secondary)',
                border: 'none',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Keep Training
            </button>
          </div>
        </div>
      </PortalModal>
    </div>
  );
};

// ==========================================
// EXERCISE WORKOUT ITEM (REUSED CARD + LOGGING)
// ==========================================
const ExerciseWorkoutItem: React.FC<{
  exerciseItem: UserWorkoutExercise;
  workoutLogId: string | null;
  ensureWorkoutLogId: () => Promise<string | null>;
  savedSetsMap: Record<string, SetRecord[]>;
  getLocationClass: (loc?: string) => string;
  getDifficultyClass: (diff?: string) => string;
  onOpenDetail: (name: string) => void;
  onSetCountDelta: (delta: number) => void;
}> = ({
  exerciseItem,
  workoutLogId: initialWorkoutLogId,
  ensureWorkoutLogId,
  savedSetsMap,
  getLocationClass,
  getDifficultyClass,
  onOpenDetail,
  onSetCountDelta,
}) => {
  const ex = exerciseItem.exercise;
  const exName = ex?.exercise_name || ex?.name || 'Exercise';
  const isTimer = ex?.tracking_type === 'timer';

  const [activeWorkoutLogId, setActiveWorkoutLogId] = useState<string | null>(initialWorkoutLogId);

  useEffect(() => {
    if (initialWorkoutLogId) {
      setActiveWorkoutLogId(initialWorkoutLogId);
    }
  }, [initialWorkoutLogId]);

  // State for sets (Populate from savedSetsMap if available today, otherwise match template target_sets)
  const [sets, setSets] = useState<SetRecord[]>(() => {
    const existing = savedSetsMap[exerciseItem.exercise_id];
    if (existing && existing.length > 0) {
      return existing;
    }
    const targetCount = Math.max(1, exerciseItem.target_sets || 3);
    return Array.from({ length: targetCount }, (_, idx) => ({
      setNumber: idx + 1,
      weight: exerciseItem.default_weight_kg || 0,
      reps: exerciseItem.target_reps || 10,
      timeSeconds: isTimer ? exerciseItem.target_time_seconds || 60 : 0,
      isCompleted: false,
    }));
  });

  useEffect(() => {
    const existing = savedSetsMap[exerciseItem.exercise_id];
    if (existing && existing.length > 0) {
      setSets(existing);
    }
  }, [savedSetsMap, exerciseItem.exercise_id]);

  const handleAddSet = () => {
    setSets((prev) => {
      const lastSet = prev[prev.length - 1];
      const prevWeight = lastSet ? lastSet.weight : 0;
      return [
        ...prev,
        {
          setNumber: prev.length + 1,
          weight: prevWeight,
          reps: exerciseItem.target_reps || 10,
          timeSeconds: 0,
          isCompleted: false,
        },
      ];
    });
  };

  const handleUpdateSet = (index: number, updated: Partial<SetRecord>) => {
    setSets((prev) =>
      prev.map((s, idx) => {
        if (idx !== index) return s;
        const next = { ...s, ...updated };
        if (s.isCompleted && updated.hasUnsavedChanges === undefined && updated.isCompleted === undefined) {
          next.hasUnsavedChanges = true;
        }
        return next;
      })
    );
  };

  const handleResetSet1 = async () => {
    const set1 = sets[0];
    if (set1 && set1.id) {
      try {
        await supabase.from('workout_log_sets').delete().eq('id', set1.id);
        onSetCountDelta(-1);
      } catch (err) {
        console.error('Error deleting reset set from Supabase:', err);
      }
    }

    setSets((prev) =>
      prev.map((s, idx) =>
        idx === 0
          ? {
              setNumber: 1,
              weight: exerciseItem.default_weight_kg || 0,
              reps: exerciseItem.target_reps || 10,
              timeSeconds: exerciseItem.target_time_seconds || 0,
              isCompleted: false,
              hasUnsavedChanges: false,
            }
          : s
      )
    );
  };

  const handleDeleteSet = async (index: number) => {
    const setToRemove = sets[index];
    if (!setToRemove) return;

    // Delete row from Supabase if previously logged
    if (setToRemove.id) {
      try {
        await supabase.from('workout_log_sets').delete().eq('id', setToRemove.id);
        onSetCountDelta(-1);
      } catch (err) {
        console.error('Failed to delete set record:', err);
      }
    }

    setSets((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      return next.map((s, idx) => ({ ...s, setNumber: idx + 1 }));
    });
  };

  const handleSaveSetLog = async (index: number) => {
    const s = sets[index];
    if (!s) return;

    // If set was already persisted and is being updated
    if (s.id) {
      try {
        const { error } = await supabase
          .from('workout_log_sets')
          .update({
            weight_kg: s.weight,
            reps_completed: isTimer ? null : s.reps,
            duration_seconds: isTimer ? s.timeSeconds : null,
          })
          .eq('id', s.id);

        if (error) {
          console.error('Supabase set update error:', error);
          alert(`Failed to update set: ${error.message}`);
          throw error;
        }

        handleUpdateSet(index, { isCompleted: true, hasUnsavedChanges: false });
      } catch (err) {
        console.error('Failed to update set log:', err);
      }
      return;
    }

    let targetLogId = activeWorkoutLogId || (await ensureWorkoutLogId());
    if (targetLogId && targetLogId !== activeWorkoutLogId) {
      setActiveWorkoutLogId(targetLogId);
    }

    if (!targetLogId) {
      alert('Unable to save set: Workout session could not be initialized.');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('workout_log_sets')
        .insert({
          workout_log_id: targetLogId,
          exercise_id: exerciseItem.exercise_id,
          exercise_name: exName,
          set_number: s.setNumber,
          weight_kg: s.weight,
          reps_completed: isTimer ? null : s.reps,
          duration_seconds: isTimer ? s.timeSeconds : null,
        })
        .select()
        .single();

      if (error) {
        console.error('Supabase set insert error:', error);
        alert(`Failed to save set: ${error.message}`);
        throw error;
      }

      handleUpdateSet(index, { id: data.id, isCompleted: true, hasUnsavedChanges: false });
      onSetCountDelta(1);
    } catch (err) {
      console.error('Failed to save set log:', err);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Exact Exercise Card from Exercise Library (No action icons) */}
      <div
        className="exlib-ex-card"
        style={{ cursor: 'pointer', margin: 0 }}
        onClick={() => onOpenDetail(exName)}
      >
        <div className="exlib-ex-header">
          <h3 className="exlib-ex-name">{exName}</h3>
          {ex?.difficulty && (
            <span className={`exlib-diff-pill ${getDifficultyClass(ex.difficulty)}`}>
              {ex.difficulty}
            </span>
          )}
        </div>

        {/* Tags */}
        <div className="exlib-ex-tags">
          {ex?.workout_location && (
            <span className={`exlib-tag ${getLocationClass(ex.workout_location)}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </svg>
              {ex.workout_location}
            </span>
          )}

          {ex?.equipment_required && (
            <span className="exlib-tag">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 12h12M4 8v8M20 8v8" />
              </svg>
              {ex.equipment_required}
            </span>
          )}
        </div>

        {/* Target Muscles */}
        {ex?.primary_muscles && ex.primary_muscles.length > 0 && (
          <p className="exlib-ex-muscles" style={{ margin: '12px 0 0' }}>
            <strong style={{ color: 'var(--fb-text)' }}>{ex.primary_muscles.join(', ')}</strong>
            {ex.secondary_muscles &&
            ex.secondary_muscles.length > 0 &&
            ex.secondary_muscles[0] !== 'None' &&
            ex.secondary_muscles[0] !== ''
              ? ` • ${ex.secondary_muscles.join(', ')}`
              : ''}
          </p>
        )}
      </div>

      {/* Compact Set Logging Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {sets.map((set, idx) => (
          <CompactSetCard
            key={set.id || `set_${idx}_${set.setNumber}`}
            set={set}
            isTimer={isTimer}
            isSet1={idx === 0}
            onUpdate={(updated) => handleUpdateSet(idx, updated)}
            onResetSet1={handleResetSet1}
            onDeleteSet={() => handleDeleteSet(idx)}
            onSaveSet={() => handleSaveSetLog(idx)}
          />
        ))}

        {/* Add Set Ghost Button */}
        <button
          type="button"
          onClick={handleAddSet}
          style={{
            width: '100%',
            height: 48,
            borderRadius: 16,
            backgroundColor: 'var(--fb-surface-2)',
            border: '1.5px dashed var(--fb-border-strong)',
            color: 'var(--fb-accent-text)',
            fontSize: 15,
            fontWeight: 650,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            transition: 'all 200ms ease',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Add Set
        </button>
      </div>
    </div>
  );
};

// ==========================================
// COMPACT SET CARD COMPONENT
// ==========================================
const CompactSetCard: React.FC<{
  set: SetRecord;
  isTimer: boolean;
  isSet1: boolean;
  onUpdate: (updated: Partial<SetRecord>) => void;
  onResetSet1: () => void;
  onDeleteSet: () => void;
  onSaveSet: () => Promise<void>;
}> = ({ set, isTimer, isSet1, onUpdate, onResetSet1, onDeleteSet, onSaveSet }) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Compact Digital Timer State (timestamp-based, side-effect free)
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(set.timeSeconds);
  const timerStartRef = useRef<number | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    if (!timerRunning) {
      setTimerSeconds(set.timeSeconds);
    }
  }, [set.timeSeconds, timerRunning]);

  useEffect(() => {
    if (!timerRunning) {
      timerStartRef.current = null;
      return;
    }

    timerStartRef.current = Date.now() - timerSeconds * 1000;
    const interval = setInterval(() => {
      if (timerStartRef.current === null) return;
      const next = Math.max(0, Math.floor((Date.now() - timerStartRef.current) / 1000));
      setTimerSeconds(next);
      onUpdateRef.current({ timeSeconds: next });
    }, 250);

    return () => clearInterval(interval);
  }, [timerRunning]);

  const formatTime = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleWeightChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    onUpdate({ weight: isNaN(val) ? 0 : val });
  };

  const adjustWeight = (delta: number) => {
    const current = set.weight || 0;
    const next = Math.max(0, parseFloat((current + delta).toFixed(1)));
    onUpdate({ weight: next });
  };

  const handleSaveClick = async () => {
    setIsSaving(true);
    await onSaveSet();
    setIsSaving(false);
  };

  return (
    <div
      style={{
        backgroundColor: 'var(--fb-surface)',
        borderRadius: 20,
        padding: '16px 20px',
        border: `1.5px solid ${set.isCompleted ? 'var(--fb-success)' : 'var(--fb-border)'}`,
        boxShadow: 'var(--fb-shadow-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        animation: 'fadeInUp 200ms ease-out',
        width: '100%',
        boxSizing: 'border-box',
        overflow: 'hidden',
      }}
    >
      {/* Set Header: Title & Right Action Icon (Reset or Delete) */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--fb-text)' }}>
            Set {set.setNumber}
          </span>
          {set.isCompleted && (
            <span
              style={{
                fontSize: 12,
                fontWeight: 650,
                color: set.hasUnsavedChanges ? 'var(--fb-warning-text)' : 'var(--fb-success-text)',
                backgroundColor: set.hasUnsavedChanges ? 'var(--fb-warning-soft)' : 'var(--fb-success-soft)',
                padding: '2px 8px',
                borderRadius: 10,
              }}
            >
              {set.hasUnsavedChanges ? 'Unsaved Edits' : '✓ Saved to Database'}
            </span>
          )}
        </div>

        {/* Top-Right Control: Reset for Set 1, Trash Delete for Set 2+ */}
        {isSet1 ? (
          <button
            type="button"
            onClick={onResetSet1}
            style={{ border: 'none', backgroundColor: 'transparent', color: 'var(--fb-text-secondary)', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center' }}
            title="Reset Set 1"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setIsDeleting(true);
              setTimeout(() => onDeleteSet(), 150);
            }}
            style={{
              border: 'none',
              backgroundColor: 'transparent',
              color: isDeleting ? 'var(--fb-danger-text)' : 'var(--fb-text-muted)',
              cursor: 'pointer',
              padding: 4,
              display: 'flex',
              alignItems: 'center',
              transition: 'color 150ms ease',
            }}
            title="Delete Set"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              <line x1="10" y1="11" x2="10" y2="17" />
              <line x1="14" y1="11" x2="14" y2="17" />
            </svg>
          </button>
        )}
      </div>

      {/* Inputs: Vertically Stacked to Prevent Any Horizontal Overflow */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
        {/* Weight Field (Allows Decimals + Circular - / + buttons) */}
        <div style={{ width: '100%' }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', display: 'block', marginBottom: 6 }}>
            Weight (kg)
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
            <button
              type="button"
              onClick={() => adjustWeight(-2.5)}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                border: '1px solid var(--fb-border-strong)',
                backgroundColor: 'var(--fb-surface-2)',
                color: 'var(--fb-text-secondary)',
                fontSize: 18,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              -
            </button>

            <input
              type="number"
              step="0.5"
              value={set.weight || ''}
              onChange={handleWeightChange}
              placeholder="0"
              style={{
                flex: 1,
                height: 44,
                borderRadius: 14,
                border: '1.5px solid var(--fb-border-strong)',
                backgroundColor: 'var(--fb-surface-2)',
                padding: '0 12px',
                fontSize: 16,
                fontWeight: 650,
                color: 'var(--fb-text)',
                textAlign: 'center',
                outline: 'none',
              }}
            />

            <button
              type="button"
              onClick={() => adjustWeight(2.5)}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                border: '1px solid var(--fb-border-strong)',
                backgroundColor: 'var(--fb-surface-2)',
                color: 'var(--fb-text-secondary)',
                fontSize: 18,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              +
            </button>
          </div>
        </div>

        {/* Reps OR Timer Field */}
        <div style={{ width: '100%', minWidth: 0 }}>
          {isTimer ? (
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', display: 'block', marginBottom: 6 }}>
                Duration
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div
                  style={{
                    flex: 1,
                    height: 44,
                    borderRadius: 14,
                    backgroundColor: 'var(--fb-surface-2)',
                    border: '1px solid var(--fb-border-strong)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 16,
                    fontWeight: 700,
                    color: 'var(--fb-accent-text)',
                    fontFamily: 'monospace',
                  }}
                >
                  {formatTime(timerSeconds)}
                </div>

                <button
                  type="button"
                  onClick={() => setTimerRunning(!timerRunning)}
                  style={{
                    padding: '8px 16px',
                    height: 44,
                    borderRadius: 12,
                    backgroundColor: timerRunning ? 'var(--fb-danger-soft)' : 'var(--fb-accent-soft)',
                    color: timerRunning ? 'var(--fb-danger-text)' : 'var(--fb-accent-text)',
                    border: 'none',
                    fontSize: 14,
                    fontWeight: 650,
                    cursor: 'pointer',
                  }}
                >
                  {timerRunning ? 'Pause' : 'Start'}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--fb-text-secondary)', display: 'block', marginBottom: 6 }}>
                Reps
              </label>
              <div style={{ width: '100%', minWidth: 0, overflow: 'hidden' }}>
                <HorizontalWheelPicker
                  value={set.reps}
                  onChange={(val) => onUpdate({ reps: val })}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Save / Update Set Button */}
      <button
        type="button"
        disabled={(set.isCompleted && !set.hasUnsavedChanges) || isSaving}
        onClick={handleSaveClick}
        style={{
          width: '100%',
          height: 44,
          borderRadius: 14,
          backgroundColor:
            set.isCompleted && !set.hasUnsavedChanges
              ? 'var(--fb-success-soft)'
              : isSaving
              ? 'var(--fb-surface-subtle)'
              : 'var(--fb-accent)',
          color:
            set.isCompleted && !set.hasUnsavedChanges
              ? 'var(--fb-success-text)'
              : isSaving
              ? 'var(--fb-text-secondary)'
              : 'var(--fb-accent-on)',
          border: `1.5px solid ${set.isCompleted && !set.hasUnsavedChanges ? 'var(--fb-success)' : 'transparent'}`,
          fontSize: 14,
          fontWeight: 650,
          cursor: (set.isCompleted && !set.hasUnsavedChanges) || isSaving ? 'default' : 'pointer',
          transition: 'all 200ms ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
      >
        {set.isCompleted && !set.hasUnsavedChanges ? (
          <>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>Saved to Database</span>
          </>
        ) : isSaving ? (
          <span>Saving...</span>
        ) : set.isCompleted && set.hasUnsavedChanges ? (
          <span>Update Set {set.setNumber}</span>
        ) : (
          <span>Complete Set {set.setNumber}</span>
        )}
      </button>
    </div>
  );
};

// ==========================================
// EXERCISE READ-ONLY PREVIEW CARD (VIEW ONLY)
// ==========================================
const ExerciseReadOnlyCard: React.FC<{
  exerciseItem: UserWorkoutExercise;
  getLocationClass: (loc?: string) => string;
  getDifficultyClass: (diff?: string) => string;
  onOpenDetail: (name: string) => void;
}> = ({ exerciseItem, getLocationClass, getDifficultyClass, onOpenDetail }) => {
  const ex = exerciseItem.exercise;
  const exName = ex?.exercise_name || ex?.name || 'Exercise';
  const isTimer = ex?.tracking_type === 'timer';
  const targetSets = exerciseItem.target_sets || 3;
  const targetRepsOrTime = isTimer
    ? `${exerciseItem.target_time_seconds || 60}s`
    : `${exerciseItem.target_reps || 10} reps`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Exercise Card Header & Info */}
      <div
        className="exlib-ex-card"
        style={{ cursor: 'pointer', margin: 0 }}
        onClick={() => onOpenDetail(exName)}
      >
        <div className="exlib-ex-header">
          <h3 className="exlib-ex-name">{exName}</h3>
          {ex?.difficulty && (
            <span className={`exlib-diff-pill ${getDifficultyClass(ex.difficulty)}`}>
              {ex.difficulty}
            </span>
          )}
        </div>

        {/* Tags */}
        <div className="exlib-ex-tags">
          {ex?.workout_location && (
            <span className={`exlib-tag ${getLocationClass(ex.workout_location)}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </svg>
              {ex.workout_location}
            </span>
          )}

          {ex?.equipment_required && (
            <span className="exlib-tag">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 12h12M4 8v8M20 8v8" />
              </svg>
              {ex.equipment_required}
            </span>
          )}
        </div>

        {/* Target Muscles */}
        {ex?.primary_muscles && ex.primary_muscles.length > 0 && (
          <p className="exlib-ex-muscles" style={{ margin: '12px 0 0' }}>
            <strong style={{ color: 'var(--fb-text)' }}>{ex.primary_muscles.join(', ')}</strong>
            {ex.secondary_muscles &&
            ex.secondary_muscles.length > 0 &&
            ex.secondary_muscles[0] !== 'None' &&
            ex.secondary_muscles[0] !== ''
              ? ` • ${ex.secondary_muscles.join(', ')}`
              : ''}
          </p>
        )}

        {/* Clean Read-Only Target Summary */}
        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop: '1px solid var(--fb-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--fb-accent-text)' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--fb-text)' }}>
              Target: {targetSets} {targetSets === 1 ? 'Set' : 'Sets'} × {targetRepsOrTime}
            </span>
            {exerciseItem.default_weight_kg ? (
              <span style={{ fontSize: 12, color: 'var(--fb-text-secondary)' }}>
                ({exerciseItem.default_weight_kg} kg)
              </span>
            ) : null}
          </div>

          <span style={{ fontSize: 12, color: 'var(--fb-text-muted)', fontStyle: 'italic' }}>
            Tap card for details
          </span>
        </div>
      </div>
    </div>
  );
};


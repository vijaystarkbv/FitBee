import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../services/supabaseClient';
import { clock } from '../../services/clock';
import { useClock } from '../../hooks/useClock';
import { WorkoutTemplateDay, UserWorkoutExercise } from '../../types/database.types';
import { ScheduledWorkoutSession } from './logger/ScheduledWorkoutSession';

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

  // Menu state
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Workout logging state
  const [workoutLogId, setWorkoutLogId] = useState<string | null>(null);
  const [startTime, setStartTime] = useState<Date | null>(null);
  const [savedSetsMap, setSavedSetsMap] = useState<Record<string, SetRecord[]>>({});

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
          } else {
            setSavedSetsMap({});
          }
        } else {
          setWorkoutLogId(null);
          setStartTime(clock.now());
          setSavedSetsMap({});
        }
      } else {
        // View-only day: ensure no active log session or saved sets
        setWorkoutLogId(null);
        setStartTime(null);
        setSavedSetsMap({});
      }

      setScreen('workout');
    } catch (err) {
      console.error('Failed to load workout day:', err);
      setScreen('workout');
    } finally {
      setLoading(false);
    }
  };

  const isCurrentDayWorkout = useMemo(() => {
    if (!selectedDay) return false;
    const todayIndex = now.getDay();
    const todayName = DAYS_ORDER[todayIndex];
    const dayName = (selectedDay.day_name || selectedDay.name || '').trim().toLowerCase();
    return dayName === todayName.toLowerCase();
  }, [selectedDay, now]);

  if (loading) {
    return (
      <div className="fb-page-container" style={{ padding: '40px 24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
        Loading workout details...
      </div>
    );
  }

  // Screen: Workout Execution & Preview handled by ScheduledWorkoutSession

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

  return (
    <ScheduledWorkoutSession
      key={`${selectedDay?.id || 'day'}-${isCurrentDayWorkout}`}
      templateId={templateId}
      templateName={templateName}
      selectedDay={selectedDay}
      exercises={exercises}
      isCurrentDayWorkout={isCurrentDayWorkout}
      initialWorkoutLogId={workoutLogId}
      initialStartTime={startTime}
      initialSavedSetsMap={savedSetsMap}
      onOpenDayList={() => setScreen('select_day')}
      onClose={onClose}
    />
  );
};

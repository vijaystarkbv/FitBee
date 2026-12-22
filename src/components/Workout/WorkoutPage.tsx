import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ExerciseLibraryFlow } from './ExerciseLibrary/ExerciseLibraryFlow';
import { CreateTemplateFlow } from './CreateTemplateFlow';
import { WorkoutExecutionScreen } from './WorkoutExecutionScreen';
import { ExtraWorkoutFlow } from './ExtraWorkoutFlow';
import { DailyWalkingCard } from './DailyWalkingCard';
import { DeleteTemplateModal } from './DeleteTemplateModal';
import { supabase } from '../../services/supabaseClient';
import { REALTIME_EVENTS } from '../../services/realtimeService';
import { WorkoutTemplate, WorkoutTemplateDay, Profile } from '../../types/database.types';
import './ExerciseLibrary/exerciseLibrary.css';

interface WorkoutPageProps {
  profile?: Profile | null;
  onBackToHome?: () => void;
  resetSignal?: number;
  initialShortcut?: 'walking' | null;
  onConsumeShortcut?: () => void;
}

interface TemplateWithDays extends WorkoutTemplate {
  workout_template_days?: WorkoutTemplateDay[];
}

export const WorkoutPage: React.FC<WorkoutPageProps> = ({
  profile: propProfile,
  onBackToHome,
  resetSignal = 0,
  initialShortcut = null,
  onConsumeShortcut,
}) => {
  const [profile, setProfile] = useState<Profile | null>(propProfile || null);
  const profileRef = useRef<Profile | null>(propProfile || null);
  const walkingSectionRef = useRef<HTMLDivElement>(null);
  const [inLibrary, setInLibrary] = useState(false);
  const [isExtraWorkout, setIsExtraWorkout] = useState(false);
  const [isCreatingTemplate, setIsCreatingTemplate] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [deletingTemplate, setDeletingTemplate] = useState<TemplateWithDays | null>(null);

  const [templates, setTemplates] = useState<TemplateWithDays[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (propProfile) {
      setProfile(propProfile);
      profileRef.current = propProfile;
    }
  }, [propProfile]);

  useEffect(() => {
    if (resetSignal > 0) {
      setInLibrary(false);
      setIsExtraWorkout(false);
      setIsCreatingTemplate(false);
      setEditingTemplateId(null);
      setActiveTemplateId(null);
      setOpenMenuId(null);
      setDeletingTemplate(null);
    }
  }, [resetSignal]);

  useEffect(() => {
    if (initialShortcut === 'walking') {
      setInLibrary(false);
      setIsExtraWorkout(false);
      setIsCreatingTemplate(false);
      setEditingTemplateId(null);
      setActiveTemplateId(null);
      setOpenMenuId(null);
      setDeletingTemplate(null);
      const timer = setTimeout(() => {
        walkingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        onConsumeShortcut?.();
      }, 60);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [initialShortcut, onConsumeShortcut]);

  const fetchTemplates = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) {
        setTemplates([]);
        return;
      }

      const { data, error } = await supabase
        .from('workout_templates')
        .select(`
          *,
          workout_template_days (
            *
          )
        `)
        .eq('user_id', session.user.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error fetching templates:', error);
      }

      if (!profileRef.current) {
        const { data: profData } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', session.user.id)
          .maybeSingle();
        if (profData) {
          const typedProfile = profData as Profile;
          profileRef.current = typedProfile;
          setProfile(typedProfile);
        }
      }

      setTemplates(data || []);
    } catch (err) {
      console.error('Failed to load templates:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTemplates();

    const handleSync = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      fetchTemplates();
    };
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleSync);
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    return () => {
      window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, [fetchTemplates]);

  if (inLibrary) {
    return <ExerciseLibraryFlow onBackToWorkout={() => setInLibrary(false)} />;
  }

  if (isExtraWorkout) {
    return (
      <ExtraWorkoutFlow
        onBack={() => setIsExtraWorkout(false)}
        onComplete={() => {
          setIsExtraWorkout(false);
          fetchTemplates();
        }}
      />
    );
  }

  if (isCreatingTemplate || editingTemplateId) {
    return (
      <CreateTemplateFlow
        editTemplateId={editingTemplateId || undefined}
        onBack={() => {
          setIsCreatingTemplate(false);
          setEditingTemplateId(null);
        }}
        onComplete={() => {
          setIsCreatingTemplate(false);
          setEditingTemplateId(null);
          fetchTemplates();
        }}
      />
    );
  }

  if (activeTemplateId) {
    return (
      <WorkoutExecutionScreen
        templateId={activeTemplateId}
        onClose={() => setActiveTemplateId(null)}
        onEditTemplate={(tmplId) => {
          setActiveTemplateId(null);
          setEditingTemplateId(tmplId);
        }}
      />
    );
  }

  return (
    <div className="exlib-container fb-page-container fitbee-page-enter">
      {/* Back Button to Home */}
      {onBackToHome && (
        <button
          className="workout-back-btn"
          onClick={onBackToHome}
          aria-label="Back to Home"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          <span>Home</span>
        </button>
      )}

      {/* Page Header */}
      <div style={{ marginBottom: 24 }}>
        <h1 className="exlib-title">Workout</h1>
        <p className="exlib-subtitle">Track your training and explore exercises</p>
      </div>

      {/* Top Desktop Grid: Exercise Library | Extra Workout */}
      <div className="fb-two-col-grid" style={{ marginBottom: 24 }}>
        {/* Primary Action Card: Exercise Library */}
        <div className="workout-entry-card" onClick={() => setInLibrary(true)} role="button" tabIndex={0} style={{ marginBottom: 0 }}>
          <div className="workout-entry-icon">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              <circle cx="12" cy="10" r="3" />
              <path d="M12 13v4" />
            </svg>
          </div>

          <div style={{ flex: 1 }}>
            <h2 className="workout-entry-title">Exercise Library</h2>
            <p className="workout-entry-desc">Your complete exercise library, all in one place.</p>
          </div>

          <div style={{ color: 'var(--fb-accent-text)' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </div>
        </div>

        {/* Action Card: Extra Workout */}
        <div
          className="workout-entry-card"
          onClick={() => setIsExtraWorkout(true)}
          role="button"
          tabIndex={0}
          style={{ marginBottom: 0 }}
        >
          <div className="workout-entry-icon" style={{ backgroundColor: 'var(--fb-info-soft)', color: 'var(--fb-info)', border: '1px solid var(--fb-info-border)' }}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
          </div>

          <div style={{ flex: 1 }}>
            <h2 className="workout-entry-title">Extra Workout</h2>
            <p className="workout-entry-desc">Log a quick one-day session without modifying your routines.</p>
          </div>

          <div style={{ color: 'var(--fb-info)' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </div>
        </div>
      </div>

      {/* Main Content Desktop Split: Daily Walking | My Templates */}
      <div className="fb-two-col-grid" style={{ alignItems: 'start' }}>
        {/* ── Daily Walking Activity Tracking ── */}
        <div ref={walkingSectionRef}>
          <DailyWalkingCard profile={profile} />
        </div>

        {/* ── My Templates Section ── */}
        <div>
          <div style={{ marginBottom: 14 }}>
            <h3 style={{ fontSize: 18, fontWeight: 700, color: 'var(--fb-text)', margin: 0 }}>My Templates</h3>
          </div>

          {loading ? (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--fb-text-secondary)' }}>
              Loading templates...
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
              {templates.map(template => (
                <div
                  key={template.id}
                  className="workout-entry-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => setActiveTemplateId(template.id)}
                  style={{ position: 'relative', marginBottom: 0 }}
                >
                  <div className="workout-entry-icon" style={{ backgroundColor: 'var(--fb-info-soft)', color: 'var(--fb-info)', border: '1px solid var(--fb-info-border)' }}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                      <line x1="16" y1="2" x2="16" y2="6" />
                      <line x1="8" y1="2" x2="8" y2="6" />
                      <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                  </div>

                  <div style={{ flex: 1 }}>
                    <h2 className="workout-entry-title">{template.name}</h2>
                    <p className="workout-entry-desc">
                      {template.workout_template_days?.length || 0} {(template.workout_template_days?.length === 1) ? 'Day' : 'Days'}
                    </p>
                  </div>

                  {/* 3 Vertical Dots Menu Button */}
                  <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setOpenMenuId(openMenuId === template.id ? null : template.id)}
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: '50%',
                        border: 'none',
                        backgroundColor: openMenuId === template.id ? 'var(--fb-surface-subtle)' : 'transparent',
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

                    {/* Dropdown Options Popup */}
                    {openMenuId === template.id && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 42,
                          right: 0,
                          backgroundColor: 'var(--fb-surface)',
                          borderRadius: 14,
                          border: '1px solid var(--fb-border-strong)',
                          boxShadow: 'var(--fb-shadow-lg)',
                          padding: '6px 0',
                          width: 164,
                          zIndex: 100,
                          animation: 'fadeInUp 150ms ease-out',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuId(null);
                            setEditingTemplateId(template.id);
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
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></svg>
                          Edit Template
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuId(null);
                            setDeletingTemplate(template);
                          }}
                          style={{
                            width: '100%',
                            padding: '10px 16px',
                            textAlign: 'left',
                            border: 'none',
                            backgroundColor: 'transparent',
                            color: 'var(--fb-danger-text)',
                            fontSize: 14,
                            fontWeight: 500,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                          }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                          Delete Routine
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Create New Template Card - Only shown after loading when user has no active routine */}
          {!loading && templates.length === 0 && (
            <div className="workout-entry-card" style={{ border: '2px dashed var(--fb-border-strong)', background: 'transparent', boxShadow: 'none', marginBottom: 0 }} onClick={() => setIsCreatingTemplate(true)} role="button" tabIndex={0}>
              <div className="workout-entry-icon" style={{ backgroundColor: 'var(--fb-surface-subtle)', color: 'var(--fb-text-secondary)' }}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </div>

              <div style={{ flex: 1 }}>
                <h2 className="workout-entry-title" style={{ color: 'var(--fb-text)' }}>Create New Template</h2>
                <p className="workout-entry-desc" style={{ color: 'var(--fb-text-secondary)' }}>Build a custom workout routine</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {deletingTemplate && (
        <DeleteTemplateModal
          templateId={deletingTemplate.id}
          templateName={deletingTemplate.name}
          onClose={() => setDeletingTemplate(null)}
          onDeleted={() => {
            setDeletingTemplate(null);
            fetchTemplates();
          }}
        />
      )}
    </div>
  );
};

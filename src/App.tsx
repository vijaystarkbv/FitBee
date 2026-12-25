import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from './services/supabaseClient';
import { LoginForm } from './components/Auth/LoginForm';
import { OnboardingWizard } from './components/Onboarding/OnboardingWizard';
import { HomeDashboard } from './components/Home/HomeDashboard';
import { BottomNav, NavTab } from './components/Home/BottomNav';
import { DesktopSidebar } from './components/Home/DesktopSidebar';
import { useTheme, ThemePreference } from './services/themeService';
import { MealLogPage } from './components/Nutrition/MealLogPage';
import { WorkoutPage } from './components/Workout/WorkoutPage';
import { HabitsPage } from './components/Habits/HabitsPage';
import { DevTimeMachine } from './components/DevTools/DevTimeMachine';
import { Profile, NutritionLog, MealEntry, ParsedFoodItem } from './types/database.types';
import { getOrCreateTodayNutritionLog, saveMealEntry, getTodayMeals } from './services/nutritionService';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ProfileSettings } from './components/Profile/ProfileSettings';
import { NotificationSettings } from './components/Settings/NotificationSettings';
import { initRealtime, cleanupRealtime, ensureRealtimeConnected, REALTIME_EVENTS } from './services/realtimeService';
import { useClock } from './hooks/useClock';
import { getTodayDateString } from './utils/formatters';
import {
  isPushNotificationSupported,
  getNotificationPermissionState,
  isCurrentDeviceRegistered,
  registerPushSubscription,
} from './services/pushNotificationService';
import './components/Home/home.css';

const VALID_TABS: NavTab[] = ['home', 'meal', 'workout', 'settings', 'habits'];

function getSavedTabKey(userId?: string | null): string {
  return userId ? `fitbee_active_tab_${userId}` : 'fitbee_active_tab';
}

function getCachedProfileKey(userId: string): string {
  return `fitbee_cached_profile_${userId}`;
}

function readCachedProfile(userId: string): Profile | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getCachedProfileKey(userId));
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(userId: string, prof: Profile): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getCachedProfileKey(userId), JSON.stringify(prof));
  } catch {
    // ignore storage quota errors
  }
}

function clearCachedProfile(userId?: string | null): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getCachedProfileKey(userId));
  } catch {
    // ignore
  }
}

export type HabitsSubRoute = 'main' | 'daily_hitlist' | 'tasks' | 'sleep' | 'timeline' | 'timeline_analytics';

function parseRouteFromLocation(): {
  tab: NavTab | null;
  settingsSub: 'main' | 'profile' | 'notifications';
  habitsSub: HabitsSubRoute;
} {
  if (typeof window === 'undefined') return { tab: null, settingsSub: 'main', habitsSub: 'main' };
  try {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab') as NavTab | null;
    if (tabParam && VALID_TABS.includes(tabParam)) {
      return { tab: tabParam, settingsSub: 'main', habitsSub: 'main' };
    }

    const hash = window.location.hash || '';
    if (hash.startsWith('#/')) {
      const parts = hash.slice(2).split('/').filter(Boolean);
      const rawTab = parts[0] as string | undefined;
      const tabPart = (rawTab === 'routine' ? 'habits' : rawTab) as NavTab | undefined;
      if (tabPart && VALID_TABS.includes(tabPart)) {
        const sub = parts[1];
        const sub2 = parts[2];
        if (tabPart === 'settings' && (sub === 'profile' || sub === 'notifications')) {
          return { tab: 'settings', settingsSub: sub, habitsSub: 'main' };
        }
        if (tabPart === 'habits' || (tabPart as string) === 'routine') {
          if (sub === 'sleep') return { tab: 'habits', settingsSub: 'main', habitsSub: 'sleep' };
          if (sub === 'tasks') return { tab: 'habits', settingsSub: 'main', habitsSub: 'tasks' };
          if (sub === 'timeline' && sub2 === 'analytics') {
            return { tab: 'habits', settingsSub: 'main', habitsSub: 'timeline_analytics' };
          }
          if (sub === 'timeline') return { tab: 'habits', settingsSub: 'main', habitsSub: 'timeline' };
          if (sub === 'hitlist' || sub === 'tracker') return { tab: 'habits', settingsSub: 'main', habitsSub: 'daily_hitlist' };
          return { tab: 'habits', settingsSub: 'main', habitsSub: 'main' };
        }
        return { tab: tabPart, settingsSub: 'main', habitsSub: 'main' };
      }
    }
  } catch (_) {}
  return { tab: null, settingsSub: 'main', habitsSub: 'main' };
}

function buildHashUrl(
  tab: NavTab,
  settingsSub: 'main' | 'profile' | 'notifications' = 'main',
  habitsSub: HabitsSubRoute = 'main'
): string {
  if (tab === 'settings' && settingsSub !== 'main') {
    return `#/settings/${settingsSub}`;
  }
  if (tab === 'habits') {
    if (habitsSub === 'sleep') return '#/routine/sleep';
    if (habitsSub === 'tasks') return '#/routine/tasks';
    if (habitsSub === 'timeline_analytics') return '#/routine/timeline/analytics';
    if (habitsSub === 'timeline') return '#/routine/timeline';
    if (habitsSub === 'daily_hitlist') return '#/routine/tracker';
    return '#/routine';
  }
  return `#/${tab}`;
}

export const App: React.FC = () => {
  const { preference: themePreference, setTheme: setThemePreference } = useTheme();
  const { todayKey } = useClock();
  const prevDateKeyRef = useRef<string>(todayKey);

  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [profileLoaded, setProfileLoaded] = useState<boolean>(false);
  const [activeTab, setActiveTabState] = useState<NavTab>(() => parseRouteFromLocation().tab || 'home');
  const [settingsSubView, setSettingsSubView] = useState<'main' | 'profile' | 'notifications'>(
    () => parseRouteFromLocation().settingsSub
  );
  const [habitsSubRoute, setHabitsSubRoute] = useState<HabitsSubRoute>(
    () => parseRouteFromLocation().habitsSub
  );
  const [profileReturnTab, setProfileReturnTab] = useState<NavTab>('settings');
  const [tabResetNonce, setTabResetNonce] = useState<number>(0);
  const [workoutInitialShortcut, setWorkoutInitialShortcut] = useState<'walking' | null>(null);
  const [mealInitialDate, setMealInitialDate] = useState<string | null>(null);
  const [habitsInitialShortcut, setHabitsInitialShortcut] = useState<'hitlist' | 'tasks' | 'sleep' | 'timeline' | 'timeline_analytics' | null>(
    () => {
      const initial = parseRouteFromLocation();
      if (initial.tab !== 'habits') return null;
      if (initial.habitsSub === 'sleep') return 'sleep';
      if (initial.habitsSub === 'tasks') return 'tasks';
      if (initial.habitsSub === 'timeline') return 'timeline';
      if (initial.habitsSub === 'timeline_analytics') return 'timeline_analytics';
      if (initial.habitsSub === 'daily_hitlist') return 'hitlist';
      return null;
    }
  );
  const [showOnboarding, setShowOnboarding] = useState(false);

  // Application Data States
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileFetchError, setProfileFetchError] = useState<string | null>(null);
  const [todayNutrition, setTodayNutrition] = useState<NutritionLog | null>(null);
  const [todayMeals, setTodayMeals] = useState<MealEntry[]>([]);

  const fetchInFlightRef = useRef<Promise<void> | null>(null);
  const pendingRefetchRef = useRef<boolean>(false);
  const profileRef = useRef<Profile | null>(null);
  const realtimeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const navigateTo = useCallback(
    (
      tab: NavTab,
      subView: 'main' | 'profile' | 'notifications' = 'main',
      options?: { replace?: boolean; returnTab?: NavTab; habitsSub?: HabitsSubRoute }
    ) => {
      const nextHabitsSub: HabitsSubRoute =
        tab === 'habits' ? (options?.habitsSub ?? 'main') : 'main';

      if (
        tab === activeTab &&
        subView === settingsSubView &&
        nextHabitsSub === habitsSubRoute &&
        !options?.replace
      ) {
        setTabResetNonce((n) => n + 1);
      }
      setActiveTabState(tab);
      setSettingsSubView(subView);
      setHabitsSubRoute(nextHabitsSub);
      if (options?.returnTab) {
        setProfileReturnTab(options.returnTab);
      } else if (tab === 'settings' && subView === 'main') {
        setProfileReturnTab('settings');
      }

      const userId = session?.user?.id;
      try {
        localStorage.setItem(getSavedTabKey(userId), tab);
      } catch (_) {}

      if (typeof window !== 'undefined') {
        const nextHash = buildHashUrl(tab, subView, nextHabitsSub);
        const targetUrl = `${window.location.pathname}${nextHash}`;
        if (window.location.search || window.location.hash !== nextHash) {
          try {
            if (options?.replace) {
              window.history.replaceState({ tab, subView, habitsSub: nextHabitsSub }, '', targetUrl);
            } else {
              window.history.pushState({ tab, subView, habitsSub: nextHabitsSub }, '', targetUrl);
            }
          } catch (_) {}
        }
      }
    },
    [activeTab, settingsSubView, habitsSubRoute, session?.user?.id]
  );

  const handleHabitsSubRouteChange = useCallback(
    (nextSub: HabitsSubRoute) => {
      setHabitsSubRoute(nextSub);
      if (typeof window !== 'undefined') {
        const nextHash = buildHashUrl('habits', 'main', nextSub);
        const targetUrl = `${window.location.pathname}${nextHash}`;
        if (window.location.hash !== nextHash) {
          try {
            window.history.replaceState({ tab: 'habits', subView: 'main', habitsSub: nextSub }, '', targetUrl);
          } catch (_) {}
        }
      }
    },
    []
  );

  const handleBottomNavSelect = useCallback(
    (tab: NavTab) => {
      if (tab === activeTab) {
        setSettingsSubView('main');
        setHabitsSubRoute('main');
        setTabResetNonce((n) => n + 1);
        const nextHash = buildHashUrl(tab, 'main', 'main');
        try {
          window.history.replaceState({ tab, subView: 'main', habitsSub: 'main' }, '', `${window.location.pathname}${nextHash}`);
        } catch (_) {}
        return;
      }
      navigateTo(tab, 'main', { habitsSub: 'main' });
    },
    [activeTab, navigateTo]
  );

  // Sync browser Back / Forward buttons cleanly without hitting stale OAuth URLs
  useEffect(() => {
    const handlePopOrHash = () => {
      const parsed = parseRouteFromLocation();
      if (parsed.tab) {
        setActiveTabState(parsed.tab);
        setSettingsSubView(parsed.settingsSub);
        setHabitsSubRoute(parsed.habitsSub);
        if (parsed.tab === 'habits') {
          if (parsed.habitsSub === 'sleep') setHabitsInitialShortcut('sleep');
          else if (parsed.habitsSub === 'tasks') setHabitsInitialShortcut('tasks');
          else if (parsed.habitsSub === 'timeline') setHabitsInitialShortcut('timeline');
          else if (parsed.habitsSub === 'timeline_analytics') setHabitsInitialShortcut('timeline_analytics');
          else if (parsed.habitsSub === 'daily_hitlist') setHabitsInitialShortcut('hitlist');
          else setHabitsInitialShortcut(null);
        }
      }
    };
    window.addEventListener('popstate', handlePopOrHash);
    window.addEventListener('hashchange', handlePopOrHash);
    return () => {
      window.removeEventListener('popstate', handlePopOrHash);
      window.removeEventListener('hashchange', handlePopOrHash);
    };
  }, []);

  const fetchUserData = useCallback(async (userId: string, isInitialLoad = false) => {
    if (fetchInFlightRef.current) {
      // Queue one trailing refetch so realtime events arriving mid-fetch are never dropped
      pendingRefetchRef.current = true;
      return fetchInFlightRef.current;
    }
    if (isInitialLoad) setLoading(true);

    const task = (async () => {
      try {
        let { data: prof, error: profErr } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle();

        const cached = profileRef.current?.id === userId ? profileRef.current : readCachedProfile(userId);

        // If transient error or unexpected null for a previously onboarded user, refresh auth and retry once
        if (profErr || (!prof && cached?.onboarding_completed)) {
          try {
            await supabase.auth.refreshSession();
            const retry = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
            prof = retry.data;
            profErr = retry.error;
          } catch (_) {}
        }

        if (profErr) {
          console.warn('Profile fetch error (preserving existing/cached profile):', profErr);
          if (cached) {
            setProfile(cached);
            setProfileFetchError(null);
          } else {
            setProfileFetchError('Could not load your account right now. Please check your connection and retry.');
          }
          setProfileLoaded(true);
        } else if (prof) {
          const typedProf = prof as Profile;
          setProfile(typedProf);
          writeCachedProfile(userId, typedProf);
          setProfileFetchError(null);
          setProfileLoaded(true);
        } else {
          // Confirmed no profile row exists (genuinely brand new account)
          setProfile(cached?.onboarding_completed ? cached : null);
          setProfileFetchError(null);
          setProfileLoaded(true);
        }

        const effectiveProfile = (prof as Profile | null) || cached;
        if (effectiveProfile) {
          try {
            const currentToday = getTodayDateString();
            const nutLog = await getOrCreateTodayNutritionLog(userId, currentToday);
            setTodayNutrition(nutLog);

            const meals = await getTodayMeals(nutLog.id);
            setTodayMeals(meals);
          } catch (e) {
            console.warn('Could not fetch nutrition log:', e);
          }
        }
      } catch (err) {
        console.error('Fetch User Data Error:', err);
        const fallback = profileRef.current?.id === userId ? profileRef.current : readCachedProfile(userId);
        if (fallback) {
          setProfile(fallback);
          setProfileFetchError(null);
        } else {
          setProfileFetchError('Could not load your account right now. Please check your connection and retry.');
        }
        setProfileLoaded(true);
      } finally {
        if (isInitialLoad) setLoading(false);
        fetchInFlightRef.current = null;
        if (pendingRefetchRef.current) {
          pendingRefetchRef.current = false;
          void fetchUserData(userId, false);
        }
      }
    })();

    fetchInFlightRef.current = task;
    return task;
  }, []);

  // React to calendar date rollover
  useEffect(() => {
    if (prevDateKeyRef.current !== todayKey) {
      prevDateKeyRef.current = todayKey;
      setTodayNutrition(null);
      setTodayMeals([]);
      if (session?.user?.id) {
        fetchUserData(session.user.id, false);
      }
    }
  }, [todayKey, session?.user?.id, fetchUserData]);

  useEffect(() => {
    const handleDateChanged = () => {
      setTodayNutrition(null);
      setTodayMeals([]);
      if (session?.user?.id) {
        fetchUserData(session.user.id, false);
      }
    };
    window.addEventListener('fitbee:date_changed', handleDateChanged);
    return () => window.removeEventListener('fitbee:date_changed', handleDateChanged);
  }, [session?.user?.id, fetchUserData]);

  // Listen for deep link events from service worker push notifications
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const handleSwMessage = (e: MessageEvent) => {
      if (e.data?.type === 'FITBEE_NAVIGATE') {
        const url = String(e.data.url || '');
        if (url.includes('habits')) navigateTo('habits', 'main');
        else if (url.includes('workout')) navigateTo('workout', 'main');
        else if (url.includes('meal')) navigateTo('meal', 'main');
        else if (url.includes('settings')) navigateTo('settings', 'main');
        else navigateTo('home', 'main');
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, [navigateTo]);

  // Auto-register device if browser permission is granted and owned by this user
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !isPushNotificationSupported()) return;

    const checkAutoRegister = async () => {
      try {
        const perm = getNotificationPermissionState();
        const isUnregistered = localStorage.getItem('fitbee_push_unregistered_' + userId) === 'true';
        if (perm === 'granted' && !isUnregistered) {
          const isRegistered = await isCurrentDeviceRegistered(userId);
          if (!isRegistered) {
            await registerPushSubscription(userId);
          }
        }
      } catch (err) {
        console.warn('Auto push registration check failed:', err);
      }
    };
    checkAutoRegister();
  }, [session?.user?.id]);

  // Auth lifecycle: resolve initial session once cleanly & strip OAuth noise from URL
  useEffect(() => {
    let prevUserId: string | null = null;
    let initialResolved = false;

    const syncSessionRoute = (userId: string) => {
      const fromUrl = parseRouteFromLocation();
      let initialTab: NavTab = fromUrl.tab || 'home';
      if (!fromUrl.tab) {
        try {
          const saved = localStorage.getItem(getSavedTabKey(userId)) as NavTab | null;
          if (saved && VALID_TABS.includes(saved)) initialTab = saved;
        } catch (_) {}
      }
      setActiveTabState(initialTab);
      setSettingsSubView(fromUrl.settingsSub);
      setHabitsSubRoute(fromUrl.habitsSub);
      if (initialTab === 'habits' && fromUrl.habitsSub !== 'main') {
        if (fromUrl.habitsSub === 'daily_hitlist') setHabitsInitialShortcut('hitlist');
        else setHabitsInitialShortcut(fromUrl.habitsSub);
      }
      try {
        const cleanHash = buildHashUrl(initialTab, fromUrl.settingsSub, fromUrl.habitsSub);
        window.history.replaceState({ tab: initialTab, subView: fromUrl.settingsSub, habitsSub: fromUrl.habitsSub }, '', `${window.location.pathname}${cleanHash}`);
      } catch (_) {}
    };

    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
      initialResolved = true;
      setSession(currentSession);
      if (currentSession) {
        prevUserId = currentSession.user.id;
        syncSessionRoute(currentSession.user.id);
        fetchUserData(currentSession.user.id, true);
      } else {
        setProfileLoaded(true);
        setLoading(false);
        try {
          if (window.location.search.includes('error=') || window.location.hash.includes('access_token')) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        } catch (_) {}
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        const isNewUser = nextSession.user.id !== prevUserId;
        prevUserId = nextSession.user.id;
        if (event === 'SIGNED_IN' || (isNewUser && initialResolved)) {
          syncSessionRoute(nextSession.user.id);
        }
        if (isNewUser) {
          setProfileLoaded(false);
          fetchUserData(nextSession.user.id, true);
        }
      } else {
        clearCachedProfile(prevUserId);
        prevUserId = null;
        setProfile(null);
        setProfileFetchError(null);
        setProfileLoaded(false);
        setTodayNutrition(null);
        setTodayMeals([]);
        setShowOnboarding(false);
        setSettingsSubView('main');
        setActiveTabState('home');
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, [fetchUserData]);

  // Coalesced Realtime subscription (prevents duplicate fetchUserData cascades)
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) {
      cleanupRealtime();
      return;
    }

    const unsubscribe = initRealtime(userId);

    const handleDataUpdate = () => {
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
      }
      realtimeTimerRef.current = window.setTimeout(() => {
        fetchUserData(userId, false);
      }, 250);
    };

    window.addEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleDataUpdate);
    window.addEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleDataUpdate);
    window.addEventListener(REALTIME_EVENTS.WEIGHT_UPDATED, handleDataUpdate);
    window.addEventListener(REALTIME_EVENTS.PROFILE_UPDATED, handleDataUpdate);

    // Re-sync & verify WebSocket health whenever returning to tab / unlocking phone / regaining network
    const handleResume = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      ensureRealtimeConnected(userId);
      handleDataUpdate();
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('online', handleResume);

    return () => {
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
      }
      unsubscribe();
      window.removeEventListener(REALTIME_EVENTS.NUTRITION_UPDATED, handleDataUpdate);
      window.removeEventListener(REALTIME_EVENTS.WORKOUT_UPDATED, handleDataUpdate);
      window.removeEventListener(REALTIME_EVENTS.WEIGHT_UPDATED, handleDataUpdate);
      window.removeEventListener(REALTIME_EVENTS.PROFILE_UPDATED, handleDataUpdate);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('online', handleResume);
    };
  }, [session?.user?.id, fetchUserData]);

  /* ── Meal saving integration ── */
  const handleSaveMeal = async (
    rawText: string,
    foods: ParsedFoodItem[],
    totals: { calories: number; protein: number; carbs: number; fat: number },
    targetDateStr?: string
  ): Promise<MealEntry> => {
    if (!session?.user) throw new Error('User not logged in');

    const resolvedDate = targetDateStr || getTodayDateString();
    const isToday = resolvedDate === getTodayDateString();
    let log = isToday ? todayNutrition : null;

    if (!log || log.date !== resolvedDate || log.user_id !== session.user.id) {
      log = await getOrCreateTodayNutritionLog(session.user.id, resolvedDate);
    }

    const createdMeal = await saveMealEntry(
      log.id,
      rawText,
      foods,
      totals,
      session.user.id,
      resolvedDate
    );

    if (isToday) {
      // Reload authoritative totals & meals from DB so client state never drifts
      const refreshedMeals = await getTodayMeals(log.id);
      const { data: refreshedLog } = await supabase
        .from('nutrition_logs')
        .select('*')
        .eq('id', log.id)
        .maybeSingle();
      if (refreshedLog) setTodayNutrition(refreshedLog as NutritionLog);
      setTodayMeals(refreshedMeals);
    }
    return createdMeal;
  };

  const handleSkipOnboarding = () => {
    setShowOnboarding(false);
    if (session) fetchUserData(session.user.id);
  };

  const handleResumeOnboarding = () => {
    setShowOnboarding(true);
  };

  /* ── Loading state (prevents post-login OnboardingWizard flash) ── */
  if (loading || (session && !profileLoaded)) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--fb-bg)', color: 'var(--fb-accent)', fontFamily: "var(--fb-font)", fontWeight: 600,
      }}>
        Loading FitBee...
      </div>
    );
  }

  /* ── 1. Not Authenticated ── */
  if (!session) {
    return <LoginForm onSuccess={() => { /* auth state change will handle */ }} />;
  }

  /* ── 1b. Transient profile load failure (never falsely show Onboarding!) ── */
  if (!profile && profileFetchError) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column', gap: 14,
        alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center',
        background: 'var(--fb-bg)', color: 'var(--fb-text)', fontFamily: "var(--fb-font)",
      }}>
        <p style={{ margin: 0, maxWidth: 360, color: 'var(--fb-text-secondary)', fontSize: 14 }}>
          {profileFetchError}
        </p>
        <button
          type="button"
          onClick={() => fetchUserData(session.user.id, true)}
          style={{
            padding: '10px 20px', borderRadius: 12, border: 'none', cursor: 'pointer',
            background: 'var(--fb-accent)', color: 'var(--fb-accent-on)', fontWeight: 700, fontSize: 14,
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  /* ── 2. Onboarding ── */
  if (!profile || showOnboarding) {
    return (
      <OnboardingWizard
        userId={session.user.id}
        onComplete={() => {
          setShowOnboarding(false);
          fetchUserData(session.user.id);
        }}
        onSkip={handleSkipOnboarding}
      />
    );
  }

  /* ── 3. Main Application ── */
  return (
    <ErrorBoundary>
      <div className="fb-app-shell">
        <DesktopSidebar
          activeTab={activeTab}
          activeHabitsSubRoute={habitsSubRoute}
          onSelectTab={handleBottomNavSelect}
          displayName={profile.display_name || 'FitBee User'}
          email={session.user.email || ''}
          onOpenProfile={() => {
            if (!profile.onboarding_completed) {
              handleResumeOnboarding();
            } else {
              navigateTo('settings', 'profile', { returnTab: activeTab });
            }
          }}
          onOpenTasks={() => {
            setHabitsInitialShortcut('tasks');
            navigateTo('habits', 'main', { habitsSub: 'tasks' });
          }}
          onOpenSleep={() => {
            setHabitsInitialShortcut('sleep');
            navigateTo('habits', 'main', { habitsSub: 'sleep' });
          }}
          onOpenTimeline={() => {
            setHabitsInitialShortcut('timeline');
            navigateTo('habits', 'main', { habitsSub: 'timeline' });
          }}
        />
        <main key={activeTab} className="fb-main-content fitbee-tab-content">
          {/* Home Dashboard */}
          {activeTab === 'home' && profile && (
            <HomeDashboard
              profile={profile}
              todayNutrition={todayNutrition}
              todayMeals={todayMeals}
              onResumeOnboarding={!profile.onboarding_completed ? handleResumeOnboarding : undefined}
              onNavigateSettings={() => {
                if (!profile.onboarding_completed) {
                  handleResumeOnboarding();
                } else {
                  navigateTo('settings', 'profile', { returnTab: 'home' });
                }
              }}
              onNavigateWalking={() => {
                setWorkoutInitialShortcut('walking');
                navigateTo('workout', 'main');
              }}
              onNavigateMeal={() => navigateTo('meal', 'main')}
              onNavigateWorkout={() => navigateTo('workout', 'main')}
              onNavigateSleep={() => {
                setHabitsInitialShortcut('sleep');
                navigateTo('habits', 'main', { habitsSub: 'sleep' });
              }}
            />
          )}

        {/* Log Meal Page */}
        {activeTab === 'meal' && profile && (
          <MealLogPage
            profile={profile}
            todayNutrition={todayNutrition}
            todayMeals={todayMeals}
            onSaveMeal={handleSaveMeal}
            onBackToHome={() => navigateTo('home', 'main')}
            initialDateStr={mealInitialDate}
            onConsumeInitialDate={() => setMealInitialDate(null)}
            onNavigateWalking={() => {
              setWorkoutInitialShortcut('walking');
              navigateTo('workout', 'main');
            }}
          />
        )}

        {/* Workout Page */}
        {activeTab === 'workout' && (
          <WorkoutPage
            profile={profile}
            onBackToHome={() => navigateTo('home', 'main')}
            resetSignal={tabResetNonce}
            initialShortcut={workoutInitialShortcut}
            onConsumeShortcut={() => setWorkoutInitialShortcut(null)}
          />
        )}

        {/* Habits Page */}
        {activeTab === 'habits' && profile && (
          <HabitsPage
            profile={profile}
            todayNutrition={todayNutrition}
            onBackToHome={() => navigateTo('home', 'main')}
            onNavigateWorkout={() => navigateTo('workout', 'main')}
            onNavigateMeal={(dateStr) => {
              setMealInitialDate(dateStr || null);
              navigateTo('meal', 'main');
            }}
            resetSignal={tabResetNonce}
            initialShortcut={habitsInitialShortcut}
            onConsumeShortcut={() => setHabitsInitialShortcut(null)}
            onSubRouteChange={handleHabitsSubRouteChange}
          />
        )}

        {/* Settings */}
        {activeTab === 'settings' && profile && (
          settingsSubView === 'profile' ? (
            <ProfileSettings
              profile={profile}
              userEmail={session.user.email || ''}
              onProfileUpdated={() => fetchUserData(session.user.id)}
              onSignOut={() => supabase.auth.signOut()}
              backLabel={profileReturnTab === 'home' ? 'Back to Home' : 'Back to Settings'}
              onBack={() => {
                if (profileReturnTab === 'home') {
                  navigateTo('home', 'main');
                } else {
                  navigateTo('settings', 'main');
                }
              }}
            />
          ) : settingsSubView === 'notifications' ? (
            <NotificationSettings
              profile={profile}
              onBack={() => navigateTo('settings', 'main')}
            />
          ) : (
          <div className="fb-page-container">
            <button
              type="button"
              onClick={() => navigateTo('home', 'main')}
              className="hd-settings-back-btn"
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
              Back
            </button>

            <div style={{ marginBottom: 22 }}>
              <h1 className="fb-section-heading">Settings</h1>
              <p className="fb-section-subtitle">Manage your theme, profile metrics, notifications, and account.</p>
            </div>

            <div className="fb-two-col-grid">
              {/* Left Column: Profile Summary + Theme Selector */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="hd-card" style={{ padding: '20px 22px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div
                      style={{
                        width: 50,
                        height: 50,
                        borderRadius: 16,
                        background: 'var(--fb-accent-soft)',
                        border: '1px solid var(--fb-accent-soft-border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 20,
                        fontWeight: 700,
                        color: 'var(--fb-accent-text)',
                        flexShrink: 0,
                      }}
                    >
                      {(profile.display_name || 'U')[0].toUpperCase()}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--fb-text)' }}>
                        {profile.display_name || 'FitBee User'}
                      </p>
                      <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--fb-text-muted)', wordBreak: 'break-all' }}>
                        {session.user.email}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Appearance Theme Preference Card */}
                <div className="hd-card" style={{ padding: '20px 22px' }}>
                  <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 4px' }}>
                    Appearance
                  </h2>
                  <p style={{ fontSize: 12.5, color: 'var(--fb-text-secondary)', margin: '0 0 14px' }}>
                    Switch between Botanical (Light), Forest (Dark), or match your device.
                  </p>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }} role="radiogroup" aria-label="Theme preference">
                    {([
                      { id: 'light', title: 'Botanical', sub: 'Light' },
                      { id: 'dark', title: 'Forest', sub: 'Dark' },
                      { id: 'system', title: 'System', sub: 'Auto' },
                    ] as { id: ThemePreference; title: string; sub: string }[]).map((opt) => {
                      const active = themePreference === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setThemePreference(opt.id)}
                          style={{
                            padding: '12px 8px',
                            borderRadius: 12,
                            border: active ? '1.5px solid var(--fb-accent)' : '1px solid var(--fb-border)',
                            backgroundColor: active ? 'var(--fb-accent-soft)' : 'var(--fb-surface-subtle)',
                            color: active ? 'var(--fb-accent-text)' : 'var(--fb-text-secondary)',
                            cursor: 'pointer',
                            textAlign: 'center',
                            fontFamily: 'inherit',
                            transition: 'all 150ms ease',
                          }}
                        >
                          <div style={{ fontSize: 13, fontWeight: 700 }}>{opt.title}</div>
                          <div style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>{opt.sub}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right Column: Settings Navigation & Sign Out */}
              <div>
                <div className="hd-card" style={{ padding: '8px 22px' }}>
                  <button
                    type="button"
                    className="hd-settings-item"
                    onClick={() => {
                      if (!profile.onboarding_completed) {
                        handleResumeOnboarding();
                      } else {
                        navigateTo('settings', 'profile', { returnTab: 'settings' });
                      }
                    }}
                  >
                    <div className="hd-settings-item-left">
                      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--fb-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                      <div>
                        <p className="hd-settings-item-label">Profile & Nutrition Targets</p>
                        <p className="hd-settings-item-desc">
                          {profile.onboarding_completed ? 'Update weight, customize targets & stats' : 'Tap to complete your profile'}
                        </p>
                      </div>
                    </div>
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="hd-settings-item"
                    onClick={() => navigateTo('settings', 'notifications')}
                  >
                    <div className="hd-settings-item-left">
                      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--fb-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                      </svg>
                      <div>
                        <p className="hd-settings-item-label">Notifications</p>
                        <p className="hd-settings-item-desc">Reminders for habits, food & workouts</p>
                      </div>
                    </div>
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </button>

                  <div className="hd-settings-item" style={{ borderBottom: 'none', cursor: 'default', opacity: 0.5 }} aria-disabled="true">
                    <div className="hd-settings-item-left">
                      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--fb-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      </svg>
                      <div>
                        <p className="hd-settings-item-label">Privacy & Data</p>
                        <p className="hd-settings-item-desc">Export & data controls coming soon</p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sign Out */}
                <button
                  type="button"
                  className="hd-signout-btn"
                  onClick={() => supabase.auth.signOut()}
                >
                  Sign Out
                </button>
              </div>
            </div>
          </div>
          )
        )}
      </main>

      {/* Bottom Navigation */}
      <BottomNav activeTab={activeTab} onSelectTab={handleBottomNavSelect} />

      {/* Developer Time Machine Panel (Visible in DEV mode only) */}
      {import.meta.env.DEV && <DevTimeMachine />}
      </div>
    </ErrorBoundary>
  );
};

export default App;

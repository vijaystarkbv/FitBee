import React from 'react';
import { NavTab } from './BottomNav';
import { useTheme, ThemePreference } from '../../services/themeService';

interface DesktopSidebarProps {
  activeTab: NavTab;
  activeHabitsSubRoute?: string | null;
  onSelectTab: (tab: NavTab) => void;
  displayName: string;
  email: string;
  onOpenProfile: () => void;
  onOpenTasks?: () => void;
  onOpenSleep?: () => void;
  onOpenTimeline?: () => void;
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  activeTab,
  activeHabitsSubRoute = 'main',
  onSelectTab,
  displayName,
  email,
  onOpenProfile,
  onOpenTasks,
  onOpenSleep,
  onOpenTimeline,
}) => {
  const isTimelineActive =
    activeTab === 'habits' &&
    (activeHabitsSubRoute === 'timeline' || activeHabitsSubRoute === 'timeline_analytics');
  const isTasksActive = activeTab === 'habits' && activeHabitsSubRoute === 'tasks';
  const isSleepActive = activeTab === 'habits' && activeHabitsSubRoute === 'sleep';
  const isHabitsHubActive = activeTab === 'habits' && !isTimelineActive && !isSleepActive && !isTasksActive;
  const { preference, setTheme } = useTheme();
  const initial = (displayName || email || 'U')[0].toUpperCase();

  const themeOptions: { id: ThemePreference; label: string; title: string }[] = [
    { id: 'light', label: 'Botanical', title: 'Light Botanical Theme' },
    { id: 'dark', label: 'Forest', title: 'Dark Forest Theme' },
    { id: 'system', label: 'Auto', title: 'Match System Preference' },
  ];

  return (
    <aside className="fb-desktop-sidebar" aria-label="Desktop Navigation">
      <div>
        {/* Brand */}
        <div className="fb-sidebar-brand">
          <div className="fb-sidebar-logo-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
              <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
            </svg>
          </div>
          <span className="fb-sidebar-brand-text">FitBee</span>
        </div>

        {/* Navigation Links */}
        <nav className="fb-sidebar-nav-list">
          <button
            type="button"
            className={`fb-sidebar-nav-btn${activeTab === 'home' ? ' active' : ''}`}
            aria-current={activeTab === 'home' ? 'page' : undefined}
            onClick={() => onSelectTab('home')}
            title="Home"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <polyline points="9 22 9 12 15 12 15 22" />
            </svg>
            <span className="fb-sidebar-label">Dashboard</span>
          </button>

          <button
            type="button"
            className={`fb-sidebar-nav-btn${isHabitsHubActive ? ' active' : ''}`}
            aria-current={isHabitsHubActive ? 'page' : undefined}
            onClick={() => onSelectTab('habits')}
            title="Routine & Analysis"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <polyline points="9 12 11 14 15 9" />
            </svg>
            <span className="fb-sidebar-label">Routine &amp; Analysis</span>
          </button>

          <button
            type="button"
            className={`fb-sidebar-nav-btn fb-sidebar-nav-btn--cta${activeTab === 'meal' ? ' active' : ''}`}
            aria-current={activeTab === 'meal' ? 'page' : undefined}
            onClick={() => onSelectTab('meal')}
            title="Log Meal"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span className="fb-sidebar-label">Log Meal</span>
          </button>

          <button
            type="button"
            className={`fb-sidebar-nav-btn${activeTab === 'workout' ? ' active' : ''}`}
            aria-current={activeTab === 'workout' ? 'page' : undefined}
            onClick={() => onSelectTab('workout')}
            title="Workout"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 12h12" />
              <path d="M4 8v8" />
              <path d="M20 8v8" />
              <path d="M2 10v4" />
              <path d="M22 10v4" />
            </svg>
            <span className="fb-sidebar-label">Workout</span>
          </button>

          {onOpenTasks && (
            <button
              type="button"
              className={`fb-sidebar-nav-btn${isTasksActive ? ' active' : ''}`}
              aria-current={isTasksActive ? 'page' : undefined}
              onClick={onOpenTasks}
              title="Daily Tasks"
            >
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="17" rx="3" />
                <path d="M8 10l2.5 2.5L16 7" />
                <line x1="8" y1="16.5" x2="16" y2="16.5" />
              </svg>
              <span className="fb-sidebar-label">Daily Tasks</span>
            </button>
          )}

          {onOpenTimeline && (
            <button
              type="button"
              className={`fb-sidebar-nav-btn${isTimelineActive ? ' active' : ''}`}
              aria-current={isTimelineActive ? 'page' : undefined}
              onClick={onOpenTimeline}
              title="Daily Timeline"
            >
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span className="fb-sidebar-label">Daily Timeline</span>
            </button>
          )}

          {onOpenSleep && (
            <button
              type="button"
              className={`fb-sidebar-nav-btn${isSleepActive ? ' active' : ''}`}
              aria-current={isSleepActive ? 'page' : undefined}
              onClick={onOpenSleep}
              title="Sleep Tracking"
            >
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
              </svg>
              <span className="fb-sidebar-label">Sleep Tracking</span>
            </button>
          )}

          <button
            type="button"
            className={`fb-sidebar-nav-btn${activeTab === 'settings' ? ' active' : ''}`}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            onClick={() => onSelectTab('settings')}
            title="Settings"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span className="fb-sidebar-label">Settings</span>
          </button>
        </nav>
      </div>

      {/* Footer: Theme Selector + Profile Quick Link */}
      <div className="fb-sidebar-footer">
        <div className="fb-sidebar-theme-switcher" role="group" aria-label="Appearance theme">
          {themeOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              title={opt.title}
              aria-pressed={preference === opt.id}
              className={`fb-theme-chip${preference === opt.id ? ' active' : ''}`}
            >
              {opt.id === 'light' && (
                <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              )}
              {opt.id === 'dark' && (
                <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              )}
              {opt.id === 'system' && (
                <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect width="20" height="14" x="2" y="3" rx="2" />
                  <line x1="8" x2="16" y1="21" y2="21" />
                  <line x1="12" x2="12" y1="17" y2="21" />
                </svg>
              )}
              <span className="fb-sidebar-theme-label">{opt.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="fb-sidebar-profile-btn"
          onClick={onOpenProfile}
          title="Open Profile & Nutrition Targets"
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              backgroundColor: 'var(--fb-accent-soft)',
              color: 'var(--fb-accent-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {initial}
          </div>
          <div className="fb-sidebar-footer-meta" style={{ minWidth: 0, overflow: 'hidden' }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fb-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {displayName || 'FitBee User'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--fb-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Profile & Targets
            </div>
          </div>
        </button>
      </div>
    </aside>
  );
};

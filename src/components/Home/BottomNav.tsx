import React from 'react';

export type NavTab = 'home' | 'meal' | 'workout' | 'settings' | 'habits';

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelectTab }) => {
  return (
    <nav className="hd-bottom-nav" aria-label="Primary navigation">
      <div className="hd-bottom-nav-inner">
        {/* Home */}
        <button
          type="button"
          className={`hd-nav-item${activeTab === 'home' ? ' active' : ''}`}
          aria-current={activeTab === 'home' ? 'page' : undefined}
          onClick={() => onSelectTab('home')}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            <polyline points="9 22 9 12 15 12 15 22" />
          </svg>
          Home
        </button>

        {/* Habits */}
        <button
          type="button"
          className={`hd-nav-item${activeTab === 'habits' ? ' active' : ''}`}
          aria-current={activeTab === 'habits' ? 'page' : undefined}
          onClick={() => onSelectTab('habits')}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <polyline points="9 12 11 14 15 9" />
          </svg>
          Routine
        </button>

        {/* Log Meal (FAB center) */}
        <button
          type="button"
          className="hd-nav-fab"
          aria-current={activeTab === 'meal' ? 'page' : undefined}
          onClick={() => onSelectTab('meal')}
        >
          <div className="hd-nav-fab-circle">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </div>
          Log Meal
        </button>

        {/* Workout */}
        <button
          type="button"
          className={`hd-nav-item${activeTab === 'workout' ? ' active' : ''}`}
          aria-current={activeTab === 'workout' ? 'page' : undefined}
          onClick={() => onSelectTab('workout')}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 12h12" />
            <path d="M4 8v8" />
            <path d="M20 8v8" />
            <path d="M2 10v4" />
            <path d="M22 10v4" />
          </svg>
          Workout
        </button>

        {/* Settings */}
        <button
          type="button"
          className={`hd-nav-item${activeTab === 'settings' ? ' active' : ''}`}
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => onSelectTab('settings')}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          Settings
        </button>
      </div>
    </nav>
  );
};

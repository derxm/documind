import React, { useEffect, useRef, useState } from 'react';
import { User, SlidersHorizontal, Bell, Shield, CreditCard } from 'lucide-react';

import { ProfileSettings } from '../../components/dashboard/settings/ProfileSettings';
import { PreferencesSettings } from '../../components/dashboard/settings/PreferencesSettings';
import { NotificationsSettings } from '../../components/dashboard/settings/NotificationsSettings';
import { SecuritySettings } from '../../components/dashboard/settings/SecuritySettings';
import { SubscriptionSettings } from '../../components/dashboard/settings/SubscriptionSettings';
import { useAuth } from '../../context/AuthContext';

// ---------------------------------------------------------------------------
// Initial state — shared across all panels
// ---------------------------------------------------------------------------
const INITIAL_PREFS = {
  theme: 'light',
  language: 'en',
  defaultFormat: 'PDF',
  defaultDifficulty: 'Medium',
  compactDashboard: false,
};

const INITIAL_NOTIFICATIONS = {
  docProcessing: true,
  aiSummaries: true,
  studyReminders: false,
  quizResults: true,
  productUpdates: false,
};

// ---------------------------------------------------------------------------
// Tab definitions
// ---------------------------------------------------------------------------
const TABS = [
  { id: 'profile', label: 'Profile', Icon: User },
  { id: 'preferences', label: 'Preferences', Icon: SlidersHorizontal },
  { id: 'notifications', label: 'Notifications', Icon: Bell },
  { id: 'security', label: 'Security', Icon: Shield },
  { id: 'subscription', label: 'Subscription', Icon: CreditCard },
];

// ---------------------------------------------------------------------------
// SettingsPage
// ---------------------------------------------------------------------------
export function SettingsPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('profile');
  const [profileOverrides, setProfileOverrides] = useState(null);
  const [prefs, setPrefs] = useState(INITIAL_PREFS);
  const [notifications, setNotifications] = useState(INITIAL_NOTIFICATIONS);
  const tabRefs = useRef({});

  useEffect(() => {
    setProfileOverrides(null);
  }, [user?.id]);

  const profile = profileOverrides || {
    name: user?.fullName || '',
    username: user?.email ? user.email.split('@')[0] : '',
    email: user?.email || '',
    avatarUrl: user?.avatarUrl || null,
    bio: '',
  };

  const handleTabKeyDown = (event, currentIndex) => {
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextTab = TABS[nextIndex];
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <div className="space-y-8 pb-12 max-w-5xl">

      {/* Page header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">Settings</h1>
        <p className="text-xs sm:text-sm text-text-secondary mt-1">
          Manage your account, preferences and workspace.
        </p>
      </div>

      {/* Layout: sidebar on lg+, horizontal tabs on smaller screens */}
      <div className="flex flex-col lg:flex-row gap-6">

        {/* ---------------------------------------------------------------- */}
        {/* Navigation                                                        */}
        {/* ---------------------------------------------------------------- */}

        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex items-center gap-1 overflow-x-auto pb-1 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:shrink-0 lg:w-52 lg:flex-col lg:items-stretch lg:space-y-1 lg:overflow-visible lg:px-0"
        >
          {TABS.map(({ id, label, Icon }, index) => (
            <button
              key={id}
              ref={(element) => { tabRefs.current[id] = element; }}
              id={`settings-tab-${id}`}
              role="tab"
              type="button"
              aria-selected={activeTab === id}
              aria-controls={`settings-panel-${id}`}
              tabIndex={activeTab === id ? 0 : -1}
              onClick={() => setActiveTab(id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`flex items-center gap-1.5 lg:gap-3 px-3.5 lg:px-4 py-2 lg:py-2.5 rounded-xl text-xs lg:text-sm font-medium text-left whitespace-nowrap transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-accent shrink-0 lg:w-full ${activeTab === id
                ? 'bg-accent text-white shadow-subtle'
                : 'text-text-secondary hover:text-primary hover:bg-background-subtle'
                }`}
            >
              <Icon className="h-3.5 w-3.5 lg:h-4 lg:w-4 shrink-0" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* Panel content                                                     */}
        {/* ---------------------------------------------------------------- */}
        <div className="flex-1 min-w-0">
          {TABS.map(({ id }) => (
            <div
              key={id}
              id={`settings-panel-${id}`}
              role="tabpanel"
              aria-labelledby={`settings-tab-${id}`}
              tabIndex={0}
              hidden={activeTab !== id}
            >
              {activeTab === id && id === 'profile' && (
                <ProfileSettings key={user?.id || 'profile'} profile={profile} onSave={setProfileOverrides} />
              )}
              {activeTab === id && id === 'preferences' && (
                <PreferencesSettings prefs={prefs} onSave={setPrefs} />
              )}
              {activeTab === id && id === 'notifications' && (
                <NotificationsSettings notifications={notifications} onSave={setNotifications} />
              )}
              {activeTab === id && id === 'security' && <SecuritySettings />}
              {activeTab === id && id === 'subscription' && <SubscriptionSettings />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default SettingsPage;

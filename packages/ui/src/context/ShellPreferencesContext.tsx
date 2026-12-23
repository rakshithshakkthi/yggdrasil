import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SHELL_PREFERENCES,
  ShellPreferencesSchema,
  type DevicePlatform,
  type ShellPreferences
} from '@yggdrasil/validation';
import { systemLogger } from '@yggdrasil/shared';

const LOCAL_STORAGE_PREFS_KEY = 'yggdrasil.shell_preferences.v1';

export interface ShellPreferencesContextValue {
  readonly platform: DevicePlatform;
  readonly preferences: ShellPreferences;
  readonly effectiveReducedMotion: boolean;
  updatePreferences(patch: Partial<ShellPreferences>): void;
  resetPreferences(): void;
}

const ShellPreferencesContext = createContext<ShellPreferencesContextValue | null>(null);

function loadStoredPreferences(): ShellPreferences {
  if (typeof window === 'undefined') {
    return DEFAULT_SHELL_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_PREFS_KEY);
    if (!raw) {
      return DEFAULT_SHELL_PREFERENCES;
    }
    const parsedJson: unknown = JSON.parse(raw);
    const validated = ShellPreferencesSchema.safeParse(parsedJson);
    if (validated.success) {
      return validated.data;
    }
    systemLogger.warn('preferences', 'invalid_stored_shell_preferences_reset');
    return DEFAULT_SHELL_PREFERENCES;
  } catch {
    systemLogger.warn('preferences', 'corrupt_stored_shell_preferences_reset');
    return DEFAULT_SHELL_PREFERENCES;
  }
}

export interface ShellPreferencesProviderProps {
  readonly platform: DevicePlatform;
  readonly children: React.ReactNode;
}

export function ShellPreferencesProvider({
  platform,
  children
}: ShellPreferencesProviderProps): React.JSX.Element {
  const [preferences, setPreferences] = useState<ShellPreferences>(() => loadStoredPreferences());
  const [osPrefersReducedMotion, setOsPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent): void => {
      setOsPrefersReducedMotion(event.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  const effectiveReducedMotion = useMemo(() => {
    if (preferences.reducedMotion === 'reduce') {
      return true;
    }
    if (preferences.reducedMotion === 'full') {
      return false;
    }
    return osPrefersReducedMotion;
  }, [preferences.reducedMotion, osPrefersReducedMotion]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute(
        'data-motion',
        effectiveReducedMotion ? 'reduce' : 'full'
      );
      document.documentElement.setAttribute('data-platform', platform);
    }
  }, [effectiveReducedMotion, platform]);

  const updatePreferences = useCallback((patch: Partial<ShellPreferences>) => {
    setPreferences((prev) => {
      const next = ShellPreferencesSchema.parse({ ...prev, ...patch });
      try {
        window.localStorage.setItem(LOCAL_STORAGE_PREFS_KEY, JSON.stringify(next));
      } catch {
        systemLogger.error('preferences', 'persist_shell_preferences_failed');
      }
      return next;
    });
  }, []);

  const resetPreferences = useCallback(() => {
    setPreferences(DEFAULT_SHELL_PREFERENCES);
    try {
      window.localStorage.setItem(
        LOCAL_STORAGE_PREFS_KEY,
        JSON.stringify(DEFAULT_SHELL_PREFERENCES)
      );
    } catch {
      systemLogger.error('preferences', 'reset_shell_preferences_failed');
    }
  }, []);

  const value = useMemo<ShellPreferencesContextValue>(
    () => ({
      platform,
      preferences,
      effectiveReducedMotion,
      updatePreferences,
      resetPreferences
    }),
    [platform, preferences, effectiveReducedMotion, updatePreferences, resetPreferences]
  );

  return (
    <ShellPreferencesContext.Provider value={value}>
      {children}
    </ShellPreferencesContext.Provider>
  );
}

export function useShellPreferences(): ShellPreferencesContextValue {
  const ctx = useContext(ShellPreferencesContext);
  if (!ctx) {
    throw new Error('useShellPreferences must be used inside ShellPreferencesProvider');
  }
  return ctx;
}

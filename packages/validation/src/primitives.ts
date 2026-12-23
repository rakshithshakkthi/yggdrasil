import { z } from 'zod';
import { isValidLocalDateOnly, isValidUtcIso, isValidUuid } from '@yggdrasil/shared';

export const UuidSchema = z.string().refine(isValidUuid, {
  message: 'Must be a valid canonical UUID.'
});

export const UtcIsoTimestampSchema = z.string().refine(isValidUtcIso, {
  message: 'Must be a valid UTC ISO-8601 timestamp ending in Z.'
});

export const LocalDateOnlySchema = z.string().refine(isValidLocalDateOnly, {
  message: 'Must be a valid calendar date formatted as YYYY-MM-DD.'
});

export const NonEmptyTrimmedStringSchema = z
  .string()
  .trim()
  .min(1, 'This field is required.');

export const DevicePlatformSchema = z.enum(['macos', 'android']);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

export const ReducedMotionPreferenceSchema = z.enum(['system', 'reduce', 'full']);
export type ReducedMotionPreference = z.infer<typeof ReducedMotionPreferenceSchema>;

export const ShellPreferencesSchema = z.object({
  quotationsEnabled: z.boolean().default(true),
  gamificationEnabled: z.boolean().default(true),
  reducedMotion: ReducedMotionPreferenceSchema.default('system'),
  desktopSidebarCollapsed: z.boolean().default(false),
  atmosphericBackdropsEnabled: z.boolean().default(true)
});

export type ShellPreferences = z.infer<typeof ShellPreferencesSchema>;

export const DEFAULT_SHELL_PREFERENCES: ShellPreferences = {
  quotationsEnabled: true,
  gamificationEnabled: true,
  reducedMotion: 'system',
  desktopSidebarCollapsed: false,
  atmosphericBackdropsEnabled: true
};

export interface DayWorkoutAllocation {
  readonly dayOfWeek:
    | 'monday'
    | 'tuesday'
    | 'wednesday'
    | 'thursday'
    | 'friday'
    | 'saturday'
    | 'sunday';
  readonly label: string;
  readonly focus: string;
  readonly isRunFocus: boolean;
}

/**
 * User's editable initial weekly structure per Directive Part 6.4.
 */
export const INITIAL_WEEKLY_WORKOUT_STRUCTURE: readonly DayWorkoutAllocation[] = [
  { dayOfWeek: 'monday', label: 'Monday', focus: 'Push', isRunFocus: false },
  { dayOfWeek: 'tuesday', label: 'Tuesday', focus: 'Pull', isRunFocus: false },
  { dayOfWeek: 'wednesday', label: 'Wednesday', focus: 'Legs + Abs', isRunFocus: false },
  { dayOfWeek: 'thursday', label: 'Thursday', focus: 'Recovery', isRunFocus: false },
  { dayOfWeek: 'friday', label: 'Friday', focus: 'Push', isRunFocus: false },
  { dayOfWeek: 'saturday', label: 'Saturday', focus: 'Pull', isRunFocus: false },
  {
    dayOfWeek: 'sunday',
    label: 'Sunday',
    focus: 'Mandatory one-hour run',
    isRunFocus: true
  }
] as const;

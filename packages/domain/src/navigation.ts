export type AppModuleId =
  | 'command-centre'
  | 'tasks'
  | 'academics'
  | 'placement-dsa'
  | 'fitness'
  | 'settings';

export type MobileNavGroupId = 'centre' | 'tasks' | 'study' | 'fitness' | 'vault';

export interface AppModuleDefinition {
  readonly id: AppModuleId;
  readonly label: string;
  readonly shortLabel: string;
  readonly romanIndex: string;
  readonly subtitle: string;
  readonly mobileGroup: MobileNavGroupId;
  readonly shortcutHint: string;
  readonly usesAtmosphericBackdrop: boolean;
}

export const APP_MODULES: readonly AppModuleDefinition[] = [
  {
    id: 'command-centre',
    label: 'Dashboard',
    shortLabel: 'Home',
    romanIndex: 'I',
    subtitle: 'Daily focus, living growth tree, empirical analytics, and activity stream.',
    mobileGroup: 'centre',
    shortcutHint: '1',
    usesAtmosphericBackdrop: true
  },
  {
    id: 'tasks',
    label: 'Tasks',
    shortLabel: 'Tasks',
    romanIndex: 'II',
    subtitle: 'Daily, upcoming, overdue, and completed commitments.',
    mobileGroup: 'tasks',
    shortcutHint: '2',
    usesAtmosphericBackdrop: false
  },
  {
    id: 'academics',
    label: 'Academics',
    shortLabel: 'Academics',
    romanIndex: 'III',
    subtitle: 'Semesters, subjects, assignments, and exams.',
    mobileGroup: 'study',
    shortcutHint: '3',
    usesAtmosphericBackdrop: false
  },
  {
    id: 'placement-dsa',
    label: 'Placement & DSA',
    shortLabel: 'DSA',
    romanIndex: 'IV',
    subtitle: 'Coding sessions, problem mastery, and revision tracking.',
    mobileGroup: 'study',
    shortcutHint: '4',
    usesAtmosphericBackdrop: false
  },
  {
    id: 'fitness',
    label: 'Fitness & Running',
    shortLabel: 'Fitness',
    romanIndex: 'V',
    subtitle: 'Workouts, personal bests, weekly split, and running pace.',
    mobileGroup: 'fitness',
    shortcutHint: '5',
    usesAtmosphericBackdrop: false
  },
  {
    id: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    romanIndex: 'VI',
    subtitle: 'Preferences, two-device LAN sync, and encrypted backups.',
    mobileGroup: 'vault',
    shortcutHint: '6',
    usesAtmosphericBackdrop: false
  }
] as const;

export interface MobileNavGroupDefinition {
  readonly id: MobileNavGroupId;
  readonly label: string;
  readonly defaultModule: AppModuleId;
  readonly modules: readonly AppModuleId[];
}

export const MOBILE_NAV_GROUPS: readonly MobileNavGroupDefinition[] = [
  {
    id: 'centre',
    label: 'Home',
    defaultModule: 'command-centre',
    modules: ['command-centre']
  },
  {
    id: 'tasks',
    label: 'Tasks',
    defaultModule: 'tasks',
    modules: ['tasks']
  },
  {
    id: 'study',
    label: 'Study',
    defaultModule: 'academics',
    modules: ['academics', 'placement-dsa']
  },
  {
    id: 'fitness',
    label: 'Fitness',
    defaultModule: 'fitness',
    modules: ['fitness']
  },
  {
    id: 'vault',
    label: 'Settings',
    defaultModule: 'settings',
    modules: ['settings']
  }
] as const;

export function getModuleDefinition(id: AppModuleId): AppModuleDefinition {
  const found = APP_MODULES.find((item) => item.id === id);
  if (!found) {
    return APP_MODULES[0]!;
  }
  return found;
}

export function getMobileGroupForModule(moduleId: AppModuleId): MobileNavGroupDefinition {
  const moduleDef = getModuleDefinition(moduleId);
  return (
    MOBILE_NAV_GROUPS.find((group) => group.id === moduleDef.mobileGroup) ??
    MOBILE_NAV_GROUPS[0]!
  );
}

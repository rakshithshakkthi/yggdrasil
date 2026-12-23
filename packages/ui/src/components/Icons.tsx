import React from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Compass,
  Copy,
  Dumbbell,
  Edit3,
  ExternalLink,
  HardDrive,
  Link2,
  Lock,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  WifiOff,
  X
} from 'lucide-react';
import type { AppModuleId, MobileNavGroupId } from '@yggdrasil/domain';

export {
  Activity,
  AlertTriangle,
  Archive,
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Compass,
  Copy,
  Dumbbell,
  Edit3,
  ExternalLink,
  HardDrive,
  Link2,
  Lock,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  WifiOff,
  X
};

export interface IconProps {
  readonly className?: string;
  readonly size?: number;
}

export function ModuleIcon({
  moduleId,
  size = 18,
  className = ''
}: IconProps & { readonly moduleId: AppModuleId }): React.JSX.Element {
  const common = { size, strokeWidth: 1.5, className, 'aria-hidden': true as const };
  switch (moduleId) {
    case 'command-centre':
      return <Compass {...common} />;
    case 'tasks':
      return <CheckSquare {...common} />;
    case 'academics':
      return <BookOpen {...common} />;
    case 'placement-dsa':
      return <Code2 {...common} />;
    case 'fitness':
      return <Dumbbell {...common} />;
    case 'settings':
      return <Settings {...common} />;
  }
}

export function MobileGroupIcon({
  groupId,
  size = 20,
  className = ''
}: IconProps & { readonly groupId: MobileNavGroupId }): React.JSX.Element {
  const common = { size, strokeWidth: 1.5, className, 'aria-hidden': true as const };
  switch (groupId) {
    case 'centre':
      return <Compass {...common} />;
    case 'tasks':
      return <CheckSquare {...common} />;
    case 'study':
      return <BookOpen {...common} />;
    case 'fitness':
      return <Dumbbell {...common} />;
    case 'vault':
      return <SlidersHorizontal {...common} />;
  }
}

/**
 * Minimal geometric astrolabe emblem rendered cleanly in SVG without decorative bloat.
 */
export function AstrolabeMark({
  size = 24,
  className = ''
}: IconProps): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="14" cy="14" r="11.5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" />
      <circle cx="14" cy="14" r="7.25" stroke="currentColor" strokeOpacity="0.8" strokeWidth="1" />
      <line x1="14" y1="1.5" x2="14" y2="26.5" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1" />
      <line x1="1.5" y1="14" x2="26.5" y2="14" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
      <circle cx="14" cy="14" r="1.75" fill="currentColor" />
    </svg>
  );
}

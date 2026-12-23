import React from 'react';
import type { AppModuleId } from '@yggdrasil/domain';
import { AcademicsModuleView } from './AcademicsModuleView.js';
import { CommandCentreView } from './CommandCentreView.js';
import { FitnessModuleView } from './FitnessModuleView.js';
import { PlacementDsaModuleView } from './PlacementDsaModuleView.js';
import { SettingsShellView } from './SettingsShellView.js';
import { TasksModuleView } from './TasksModuleView.js';

export interface ModuleViewProps {
  readonly activeModule: AppModuleId;
  readonly onNavigate: (moduleId: AppModuleId) => void;
}

export function ActiveModuleView({
  activeModule,
  onNavigate
}: ModuleViewProps): React.JSX.Element {
  switch (activeModule) {
    case 'command-centre':
      return <CommandCentreView onNavigate={onNavigate} />;
    case 'tasks':
      return <TasksModuleView />;
    case 'academics':
      return <AcademicsModuleView />;
    case 'placement-dsa':
      return <PlacementDsaModuleView />;
    case 'fitness':
      return <FitnessModuleView />;
    case 'settings':
      return <SettingsShellView />;
  }
}

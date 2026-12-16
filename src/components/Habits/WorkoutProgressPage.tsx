import React from 'react';
import { Profile } from '../../types/database.types';
import { WorkoutUnifiedWorkspace } from './analysis/WorkoutUnifiedWorkspace';

interface WorkoutProgressPageProps {
  profile: Profile;
  onBackToAnalysis: () => void;
}

export const WorkoutProgressPage: React.FC<WorkoutProgressPageProps> = ({
  profile,
  onBackToAnalysis,
}) => {
  return (
    <WorkoutUnifiedWorkspace
      profile={profile}
      initialTab="exercises"
      onBackToAnalysis={onBackToAnalysis}
    />
  );
};

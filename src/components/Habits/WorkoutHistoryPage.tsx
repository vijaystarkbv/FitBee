import React from 'react';
import { Profile } from '../../types/database.types';
import { WorkoutUnifiedWorkspace } from './analysis/WorkoutUnifiedWorkspace';

interface WorkoutHistoryPageProps {
  profile: Profile;
  onBackToAnalysis: () => void;
}

export const WorkoutHistoryPage: React.FC<WorkoutHistoryPageProps> = ({
  profile,
  onBackToAnalysis,
}) => {
  return (
    <WorkoutUnifiedWorkspace
      profile={profile}
      initialTab="sessions"
      onBackToAnalysis={onBackToAnalysis}
    />
  );
};

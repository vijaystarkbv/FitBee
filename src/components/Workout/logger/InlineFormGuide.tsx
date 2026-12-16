import React, { useState } from 'react';
import { MasterExercise } from '../../../types/database.types';
import { findExerciseDetail } from '../../../data/exerciseDetailData';
import { ExerciseVideoPlayer } from '../ExerciseDetail/ExerciseVideoPlayer';

interface InlineFormGuideProps {
  master: MasterExercise;
  defaultOpen?: boolean;
}

function splitTextToLines(text?: string | null): string[] {
  if (!text) return [];
  return text
    .split(/\r?\n|(?<=\.)\s+/)
    .map((line) => line.replace(/^\d+[.)]\s*/, '').trim())
    .filter(Boolean);
}

export const InlineFormGuide: React.FC<InlineFormGuideProps> = ({ master, defaultOpen = false }) => {
  const [open, setOpen] = useState(defaultOpen);

  const exName = master.exercise_name || master.name || 'Exercise';
  const detail = findExerciseDetail(exName);
  const primaryMuscles =
    detail?.primaryMuscles?.length ? detail.primaryMuscles : master.primary_muscles || [];
  const secondaryMuscles =
    detail?.secondaryMuscles?.length ? detail.secondaryMuscles : master.secondary_muscles || [];

  const steps = detail?.howToPerform?.length ? detail.howToPerform : splitTextToLines(master.instructions);
  const tips = detail?.tips?.length ? detail.tips : splitTextToLines(master.beginner_tips);
  const mistakes = splitTextToLines(master.common_mistakes);

  return (
    <div className="fb-form-guide">
      <button
        type="button"
        className="fb-form-guide-toggle"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--fb-accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
          <span>Form Video & Cues</span>
          {primaryMuscles.length > 0 && (
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--fb-text-muted)' }}>
              · {primaryMuscles.join(', ')}
            </span>
          )}
        </span>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 160ms ease',
            color: 'var(--fb-text-muted)',
          }}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div className="fb-form-guide-body">
          <div style={{ minWidth: 0 }}>
            <ExerciseVideoPlayer
              exerciseName={exName}
              primaryMuscles={primaryMuscles}
              secondaryMuscles={secondaryMuscles}
              animationUrl={master.animation_url}
            />
          </div>

          <div className="fb-form-guide-cues">
            {primaryMuscles.length > 0 && (
              <div>
                <strong style={{ color: 'var(--fb-text)' }}>Muscles: </strong>
                <span>{primaryMuscles.join(', ')}</span>
                {secondaryMuscles.length > 0 && (
                  <span style={{ color: 'var(--fb-text-muted)' }}> · Secondary: {secondaryMuscles.join(', ')}</span>
                )}
              </div>
            )}

            {steps.length > 0 && (
              <div>
                <strong style={{ color: 'var(--fb-text)' }}>How to Perform</strong>
                <ol className="fb-form-guide-list">
                  {steps.slice(0, 5).map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            )}

            {mistakes.length > 0 && (
              <div>
                <strong style={{ color: 'var(--fb-warning-text)' }}>Avoid</strong>
                <ul className="fb-form-guide-list">
                  {mistakes.slice(0, 3).map((m, idx) => (
                    <li key={idx}>{m}</li>
                  ))}
                </ul>
              </div>
            )}

            {tips.length > 0 && (
              <div>
                <strong style={{ color: 'var(--fb-accent-text)' }}>Coach Tip</strong>
                <ul className="fb-form-guide-list">
                  {tips.slice(0, 3).map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

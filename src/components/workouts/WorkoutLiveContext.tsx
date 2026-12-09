'use client';

/**
 * What a set row of the LIVE workout needs from the screen (the gym redesign,
 * Tasks C and D): the last session's sets per exercise, the reps-left
 * settings, and a calibration in progress. A context, so a member of a
 * superset or circuit reads it exactly as a single exercise does. Outside a
 * live workout the default applies: no "Last", no strip, no suggestions.
 */

import { createContext, useContext } from 'react';
import type { LastTime } from '@/lib/workouts/last-time';
import type { CalibrationResult } from '@/lib/workouts/rir';
import { DEFAULT_TRAINING_SETTINGS, type TrainingSettings } from '@/lib/workouts/training-settings';

export interface CalibrationState {
  clientId: string;
  /** The two set indexes: the rated set, then the set to failure. */
  first: number;
  second: number;
  stage: 'set1' | 'set2' | 'saving' | 'done';
  result?: CalibrationResult;
  error?: string;
}

export interface WorkoutLive {
  live: boolean;
  last: Readonly<Record<string, LastTime>>;
  training: TrainingSettings;
  calibration: CalibrationState | null;
  /** Null when a calibration cannot be started (supervised, already tried this workout, one is running). */
  startCalibration: ((clientId: string) => void) | null;
  endCalibration: () => void;
}

export const WORKOUT_LIVE_DEFAULT: WorkoutLive = { live: false, last: {}, training: DEFAULT_TRAINING_SETTINGS, calibration: null, startCalibration: null, endCalibration: () => undefined };

export const WorkoutLiveContext = createContext<WorkoutLive>(WORKOUT_LIVE_DEFAULT);

export function useWorkoutLive(): WorkoutLive {
  return useContext(WorkoutLiveContext);
}

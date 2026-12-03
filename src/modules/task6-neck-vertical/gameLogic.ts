export const GAMEPLAY_STAGE_NAMES = ['Star Catcher', 'Magical Gates', 'Cloud Surf', 'Creature Rescue', 'Guardian Finale'] as const;
export type AdventureStage = 'gates' | 'surf' | 'creatures' | 'guardian' | 'ending';
export type GameDifficulty = 'gentle' | 'steady' | 'focus';

export function nextAdventureStage(stage: AdventureStage): AdventureStage {
  switch (stage) {
    case 'gates': return 'surf';
    case 'surf': return 'creatures';
    case 'creatures': return 'guardian';
    case 'guardian': return 'ending';
    case 'ending': return 'ending';
  }
}

export function clampMovementToRange(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

/** Rejects a calibration that only captured one direction of the game input. */
export function hasBidirectionalRange(neutral: number, minimum: number, maximum: number, minSpan = 0.01) {
  return neutral - minimum >= minSpan && maximum - neutral >= minSpan;
}

/** Classifies direction as a proportion of the currently usable side of the range. */
export function getMovementDirection(value: number, neutral: number, minimum: number, maximum: number, deadzone = 0.06) {
  const offset = value - neutral;
  const sideRange = offset < 0 ? neutral - minimum : maximum - neutral;
  const relativeOffset = offset / Math.max(0.0001, sideRange);
  if (relativeOffset < -deadzone) return 'UP' as const;
  if (relativeOffset > deadzone) return 'DOWN' as const;
  return 'CENTER' as const;
}

/** Expands the patient's permitted input range across the bird's full flight lane. */
export function mapMovementToGameY(value: number, neutral: number, minimum: number, maximum: number) {
  const safeMinimum = Math.min(minimum, neutral);
  const safeMaximum = Math.max(maximum, neutral);
  const bounded = clampMovementToRange(value, safeMinimum, safeMaximum);
  if (bounded <= neutral) {
    const span = Math.max(0.0001, neutral - safeMinimum);
    return clampMovementToRange(0.5 - ((neutral - bounded) / span) * 0.4, 0.1, 0.5);
  }
  const span = Math.max(0.0001, safeMaximum - neutral);
  return clampMovementToRange(0.5 + ((bounded - neutral) / span) * 0.4, 0.5, 0.9);
}

export function getCollectionHitRadius(range: number, difficulty: GameDifficulty) {
  const scale = difficulty === 'gentle' ? 0.18 : difficulty === 'steady' ? 0.12 : 0.08;
  const minimum = difficulty === 'gentle' ? 0.018 : difficulty === 'steady' ? 0.014 : 0.012;
  return Math.max(minimum, Math.min(0.075, Math.max(0, range) * scale));
}

export function getGateHitRadius(range: number, difficulty: GameDifficulty) {
  const precision = difficulty === 'gentle' ? 0.2 : difficulty === 'steady' ? 0.15 : 0.12;
  const safeRange = Math.max(0, range);
  const minimum = difficulty === 'gentle' ? 0.025 : difficulty === 'steady' ? 0.018 : 0.01;
  return Math.min(0.07, Math.max(Math.min(minimum, safeRange * 0.48), safeRange * precision));
}

export function hasSessionDurationElapsed(elapsedSeconds: number, durationMinutes: number) {
  return elapsedSeconds >= durationMinutes * 60;
}


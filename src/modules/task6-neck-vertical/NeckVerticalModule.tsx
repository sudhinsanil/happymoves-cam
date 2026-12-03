import { useCallback, useEffect, useRef, useState } from 'react';
import { useCamera } from '@/hooks/useCamera';
import { useTracker } from '@/hooks/useTracker';
import type { TrackingFrame } from '@/services/tracking/types';
import { clampMovementToRange, GAMEPLAY_STAGE_NAMES, getCollectionHitRadius, getGateHitRadius, getMovementDirection, hasBidirectionalRange, hasSessionDurationElapsed, mapMovementToGameY, nextAdventureStage } from './gameLogic';
import type { AdventureStage } from './gameLogic';
import './neckVertical.css';

const STORAGE_KEY = 'happymoves:task6-neck-vertical:session';
const NEUTRAL_CALIBRATION_FRAMES = 45;
const CALIBRATION_FRAMES = 180;
const MIN_VISIBILITY = 0.5;
const GAME_MIN_Y = 0.1;
const GAME_MAX_Y = 0.9;
const GAME_RANGE = GAME_MAX_Y - GAME_MIN_Y;
const FRIEND_ROUTE_Y = [0.28, 0.72, 0.36] as const;
const EXPLORER_CHARACTERS = ['🧙', '🧝', '🦊', '🐻'] as const;
const SKY_REALMS = ['Cloud Trail', 'Moonlit Canopy', 'Crystal Highlands', 'Aurora Summit'] as const;
const STORY_BEATS = {
  gates: 'The old cloud bridge has vanished. Find three magical gates to rebuild the way.',
  surf: 'A playful sky storm rolls in. Settle on each calm cloud and hold briefly while the gust passes.',
  creatures: 'The cloud friends need an escort. Follow their glowing trail up, down, then up again to guide them home.',
  guardian: 'At the summit, the Sky Guardian blocks the way. Match its glowing treasure to soften its shield.',
  ending: 'The friends join hands and the sky road shines again. Your explorer has brought the lost cloud valley back to life!',
} as const;
const STAGE_NUMBER: Record<AdventureStage, number> = { gates: 2, surf: 3, creatures: 4, guardian: 5, ending: 5 };
const STAGE_NAME: Record<AdventureStage, string> = {
  gates: GAMEPLAY_STAGE_NAMES[1], surf: GAMEPLAY_STAGE_NAMES[2], creatures: GAMEPLAY_STAGE_NAMES[3],
  guardian: GAMEPLAY_STAGE_NAMES[4], ending: GAMEPLAY_STAGE_NAMES[4],
};
type SessionMetrics = {
  score: number;
  catches: number;
  attempts: number;
  stars: number;
  crystals: number;
  endReason: string;
  upwardExcursion: number;
  downwardExcursion: number;
  smoothness: number;
  elapsedSeconds: number;
  plannedDurationMinutes: number;
  savedAt: string;
};

type Phase = 'prepare' | 'setup' | 'calibrating' | 'playing' | 'paused' | 'summary';
type GameMode = 'story' | 'flappy';

const emptyMetrics: SessionMetrics = {
  score: 0, catches: 0, attempts: 0, stars: 0, crystals: 0, endReason: '', upwardExcursion: 0,
  downwardExcursion: 0, smoothness: 100, elapsedSeconds: 0, plannedDurationMinutes: 10, savedAt: '',
};

function readSavedSession(): SessionMetrics | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<SessionMetrics>;
    if (typeof parsed.score !== 'number' || typeof parsed.catches !== 'number') return null;
    return { ...emptyMetrics, ...parsed };
  } catch {
    return null;
  }
}

function targetPosition(min: number, max: number, awayFrom: number) {
  for (let i = 0; i < 20; i += 1) {
    const next = min + Math.random() * (max - min);
    if (Math.abs(next - awayFrom) >= 0.12) return next;
  }
  return awayFrom < (min + max) / 2 ? max : min;
}

function nextFriendRouteY(routeStep: number) {
  return FRIEND_ROUTE_Y[routeStep % FRIEND_ROUTE_Y.length];
}

function percentile(values: number[], fraction: number) {
  if (!values.length) return 0.5;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.round((sorted.length - 1) * fraction)];
}

export default function NeckVerticalModule() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const characterRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const smoothY = useRef(0.5);
  const lastMovementFrameAt = useRef<number | null>(null);
  const lastPositionReadoutAt = useRef(0);
  const lastValidTrackingAt = useRef<number | null>(null);
  const starYRef = useRef(0.16);
  const crystalYRef = useRef(0.82);
  const starArmed = useRef(true);
  const crystalArmed = useRef(true);
  const starApproach = useRef(false);
  const crystalApproach = useRef(false);
  const calibrationValues = useRef<number[]>([]);
  const neutralCalibrationValues = useRef<number[]>([]);
  const calibrationPositions = useRef<number[]>([]);
  const calibratedY = useRef(0.5);
  const comfortableMinY = useRef(0.1);
  const comfortableMaxY = useRef(0.9);
  const permittedMinY = useRef(0.1);
  const permittedMaxY = useRef(0.9);
  const elapsedSecondsRef = useRef(0);
  const totalVariation = useRef(0);
  const previousMappedY = useRef<number | null>(null);
  const previousMappedStep = useRef<number | null>(null);
  const totalAcceleration = useRef(0);
  const lastTelemetryUpdate = useRef(0);
  const audioRef = useRef<AudioContext | null>(null);
  const gateYRef = useRef(0.5);
  const gateArmedRef = useRef(true);
  const safeCloudYRef = useRef(0.5);
  const stormCloudYRef = useRef(0.2);
  const surfArmedRef = useRef(true);
  const surfHoldStartedAtRef = useRef<number | null>(null);
  const lastHoldUiAtRef = useRef(0);
  const adventureStageRef = useRef<AdventureStage>('gates');
  const gameModeRef = useRef<GameMode>('story');
  const stageProgressRef = useRef(0);
  const guardianHealthRef = useRef(3);
  const guardianWeakpointRef = useRef<'star' | 'crystal'>('star');
  const checkpointRef = useRef(0);
  const journeyPartRef = useRef<1 | 2>(1);
  const firstPartCatchesRef = useRef(0);
  const gateXRef = useRef(18);
  const dragonUnlockedRef = useRef(false);
  const [score, setScore] = useState(0);
  const [starY, setStarY] = useState(0.16);
  const [crystalY, setCrystalY] = useState(0.82);
  const [phase, setPhase] = useState<Phase>('prepare');
  const [calibrationStage, setCalibrationStage] = useState<'neutral' | 'range'>('neutral');
  const [comfortConfirmed, setComfortConfirmed] = useState(false);
  const [rangeCalibrated, setRangeCalibrated] = useState(false);
  const [upperLimitPercent, setUpperLimitPercent] = useState(100);
  const [lowerLimitPercent, setLowerLimitPercent] = useState(100);
  const [sessionEndReason, setSessionEndReason] = useState('');
  const [sessionDurationMinutes, setSessionDurationMinutes] = useState(10);
  const [difficulty, setDifficulty] = useState<'gentle' | 'steady' | 'focus'>('gentle');
  const [journeyPart, setJourneyPart] = useState<1 | 2>(1);
  const [gameMode, setGameMode] = useState<GameMode>('story');
  const [adventureStage, setAdventureStage] = useState<AdventureStage>('gates');
  const [stageProgress, setStageProgress] = useState(0);
  const [checkpoint, setCheckpoint] = useState(0);
  const [expeditionX, setExpeditionX] = useState(18);
  const [gateX, setGateX] = useState(34);
  const [realmIndex, setRealmIndex] = useState(0);
  const [explorerCharacter, setExplorerCharacter] = useState<(typeof EXPLORER_CHARACTERS)[number]>('🧙');
  const [treasureReveal, setTreasureReveal] = useState(false);
  const [pauseReason, setPauseReason] = useState<'manual' | 'tracking'>('manual');
  const [streak, setStreak] = useState(0);
  const [milestone, setMilestone] = useState('');
  const [gateY, setGateY] = useState(0.5);
  const [safeCloudY, setSafeCloudY] = useState(0.5);
  const [stormCloudY, setStormCloudY] = useState(0.2);
  const [surfHoldProgress, setSurfHoldProgress] = useState(0);
  const [gatePulse, setGatePulse] = useState(false);
  const [guardianHealth, setGuardianHealth] = useState(3);
  const [guardianWeakpoint, setGuardianWeakpoint] = useState<'star' | 'crystal'>('star');
  const [guardianImpact, setGuardianImpact] = useState(false);
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [calibrationError, setCalibrationError] = useState('');
  const [muted, setMuted] = useState(false);
  const [burst, setBurst] = useState<'star' | 'crystal' | null>(null);
  const [hasTracking, setHasTracking] = useState(false);
  const [movementReadout, setMovementReadout] = useState({ y: 0.5, direction: 'CENTER' as 'UP' | 'CENTER' | 'DOWN' });
  const [metrics, setMetrics] = useState<SessionMetrics>(emptyMetrics);
  const [savedSession, setSavedSession] = useState<SessionMetrics | null>(readSavedSession);

  const camera = useCamera(videoRef);
  const tracker = useTracker({
    kind: 'pose', videoRef, canvasRef, enabled: camera.status === 'active',
    onFrame: useCallback((frame: TrackingFrame) => {
      const landmarks = frame.pose;
      if (!landmarks || landmarks.length < 9) {
        setHasTracking(false);
        return;
      }
      const nose = landmarks[0];
      const leftEar = landmarks[7];
      const rightEar = landmarks[8];
      if ([nose, leftEar, rightEar].some((point) => !point || (point.visibility ?? 1) < MIN_VISIBILITY)) {
        setHasTracking(false);
        return;
      }
      lastValidTrackingAt.current = performance.now();
      setHasTracking(true);

      // Task 06 mapping: Y = clamp(0.1, 0.9, 0.5 + (noseY - earMidY) * 3.0).
      const earMidY = (leftEar.y + rightEar.y) / 2;
      const deltaY = nose.y - earMidY;
      const mappedY = clampMovementToRange(0.5 + deltaY * 3.0, 0.1, 0.9);

      if (phase === 'calibrating') {
        const readoutNow = performance.now();
        if (calibrationStage === 'neutral') {
          if (readoutNow - lastPositionReadoutAt.current >= 100) {
            lastPositionReadoutAt.current = readoutNow;
            setMovementReadout({ y: 0.5, direction: 'CENTER' });
          }
          neutralCalibrationValues.current.push(mappedY);
          setCalibrationProgress(Math.min(40, Math.round(neutralCalibrationValues.current.length / NEUTRAL_CALIBRATION_FRAMES * 40)));
        } else {
          if (readoutNow - lastPositionReadoutAt.current >= 100) {
            lastPositionReadoutAt.current = readoutNow;
            const displayMin = calibratedY.current - 0.1;
            const displayMax = calibratedY.current + 0.1;
            setMovementReadout({ y: mapMovementToGameY(mappedY, calibratedY.current, displayMin, displayMax), direction: getMovementDirection(mappedY, calibratedY.current, displayMin, displayMax) });
          }
          calibrationValues.current.push(deltaY);
          calibrationPositions.current.push(mappedY);
          setCalibrationProgress(40 + Math.min(60, Math.round(calibrationPositions.current.length / CALIBRATION_FRAMES * 60)));
        }
        return;
      }
      if (phase !== 'playing') return;

      // Keep the prescribed nose-to-ear mapping, constrain physical input to
      // the patient's chosen range, then map that range across the full flight lane.
      const inputY = clampMovementToRange(mappedY, permittedMinY.current, permittedMaxY.current);
      const gameTargetY = mapMovementToGameY(inputY, calibratedY.current, permittedMinY.current, permittedMaxY.current);
      const readoutNow = performance.now();
      if (readoutNow - lastPositionReadoutAt.current >= 100) {
        lastPositionReadoutAt.current = readoutNow;
        setMovementReadout({
          y: gameTargetY,
          direction: getMovementDirection(inputY, calibratedY.current, permittedMinY.current, permittedMaxY.current),
        });
      }
      const frameTime = performance.now();
      const frameDelta = lastMovementFrameAt.current === null ? 1000 / 30 : Math.min(50, Math.max(8, frameTime - lastMovementFrameAt.current));
      lastMovementFrameAt.current = frameTime;
      // Time-based easing keeps flight feel consistent when camera frame rate varies.
      const smoothing = 1 - Math.exp(-frameDelta / 105);
      smoothY.current += (gameTargetY - smoothY.current) * smoothing;
      const currentY = smoothY.current;
      if (characterRef.current) characterRef.current.style.top = `${currentY * 100}%`;
      if (sceneRef.current) sceneRef.current.style.setProperty('--flight-shift', `${(0.5 - currentY) * 70}px`);
      if (characterRef.current) {
        characterRef.current.style.left = journeyPartRef.current === 1 ? '50%' : `${expeditionX}%`;
      }

      const previous = previousMappedY.current;
      if (previous !== null) {
        const step = currentY - previous;
        const movement = Math.abs(step);
        totalVariation.current += movement;
        if (previousMappedStep.current !== null) totalAcceleration.current += Math.abs(step - previousMappedStep.current);
        previousMappedStep.current = step;
      }
      previousMappedY.current = currentY;
      const up = Math.max(0, (calibratedY.current - inputY) / Math.max(0.001, calibratedY.current - permittedMinY.current) * 100);
      const down = Math.max(0, (inputY - calibratedY.current) / Math.max(0.001, permittedMaxY.current - calibratedY.current) * 100);
      // A transparent movement-path estimate, not a clinical measure.
      const smoothnessRatio = totalVariation.current === 0 ? 0 : totalAcceleration.current / totalVariation.current;
      const smoothness = Math.round(100 / (1 + smoothnessRatio));
      const now = Date.now();
      if (now - lastTelemetryUpdate.current >= 250) {
        lastTelemetryUpdate.current = now;
        setMetrics((current) => ({
          ...current,
          upwardExcursion: Math.max(current.upwardExcursion, Math.min(100, up)),
          downwardExcursion: Math.max(current.downwardExcursion, Math.min(100, down)),
          smoothness,
          elapsedSeconds: elapsedSecondsRef.current,
        }));
      }

      const collect = (kind: 'star' | 'crystal') => {
        const partOne = journeyPartRef.current === 1;
        const guardianRound = journeyPartRef.current === 2 && adventureStageRef.current === 'guardian';
        if (!partOne && !guardianRound) return;
        const yRef = kind === 'star' ? starYRef : crystalYRef;
        const armed = kind === 'star' ? starArmed : crystalArmed;
        const approach = kind === 'star' ? starApproach : crystalApproach;
        const distance = Math.abs(currentY - yRef.current);
        const range = GAME_RANGE;
        const hitDistance = getCollectionHitRadius(range, difficulty);
        const approachDistance = Math.max(hitDistance * 2, range * 0.2);
        if (distance < approachDistance && armed.current) approach.current = true;
        if (distance < hitDistance && armed.current) {
          armed.current = false;
          approach.current = false;
          setBurst(kind);
          window.setTimeout(() => setBurst(null), 550);
          setScore((value) => value + 50);
          setStreak((value) => value + 1);
          setMetrics((value) => ({ ...value, score: value.score + 50, catches: value.catches + 1, attempts: value.attempts + 1, [kind === 'star' ? 'stars' : 'crystals']: value[kind === 'star' ? 'stars' : 'crystals'] + 1 }));
          if (partOne) {
            firstPartCatchesRef.current += 1;
            if (firstPartCatchesRef.current >= 3) {
              journeyPartRef.current = 2;
              setJourneyPart(2);
              gateArmedRef.current = true;
              const firstStoryGate = targetPosition(GAME_MIN_Y + 0.02, GAME_MAX_Y - 0.02, currentY);
              gateYRef.current = firstStoryGate;
              setGateY(firstStoryGate);
              gateXRef.current = 34;
              setGateX(34);
              setMilestone('Star Catcher cleared! Your explorer begins the Cloud Trail.');
              window.setTimeout(() => setMilestone(''), 3000);
            }
          } else if (guardianRound) {
            const matchedWeakpoint = kind === guardianWeakpointRef.current;
            setGuardianImpact(true);
            window.setTimeout(() => setGuardianImpact(false), 420);
            if (matchedWeakpoint) {
              const health = Math.max(0, guardianHealthRef.current - 1);
              guardianHealthRef.current = health;
              setGuardianHealth(health);
              const nextWeakpoint = guardianWeakpointRef.current === 'star' ? 'crystal' : 'star';
              guardianWeakpointRef.current = nextWeakpoint;
              setGuardianWeakpoint(nextWeakpoint);
              if (health === 0) {
                adventureStageRef.current = nextAdventureStage(adventureStageRef.current);
                setAdventureStage(adventureStageRef.current);
                setMilestone('The Sky Guardian steps aside. The ending is here!');
              } else {
                setMilestone('Direct hit! The Guardian’s shield weakens. Watch for the next glowing treasure.');
                window.setTimeout(() => setMilestone(''), 1600);
              }
            } else {
              setMilestone(`Blocked! Wait for the glowing ${guardianWeakpointRef.current} and follow it.`);
              window.setTimeout(() => setMilestone(''), 1600);
            }
          }
          if (!muted) {
            try {
              const context = audioRef.current ?? new AudioContext();
              audioRef.current = context;
              void context.resume();
              const oscillator = context.createOscillator();
              const gain = context.createGain();
              oscillator.type = 'sine';
              oscillator.frequency.value = kind === 'star' ? 880 : 660;
              gain.gain.setValueAtTime(0.08, context.currentTime);
              gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.22);
              oscillator.connect(gain).connect(context.destination);
              oscillator.start();
              oscillator.stop(context.currentTime + 0.22);
            } catch { /* Audio is optional; collection still works when unavailable. */ }
          }
          const lowBand = kind === 'star' ? GAME_MIN_Y + 0.02 : 0.56;
          const highBand = kind === 'star' ? 0.44 : GAME_MAX_Y - 0.02;
          const next = targetPosition(lowBand, highBand, currentY);
          yRef.current = next;
          if (kind === 'star') setStarY(next); else setCrystalY(next);
        } else if (distance > approachDistance && approach.current) {
          approach.current = false;
          armed.current = false;
          setMetrics((value) => ({ ...value, attempts: value.attempts + 1 }));
          setStreak(0);
          const lowBand = kind === 'star' ? GAME_MIN_Y + 0.02 : 0.56;
          const highBand = kind === 'star' ? 0.44 : GAME_MAX_Y - 0.02;
          const next = targetPosition(lowBand, highBand, currentY);
          yRef.current = next;
          if (kind === 'star') setStarY(next); else setCrystalY(next);
        } else if (distance > approachDistance * 1.15) {
          armed.current = true;
        }
      };
      collect('star');
      collect('crystal');
      const gateRange = GAME_RANGE;
      const gateRadius = getGateHitRadius(gateRange, difficulty);
      const currentStage = adventureStageRef.current;
      const checkpointMode = currentStage === 'gates' || currentStage === 'creatures';
      if (journeyPartRef.current === 2 && currentStage === 'surf') {
        const safeDistance = Math.abs(currentY - safeCloudYRef.current);
        const inCalmCloud = safeDistance <= gateRadius * 1.4;
        const now = performance.now();
        const rideDuration = difficulty === 'gentle' ? 550 : difficulty === 'steady' ? 850 : 1150;
        if (surfArmedRef.current && inCalmCloud) {
          surfHoldStartedAtRef.current ??= now;
          const heldFor = now - surfHoldStartedAtRef.current;
          if (now - lastHoldUiAtRef.current > 100) {
            lastHoldUiAtRef.current = now;
            setSurfHoldProgress(Math.min(100, heldFor / rideDuration * 100));
          }
          if (heldFor < rideDuration) {
            // Stay in the calm cloud briefly to ride out each gust.
          } else {
            surfArmedRef.current = false;
            surfHoldStartedAtRef.current = null;
            setSurfHoldProgress(0);
            stageProgressRef.current += 1;
            setStageProgress(stageProgressRef.current);
            setGatePulse(true);
            window.setTimeout(() => setGatePulse(false), 650);
            checkpointRef.current += 1;
            setCheckpoint(checkpointRef.current % 5 || 5);
            const nextX = [34, 50, 66, 82, 92][checkpointRef.current % 5];
            setExpeditionX(nextX);
            gateXRef.current = nextX;
            setMilestone('You rode out the gust on a calm cloud!');
            window.setTimeout(() => setMilestone(''), 2000);
            if (checkpointRef.current % 3 === 0) {
              setTreasureReveal(true);
              window.setTimeout(() => setTreasureReveal(false), 1800);
            }
            if (stageProgressRef.current >= 3) {
              adventureStageRef.current = 'creatures';
              setAdventureStage('creatures');
              stageProgressRef.current = 0;
              setStageProgress(0);
              gateYRef.current = nextFriendRouteY(0);
              setGateY(gateYRef.current);
              gateArmedRef.current = true;
              setMilestone('Three gusts passed! Follow the wandering friends.');
            } else {
              const nextSafe = targetPosition(GAME_MIN_Y + 0.02, GAME_MAX_Y - 0.02, currentY);
              safeCloudYRef.current = nextSafe;
              setSafeCloudY(nextSafe);
              const nextStorm = nextSafe < 0.5 ? GAME_MAX_Y - 0.02 : GAME_MIN_Y + 0.02;
              stormCloudYRef.current = nextStorm;
              setStormCloudY(nextStorm);
              surfArmedRef.current = true;
            }
          }
        } else if (surfArmedRef.current && !inCalmCloud) {
          surfHoldStartedAtRef.current = null;
          setSurfHoldProgress(0);
        } else if (!surfArmedRef.current && safeDistance > gateRadius * 1.8) {
          surfArmedRef.current = true;
        }
      }
      if (journeyPartRef.current === 2 && checkpointMode && gateArmedRef.current) {
        const checkpointDistance = Math.abs(currentY - gateYRef.current);
        const reachedCheckpoint = checkpointDistance <= gateRadius;
        if (reachedCheckpoint) {
          gateArmedRef.current = false;
          stageProgressRef.current += 1;
          setStageProgress(stageProgressRef.current);
          setGatePulse(true);
          window.setTimeout(() => setGatePulse(false), 650);
          checkpointRef.current += 1;
          const checkpointNumber = checkpointRef.current;
          if (gameModeRef.current === 'flappy') {
            setScore((value) => value + 50);
            setMetrics((value) => ({ ...value, score: value.score + 50 }));
            setStreak((value) => value + 1);
          }
          const positions = [18, 34, 50, 66, 82, 92];
          const checkpointX = positions[checkpointNumber % 5 || 5];
          setExpeditionX(checkpointX);
          setCheckpoint(checkpointNumber % 5 || 5);
          const surpriseReveal = gameModeRef.current !== 'flappy' && (checkpointNumber % 3 === 0 || checkpointNumber % 5 === 0);
          setTreasureReveal(surpriseReveal);
          setMilestone(gameModeRef.current === 'flappy' ? '' : surpriseReveal ? 'Surprise! A hidden treasure and new scenery appear!' : adventureStageRef.current === 'gates' ? 'Gate passed! A new part of the road appears.' : 'A cloud friend is safely home!');
          window.setTimeout(() => { setMilestone(''); setTreasureReveal(false); }, gameModeRef.current === 'flappy' ? 0 : 2600);
          if (checkpointNumber % 5 === 0) {
            setRealmIndex((value) => (value + 1) % SKY_REALMS.length);
            setExpeditionX(18);
          }
          const nextX = checkpointNumber % 5 === 0 ? 34 : positions[(checkpointNumber + 1) % 5 || 5];
          gateXRef.current = nextX;
          setGateX(nextX);
          const nextGate = currentStage === 'creatures'
            ? nextFriendRouteY(stageProgressRef.current)
            : targetPosition(GAME_MIN_Y + 0.02, GAME_MAX_Y - 0.02, currentY);
          gateYRef.current = nextGate;
          setGateY(nextGate);
          if (stageProgressRef.current >= 3) {
            if (gameModeRef.current === 'flappy') {
              stageProgressRef.current = 0;
              setStageProgress(0);
              setMilestone('Gate run complete! A fresh flight path is ahead.');
              window.setTimeout(() => setMilestone(''), 1800);
            } else {
            const nextStage = nextAdventureStage(adventureStageRef.current);
            adventureStageRef.current = nextStage;
            setAdventureStage(nextStage);
            stageProgressRef.current = 0;
            setStageProgress(0);
            if (nextStage === 'guardian') {
              setRealmIndex((value) => (value + 1) % SKY_REALMS.length);
              guardianHealthRef.current = 3;
              guardianWeakpointRef.current = 'star';
              setGuardianHealth(3);
              setGuardianWeakpoint('star');
              starArmed.current = true;
              crystalArmed.current = true;
              starApproach.current = false;
              crystalApproach.current = false;
            }
            gateArmedRef.current = false;
            if (nextStage === 'surf') {
              surfArmedRef.current = true;
              const safeY = targetPosition(GAME_MIN_Y + 0.02, GAME_MAX_Y - 0.02, currentY);
              safeCloudYRef.current = safeY;
              setSafeCloudY(safeY);
              const stormY = safeY < 0.5 ? GAME_MAX_Y - 0.02 : GAME_MIN_Y + 0.02;
              stormCloudYRef.current = stormY;
              setStormCloudY(stormY);
              setMilestone('Three gates open! A gusty stretch is ahead. Find the blue calm clouds.');
            } else {
              setMilestone('Three friends are safe! The Sky Guardian waits at the summit.');
            }
            }
          }
        }
      } else if (journeyPartRef.current === 2 && !gateArmedRef.current && Math.abs(currentY - gateYRef.current) > gateRadius * 1.15) {
        gateArmedRef.current = true;
      } else if (journeyPartRef.current !== 2 && !gateArmedRef.current) {
        gateArmedRef.current = true;
      }
    }, [calibrationStage, difficulty, expeditionX, journeyPart, phase, muted]),
  });

  useEffect(() => {
    if (phase !== 'playing') return;
    const watchdog = window.setInterval(() => {
      const stale = lastValidTrackingAt.current === null || performance.now() - lastValidTrackingAt.current > 1800;
      if (camera.status !== 'active' || tracker.status === 'error' || stale) {
        setPauseReason('tracking');
        setHasTracking(false);
        setPhase('paused');
      }
    }, 250);
    return () => window.clearInterval(watchdog);
  }, [camera.status, phase, tracker.status]);

  useEffect(() => {
    if (phase !== 'playing') return;
    const timer = window.setInterval(() => {
      elapsedSecondsRef.current += 1;
      const elapsedSeconds = elapsedSecondsRef.current;
      setMetrics((current) => ({ ...current, elapsedSeconds }));
      if (hasSessionDurationElapsed(elapsedSeconds, sessionDurationMinutes)) {
        const reason = 'Session target reached';
        setSessionEndReason(reason);
        setMetrics((current) => ({ ...current, elapsedSeconds, endReason: reason }));
        setPhase('summary');
        camera.stop();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [camera.stop, phase, sessionDurationMinutes]);

  useEffect(() => {
    if (phase !== 'calibrating') return;
    if (calibrationStage === 'neutral' && neutralCalibrationValues.current.length >= NEUTRAL_CALIBRATION_FRAMES) {
      calibratedY.current = percentile(neutralCalibrationValues.current, 0.5);
      calibrationPositions.current = [];
      setCalibrationStage('range');
      setCalibrationProgress(40);
      return;
    }
    if (calibrationStage !== 'range' || calibrationPositions.current.length < CALIBRATION_FRAMES) return;
    const measuredMin = percentile(calibrationPositions.current, 0.1);
    const measuredMax = percentile(calibrationPositions.current, 0.9);
    if (!hasBidirectionalRange(calibratedY.current, measuredMin, measuredMax)) {
      setCalibrationError('We did not detect movement in both directions. Recenter, then gently look up, return to center, and look down within your comfortable range before recalibrating.');
      setRangeCalibrated(false);
      setPhase('setup');
      return;
    }
    comfortableMinY.current = measuredMin;
    comfortableMaxY.current = measuredMax;
    const comfortableLimitPercent = 100;
    setUpperLimitPercent(comfortableLimitPercent);
    setLowerLimitPercent(comfortableLimitPercent);
    permittedMinY.current = calibratedY.current - (calibratedY.current - comfortableMinY.current) * comfortableLimitPercent / 100;
    permittedMaxY.current = calibratedY.current + (comfortableMaxY.current - calibratedY.current) * comfortableLimitPercent / 100;
    setRangeCalibrated(true);
    const nextStar = targetPosition(GAME_MIN_Y + 0.02, 0.44, 0.5);
    const nextCrystal = targetPosition(0.56, GAME_MAX_Y - 0.02, 0.5);
    starYRef.current = nextStar;
    crystalYRef.current = nextCrystal;
    setStarY(nextStar);
    setCrystalY(nextCrystal);
    setPhase('setup');
    previousMappedY.current = null;
    previousMappedStep.current = null;
    lastMovementFrameAt.current = null;
    totalVariation.current = 0;
    totalAcceleration.current = 0;
    elapsedSecondsRef.current = 0;
    setStreak(0);
    lastTelemetryUpdate.current = 0;
  }, [calibrationStage, phase, calibrationProgress]);

  useEffect(() => {
    if (phase !== 'calibrating') return;
    const timeout = window.setTimeout(() => {
      if (calibrationStage === 'neutral' && neutralCalibrationValues.current.length < NEUTRAL_CALIBRATION_FRAMES || calibrationStage === 'range' && calibrationPositions.current.length < CALIBRATION_FRAMES) {
        setCalibrationError('We could not finish calibration. Recenter in view and try again, moving only within a comfortable range.');
        setPhase('setup');
      }
    }, 25000);
    return () => window.clearTimeout(timeout);
  }, [calibrationStage, phase]);

  useEffect(() => {
    if (phase !== 'playing' && phase !== 'paused' && phase !== 'summary') return;
    const savedAt = new Date().toISOString();
    const snapshot = { ...metrics, score, savedAt };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      setSavedSession(snapshot);
    } catch { /* Private browsing or storage limits should not stop a session. */ }
  }, [metrics, phase, score]);

  useEffect(() => () => { void audioRef.current?.close(); }, []);

  const startCalibration = () => {
    calibrationValues.current = [];
    neutralCalibrationValues.current = [];
    calibrationPositions.current = [];
    setCalibrationStage('neutral');
    setRangeCalibrated(false);
    setCalibrationError('');
    setCalibrationProgress(0);
    setPhase('calibrating');
  };

  const startNewSession = () => {
    setScore(0);
    dragonUnlockedRef.current = false;
    setMetrics({ ...emptyMetrics, plannedDurationMinutes: sessionDurationMinutes });
    const isFlappyFlight = gameModeRef.current === 'flappy';
    journeyPartRef.current = isFlappyFlight ? 2 : 1;
    firstPartCatchesRef.current = 0;
    setJourneyPart(isFlappyFlight ? 2 : 1);
    adventureStageRef.current = 'gates';
    stageProgressRef.current = 0;
    checkpointRef.current = 0;
    setAdventureStage('gates');
    setStageProgress(0);
    setCheckpoint(0);
    setRealmIndex(0);
    gateXRef.current = 34;
    setExpeditionX(18);
    setGateX(34);
    gateArmedRef.current = true;
    surfArmedRef.current = false;
    surfHoldStartedAtRef.current = null;
    setSurfHoldProgress(0);
    safeCloudYRef.current = 0.5;
    stormCloudYRef.current = GAME_MIN_Y + 0.02;
    setSafeCloudY(0.5);
    setStormCloudY(GAME_MIN_Y + 0.02);
    const firstGate = targetPosition(GAME_MIN_Y + 0.02, GAME_MAX_Y - 0.02, 0.5);
    gateYRef.current = firstGate;
    setGateY(firstGate);
    setTreasureReveal(false);
    guardianHealthRef.current = 3;
    guardianWeakpointRef.current = 'star';
    setGuardianHealth(3);
    setGuardianWeakpoint('star');
    setGuardianImpact(false);
    setMilestone('');
    elapsedSecondsRef.current = 0;
    smoothY.current = 0.5;
    lastMovementFrameAt.current = null;
    setMovementReadout({ y: 0.5, direction: 'CENTER' });
    if (characterRef.current) characterRef.current.style.top = '50%';
    starArmed.current = true;
    crystalArmed.current = true;
    starApproach.current = false;
    crystalApproach.current = false;
    const nextStar = targetPosition(GAME_MIN_Y + 0.02, 0.44, 0.5);
    const nextCrystal = targetPosition(0.56, GAME_MAX_Y - 0.02, 0.5);
    starYRef.current = nextStar;
    crystalYRef.current = nextCrystal;
    setStarY(nextStar);
    setCrystalY(nextCrystal);
    setStreak(0);
    setSessionEndReason('');
    setPhase('playing');
  };

  const startAnotherAdventure = useCallback(() => {
    journeyPartRef.current = 1;
    firstPartCatchesRef.current = 0;
    setJourneyPart(1);
    adventureStageRef.current = 'gates';
    stageProgressRef.current = 0;
    checkpointRef.current = 0;
    setAdventureStage('gates');
    setStageProgress(0);
    setCheckpoint(0);
    setRealmIndex((current) => (current + 1) % SKY_REALMS.length);
    setExpeditionX(18);
    gateXRef.current = 18;
    setGateX(34);
    gateArmedRef.current = true;
    surfArmedRef.current = false;
    surfHoldStartedAtRef.current = null;
    setSurfHoldProgress(0);
    setSafeCloudY(0.5);
    safeCloudYRef.current = 0.5;
    setStormCloudY(GAME_MIN_Y + 0.02);
    stormCloudYRef.current = GAME_MIN_Y + 0.02;
    setTreasureReveal(false);
    guardianHealthRef.current = 3;
    guardianWeakpointRef.current = 'star';
    setGuardianHealth(3);
    setGuardianWeakpoint('star');
    setGuardianImpact(false);
    setMilestone('A new Sky Adventure begins! Your score and session continue.');
    window.setTimeout(() => setMilestone(''), 2400);
    starArmed.current = true;
    crystalArmed.current = true;
    starApproach.current = false;
    crystalApproach.current = false;
    const currentY = smoothY.current;
    const nextStar = targetPosition(GAME_MIN_Y + 0.02, 0.44, currentY);
    const nextCrystal = targetPosition(0.56, GAME_MAX_Y - 0.02, currentY);
    starYRef.current = nextStar;
    crystalYRef.current = nextCrystal;
    setStarY(nextStar);
    setCrystalY(nextCrystal);
    setStreak(0);
  }, []);

  useEffect(() => {
    if (phase !== 'playing' || journeyPart !== 2 || adventureStage !== 'ending') return;
    const nextAdventure = window.setTimeout(startAnotherAdventure, 6000);
    return () => window.clearTimeout(nextAdventure);
  }, [adventureStage, journeyPart, phase, startAnotherAdventure]);

  useEffect(() => {
    if (phase !== 'playing' || score < 300 || dragonUnlockedRef.current) return;
    dragonUnlockedRef.current = true;
    setMilestone('✨ Sky Dragon unlocked! Keep flying up and down.');
    const timeout = window.setTimeout(() => setMilestone(''), 2800);
    return () => window.clearTimeout(timeout);
  }, [phase, score]);

  const stopSession = () => {
    const reason = adventureStageRef.current === 'ending' ? 'Story completed' : 'Stopped by player';
    setSessionEndReason(reason);
    setMetrics((current) => ({ ...current, endReason: reason, elapsedSeconds: elapsedSecondsRef.current }));
    setPhase('summary');
    camera.stop();
  };

  const pauseSession = () => {
    setPauseReason('manual');
    setPhase('paused');
  };
  const resumeSession = () => setPhase('playing');
  const setUpperLimit = (value: number) => {
    setUpperLimitPercent(value);
    permittedMinY.current = calibratedY.current - (calibratedY.current - comfortableMinY.current) * value / 100;
  };
  const setLowerLimit = (value: number) => {
    setLowerLimitPercent(value);
    permittedMaxY.current = calibratedY.current + (comfortableMaxY.current - calibratedY.current) * value / 100;
  };
  const continueToSettings = () => {
    setComfortConfirmed(true);
    setPhase('setup');
  };
  const openSettingsFromPause = () => {
    setComfortConfirmed(true);
    setPhase('setup');
  };
  const prepareAnotherSession = () => {
    setPhase('prepare');
    setComfortConfirmed(false);
    setRangeCalibrated(false);
    setUpperLimitPercent(100);
    setLowerLimitPercent(100);
  };
  const chooseGameMode = (mode: GameMode) => {
    gameModeRef.current = mode;
    setGameMode(mode);
  };
  const switchActiveGameMode = () => {
    const nextMode: GameMode = gameModeRef.current === 'flappy' ? 'story' : 'flappy';
    const currentY = smoothY.current;
    chooseGameMode(nextMode);
    adventureStageRef.current = 'gates';
    setAdventureStage('gates');
    stageProgressRef.current = 0;
    setStageProgress(0);
    checkpointRef.current = 0;
    setCheckpoint(0);
    setExpeditionX(18);
    gateXRef.current = 34;
    setGateX(34);
    gateYRef.current = targetPosition(GAME_MIN_Y + 0.02, GAME_MAX_Y - 0.02, currentY);
    setGateY(gateYRef.current);
    gateArmedRef.current = true;
    surfArmedRef.current = false;
    surfHoldStartedAtRef.current = null;
    setSurfHoldProgress(0);
    setTreasureReveal(false);
    guardianHealthRef.current = 3;
    setGuardianHealth(3);
    guardianWeakpointRef.current = 'star';
    setGuardianWeakpoint('star');
    if (nextMode === 'flappy') {
      journeyPartRef.current = 2;
      setJourneyPart(2);
      setMilestone('Flappy Flight is ready. Follow the opening with your head movement.');
    } else {
      journeyPartRef.current = 1;
      setJourneyPart(1);
      firstPartCatchesRef.current = 0;
      starArmed.current = true;
      crystalArmed.current = true;
      starApproach.current = false;
      crystalApproach.current = false;
      const nextStar = targetPosition(GAME_MIN_Y + 0.02, 0.44, currentY);
      const nextCrystal = targetPosition(0.56, GAME_MAX_Y - 0.02, currentY);
      starYRef.current = nextStar;
      crystalYRef.current = nextCrystal;
      setStarY(nextStar);
      setCrystalY(nextCrystal);
      setMilestone('Star Catcher is ready. The current score and session time continue.');
    }
    window.setTimeout(() => setMilestone(''), 2200);
  };
  const accuracy = metrics.attempts ? Math.round(metrics.catches / metrics.attempts * 100) : 0;
  const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const sessionElapsed = metrics.elapsedSeconds;
  const activeStageIndex = journeyPart === 1 ? 0 : adventureStage === 'ending' ? GAMEPLAY_STAGE_NAMES.length : STAGE_NUMBER[adventureStage] - 1;

  return (
    <main className="neck-game">
      <header className="neck-game-header">
        <div><p className="neck-game-kicker">MOVEMENT GAME · TASK 06</p><h1>{gameMode === 'flappy' ? 'Flappy Flight' : 'Sky Adventure: Five Ways to Play'}</h1><p className="neck-game-intro">{gameMode === 'flappy' ? 'Guide your bird up and down through bright sky gates for the full session.' : 'Catch stars, pass magical gates, surf calm clouds, rescue friends, and face the Sky Guardian.'}</p></div>
        <div className="neck-game-score-card" aria-live="polite"><span>SESSION SCORE</span><strong>{score}</strong><small>points</small>{streak > 1 && <b className="neck-game-streak">🔥 {streak} streak</b>}</div>
      </header>

      {phase !== 'prepare' && <section className="neck-game-mode-picker" aria-label="Game choices">
        <div><strong>{phase === 'setup' ? 'Choose your game' : `Current game · ${gameMode === 'flappy' ? 'Flappy Flight' : 'Sky Adventure'}`}</strong><span>{phase === 'setup' ? 'Both use the same calibrated, comfortable up/down movement.' : 'To switch games, finish this session and choose again in settings.'}</span></div>
        <button type="button" className={gameMode === 'story' ? 'is-selected' : ''} aria-pressed={gameMode === 'story'} disabled={phase !== 'setup'} onClick={() => chooseGameMode('story')}><b>🌈 Sky Adventure</b><small>Star Catcher plus four story chapters</small></button>
        <button type="button" className={gameMode === 'flappy' ? 'is-selected' : ''} aria-pressed={gameMode === 'flappy'} disabled={phase !== 'setup'} onClick={() => chooseGameMode('flappy')}><b>🐦 Flappy Flight</b><small>Use head movement to fly through endless gate gaps until session time ends</small></button>
      </section>}

      <div className="neck-game-layout">
        <section className="neck-game-play" aria-label={gameMode === 'flappy' ? 'Flappy Flight game' : 'Sky Adventure game'}>
          <div className="neck-game-topbar">
            <span className={`neck-game-status ${hasTracking && tracker.status === 'running' ? 'is-live' : ''}`}><i />{camera.status === 'active' ? tracker.status === 'running' ? hasTracking ? 'Tracking ready' : 'Find your face' : tracker.status === 'error' ? 'Tracker error' : 'Loading tracker' : camera.status === 'error' ? 'Camera unavailable' : 'Camera off'}</span>
            {phase === 'playing' && <button className="neck-game-mode-switch" type="button" onClick={switchActiveGameMode}>{gameMode === 'flappy' ? '🌈 Switch to Star Catcher' : '🐦 Play Flappy Flight'}</button>}
            <button className="neck-game-icon-button" type="button" onClick={() => setMuted((value) => !value)} aria-pressed={muted} aria-label={muted ? 'Turn sound on' : 'Mute sound'}>{muted ? '🔇 Sound off' : '🔔 Sound on'}</button>
          </div>
          <div ref={sceneRef} className={`neck-game-scene sky-chapter-${realmIndex} ${journeyPart === 1 ? 'stage-starcaster' : adventureStage === 'ending' ? 'stage-ending' : `stage-${adventureStage}`}`}>
            <div className="neck-game-cloud cloud-one" /><div className="neck-game-cloud cloud-two" />
            <div className="neck-game-island island-one" /><div className="neck-game-island island-two" />
            <svg className={`neck-game-road${journeyPart === 2 ? ' road-awake' : ''}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path className="road-shadow" d="M 10 82 C 22 82, 23 30, 35 30 S 47 78, 52 72 S 62 22, 69 28 S 80 80, 87 68 S 93 35, 98 38" /><path className="road-built" d="M 10 82 C 22 82, 23 30, 35 30 S 47 78, 52 72 S 62 22, 69 28 S 80 80, 87 68 S 93 35, 98 38" pathLength="100" style={{ strokeDashoffset: Math.max(0, 100 - checkpoint * 20) }} /></svg>
            <div className="neck-game-journey"><span>{gameMode === 'flappy' ? 'ENDLESS UP & DOWN FLIGHT' : `STAGE ${journeyPart === 1 ? 1 : STAGE_NUMBER[adventureStage]} OF 5 · ${journeyPart === 1 ? GAMEPLAY_STAGE_NAMES[0].toUpperCase() : STAGE_NAME[adventureStage].toUpperCase()}`}</span><strong>{gameMode === 'flappy' ? 'Flappy Flight' : journeyPart === 1 ? 'Star Catcher' : SKY_REALMS[realmIndex]}</strong><div className="journey-progress"><i style={{ width: `${journeyPart === 1 ? Math.min(100, firstPartCatchesRef.current / 3 * 100) : adventureStage === 'ending' ? 100 : adventureStage === 'guardian' ? (3 - guardianHealth) / 3 * 100 : stageProgress / 3 * 100}%` }} /></div><small>{gameMode === 'flappy' ? `${stageProgress} of 3 gates · path repeats` : journeyPart === 1 ? `${Math.min(3, firstPartCatchesRef.current)} of 3 treasures` : adventureStage === 'ending' ? 'Story complete · all 5 playstyles' : `${stageProgress} of 3 · ${checkpoint} road sections`}</small></div>
            <div className="neck-game-motion-readout" aria-live="polite"><span>HEAD MOVEMENT</span><strong>{movementReadout.direction}</strong><div className="neck-game-motion-track"><i style={{ top: `${movementReadout.y * 100}%` }} /></div><small>UP ↑ · ↓ DOWN</small></div>
            <div className="neck-game-mission-card"><span>{gameMode === 'flappy' ? 'FLAPPY FLIGHT · ENDLESS RUN' : journeyPart === 1 ? 'STAGE 1 OF 5 · STAR CATCHER' : `STAGE ${STAGE_NUMBER[adventureStage]} OF 5 · ${STAGE_NAME[adventureStage].toUpperCase()}`}</span><strong>{gameMode === 'flappy' ? 'Fly through each gate gap' : journeyPart === 1 ? 'Catch three sky treasures' : ({ gates: 'Pass through the magical gates', surf: 'Surf through the storm', creatures: 'Rescue the wandering friends', guardian: 'Break the Guardian’s shields', ending: 'The valley is home again' } as const)[adventureStage]}</strong><p>{gameMode === 'flappy' ? 'Look up to rise and down to dip through the opening.' : journeyPart === 1 ? 'Look up for stars and down for crystals.' : STORY_BEATS[adventureStage]}</p><small>{gameMode === 'flappy' ? `${stageProgress} of 3 gates in this flight · then a new path` : journeyPart === 1 ? 'Each treasure is worth 50 points.' : adventureStage === 'ending' ? 'You completed every chapter.' : adventureStage === 'guardian' ? `${3 - guardianHealth} of 3 shields broken · catch the glowing ${guardianWeakpoint}` : `${stageProgress} of 3 ${adventureStage === 'gates' ? 'gate passes' : adventureStage === 'surf' ? 'calm clouds' : 'friends guided'} · within your selected range`}</small></div>
            {milestone && <div className="neck-game-milestone" role="status">✨ {milestone}</div>}
            {journeyPart === 2 && adventureStage === 'gates' && <>
              <div className="neck-game-gate-wall gate-wall-top" style={{ left: `${gateX}%`, height: `${Math.max(4, gateY * 100 - 9)}%` }} aria-hidden="true"><i /><b>☁️</b></div>
              <div className="neck-game-gate-wall gate-wall-bottom" style={{ left: `${gateX}%`, top: `${gateY * 100 + 9}%` }} aria-hidden="true"><i /><b>☁️</b></div>
              <div className={`neck-game-gate${gatePulse ? ' gate-passed' : ''}`} style={{ top: `${gateY * 100}%`, left: `${gateX}%` }} aria-label="Fly through the opening in the magical gate"><span /><b>FLY THROUGH</b></div>
            </>}
            {journeyPart === 2 && adventureStage === 'surf' && <><div className="neck-game-storm" style={{ top: `${stormCloudY * 100}%` }} aria-label="Avoid the storm gust">🌪️<small>GUST · AVOID</small></div><div className={`neck-game-safe-cloud${gatePulse ? ' cloud-reached' : ''}`} style={{ top: `${safeCloudY * 100}%`, left: `${gateX}%` }} aria-label="Guide the explorer to the safe cloud">☁️<small>HOLD IN CALM CLOUD</small><i className="neck-game-hold-bar"><b style={{ width: `${surfHoldProgress}%` }} /></i></div></>}
            {journeyPart === 2 && adventureStage === 'creatures' && <div className={`neck-game-wandering-friend${gatePulse ? ' friend-rescued' : ''}`} style={{ top: `${gateY * 100}%`, left: `${gateX}%` }} aria-label="Cloud friend showing the next up or down route">{checkpoint % 2 === 0 ? '🦊' : '🧚'}<small>{gatePulse ? 'RESCUED!' : gateY < 0.5 ? 'FOLLOW UP ↑' : 'FOLLOW DOWN ↓'}</small></div>}
            {journeyPart === 2 && adventureStage === 'guardian' && <><div className={`neck-game-target neck-game-star${burst === 'star' ? ' is-burst' : ''}${guardianWeakpoint === 'star' ? ' is-next' : ''}`} style={{ top: `${starY * 100}%` }} aria-label="Star weakpoint">✦</div><div className={`neck-game-target neck-game-crystal${burst === 'crystal' ? ' is-burst' : ''}${guardianWeakpoint === 'crystal' ? ' is-next' : ''}`} style={{ top: `${crystalY * 100}%` }} aria-label="Crystal weakpoint">◆</div></>}
            {journeyPart === 2 && adventureStage === 'guardian' && <div className={`neck-game-boss${guardianImpact ? ' boss-impact' : ''}`} role="status"><span className="boss-aura" /><span className="boss-character">🐉</span><strong>Sky Guardian</strong><div className="boss-shields">{[0, 1, 2].map((index) => <i key={index} className={index < guardianHealth ? 'shield-on' : ''} />)}</div><small>Only the glowing {guardianWeakpoint} breaks a shield. The other treasure is blocked.</small></div>}
            {treasureReveal && <div className="neck-game-treasure" style={{ left: `${expeditionX}%` }} aria-label="Hidden treasure revealed">💎</div>}
            <div className="neck-game-lane-label lane-high">LOOK UP</div><div className="neck-game-lane-label lane-low">LOOK DOWN</div>
            {journeyPart === 1 && <><div className={`neck-game-target neck-game-star${burst === 'star' ? ' is-burst' : ''}`} style={{ top: `${starY * 100}%` }} aria-label="Star target">✦</div><div className={`neck-game-target neck-game-crystal${burst === 'crystal' ? ' is-burst' : ''}`} style={{ top: `${crystalY * 100}%` }} aria-label="Crystal target">◆</div></>}
            <div ref={characterRef} className={`neck-game-character${journeyPart === 2 ? ' is-explorer' : ''}${score >= 300 ? ' is-dragon' : ''}`} style={{ top: '50%', left: journeyPart === 1 ? '50%' : `${expeditionX}%` }} aria-label={score >= 300 ? 'Evolved dragon flying in the endless sky' : journeyPart === 2 ? 'Explorer following the winding path' : 'Flying bird'}>{score >= 300 ? '🐉' : journeyPart === 1 ? score >= 150 ? '🦅' : '🐦' : explorerCharacter}</div>
            <div className="neck-game-ground" />
            <video ref={videoRef} autoPlay playsInline muted aria-label="Camera preview" />
            <canvas ref={canvasRef} />
            {phase === 'playing' && journeyPart === 2 && adventureStage === 'ending' && <div className="neck-game-story-ending" role="status"><span>🌈 ✨ 🌈</span><h2>The Cloud Valley Shines Again</h2><p>{STORY_BEATS.ending}</p><p>Your explorer and the cloud friends watch the sunrise together. Every small step helped rebuild their home.</p><button className="neck-game-primary" onClick={startAnotherAdventure}>Start the next adventure now</button><small>Your score, calibration, and timer continue. A new adventure starts automatically in a few seconds.</small></div>}
            {(!hasTracking || camera.status !== 'active') && phase === 'playing' && <div className="neck-game-tracking-warning" role="status">{camera.status !== 'active' ? 'Camera paused. Restart it to continue.' : 'We can’t see your face clearly. Sit comfortably and center your face in view.'}</div>}
            {phase !== 'playing' && <div className="neck-game-overlay">
              {phase === 'prepare' ? <>
                <span className="neck-game-overlay-icon">🪑</span>
                <h2>Get comfortable first</h2>
                <ul className="neck-game-prep-list"><li>Sit with your body supported.</li><li>Position the camera so your nose and both ears are visible.</li><li>Look gently up for stars and down for crystals.</li><li>Stop your movement before pain or dizziness.</li></ul>
                <p className="neck-game-visibility">{camera.status !== 'active' ? 'Start the camera for a visibility check.' : tracker.status !== 'running' ? 'Preparing the face visibility check…' : hasTracking ? '✓ Nose and both ears are visible.' : 'Center your face until the nose and both ears are visible.'}</p>
                <label className="neck-game-confirm"><input type="checkbox" checked={comfortConfirmed} onChange={(event) => setComfortConfirmed(event.target.checked)} /> I feel comfortable and am ready to continue.</label>
                {camera.status !== 'active' ? <button className="neck-game-primary" disabled={camera.status === 'starting'} onClick={() => void camera.start()}>{camera.status === 'starting' ? 'Starting camera…' : 'Start camera'}</button> : <button className="neck-game-primary" disabled={!hasTracking || tracker.status !== 'running' || !comfortConfirmed} onClick={continueToSettings}>{!hasTracking ? 'Waiting for face visibility' : comfortConfirmed ? 'Continue to your settings' : 'Confirm you feel comfortable'}</button>}
              </> : phase === 'calibrating' ? <>
                <div className="neck-game-spinner" />
                <h2>{calibrationStage === 'neutral' ? 'Find your neutral position' : 'Set your comfortable range'}</h2>
                <p>{calibrationStage === 'neutral' ? 'Sit supported and face forward in a comfortable neutral position while we record your starting point.' : 'Gently look up, return to center, then look down within your comfortable range. Do not push into pain; the camera cannot detect pain.'}</p>
                <div className="neck-game-progress"><span style={{ width: `${calibrationProgress}%` }} /></div>
                <p className="neck-game-calibration-feedback">Movement detected: <strong>{movementReadout.direction}</strong> · tilt up and down gently to check the response.</p>
                <small>Move gently · {calibrationProgress}% · keep your body supported</small>
              </> : phase === 'paused' ? <>
                <span className="neck-game-overlay-icon">⏸</span>
                <h2>{pauseReason === 'tracking' ? 'Tracking paused' : 'Session paused'}</h2>
                <p>{pauseReason === 'tracking' ? 'We lost the pose. Recenter in the camera view before continuing.' : 'Take a break whenever you need one. Stop before movement causes pain.'}</p>
                {camera.status !== 'active' && <button className="neck-game-primary" disabled={camera.status === 'starting'} onClick={() => void camera.start()}>{camera.status === 'starting' ? 'Starting camera…' : 'Restart camera'}</button>}
                {tracker.status === 'error' && <button className="neck-game-primary" onClick={tracker.retry}>Retry pose tracking</button>}
                <button className="neck-game-secondary" disabled={tracker.status !== 'running' || !hasTracking} onClick={resumeSession}>Continue session</button>
                <button className="neck-game-secondary" onClick={stopSession}>Finish and view summary</button>
                <button className="neck-game-secondary" onClick={openSettingsFromPause}>Adjust limits or recalibrate</button>
              </> : phase === 'summary' ? <>
                <span className="neck-game-overlay-icon">🏆</span>
                <h2>Session summary</h2>
                <p>{sessionEndReason || metrics.endReason || 'Session finished'}. Your saved results stay on this device.</p>
                <div className="neck-game-summary-grid"><div><strong>{score}</strong><span>points</span></div><div><strong>{metrics.stars}</strong><span>stars</span></div><div><strong>{metrics.crystals}</strong><span>crystals</span></div><div><strong>{accuracy}%</strong><span>catch accuracy</span></div><div><strong>{formatTime(metrics.elapsedSeconds)}</strong><span>elapsed · target {metrics.plannedDurationMinutes} min</span></div><div><strong>{Math.round(metrics.upwardExcursion)}% / {Math.round(metrics.downwardExcursion)}%</strong><span>up / down range estimate</span></div><div><strong>{Math.round(metrics.smoothness)}%</strong><span>tracking smoothness estimate</span></div></div>
                <button className="neck-game-primary" onClick={prepareAnotherSession}>Back to preparation</button>
              </> : <>
                <span className="neck-game-overlay-icon">⚙️</span>
                <h2>Your session settings</h2>
                <p>{calibrationError || (rangeCalibrated ? 'The limits use only the range you explored. The bird still flies through the full screen lane; reduce either input limit if you want smaller head movements to control it.' : 'First, calibrate your own comfortable range. Move only as far as feels okay; do not test or push into pain.')}</p>
                {camera.status !== 'active' && <button className="neck-game-secondary" disabled={camera.status === 'starting'} onClick={() => void camera.start()}>{camera.status === 'starting' ? 'Starting camera…' : 'Restart camera'}</button>}
                {!rangeCalibrated ? <button className="neck-game-primary" disabled={!hasTracking || tracker.status !== 'running'} onClick={startCalibration}>{hasTracking ? 'Calibrate my comfortable range' : 'Recenter your face to calibrate'}</button> : <>
                  <label className="neck-game-limit">Upward input range <strong>{upperLimitPercent}%</strong><input type="range" min="10" max="100" step="5" value={upperLimitPercent} onChange={(event) => setUpperLimit(Number(event.target.value))} /><small>Starts at your full calibrated comfortable range. Lower this percentage if you want a smaller neck movement to reach the top of the flight lane.</small></label>
                  <label className="neck-game-limit">Downward input range <strong>{lowerLimitPercent}%</strong><input type="range" min="10" max="100" step="5" value={lowerLimitPercent} onChange={(event) => setLowerLimit(Number(event.target.value))} /><small>Starts at your full calibrated comfortable range. Lower this percentage if you want a smaller neck movement to reach the bottom of the flight lane.</small></label>
                  <label className="neck-game-difficulty">Choose your explorer
                    <select value={explorerCharacter} onChange={(event) => setExplorerCharacter(event.target.value as typeof explorerCharacter)}>{EXPLORER_CHARACTERS.map((character, index) => <option key={character} value={character}>{character} {['Wizard', 'Elf', 'Fox', 'Bear'][index]}</option>)}</select>
                    <small>Your explorer follows the winding sky path with your gentle head movement.</small>
                  </label>
                  <label className="neck-game-difficulty">Target challenge
                    <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as 'gentle' | 'steady' | 'focus')}><option value="gentle">Gentle</option><option value="steady">Steady</option><option value="focus">Focus</option></select>
                    <small>Changes target forgiveness and hold time. It never expands your selected movement range.</small>
                  </label>
                  <button className="neck-game-secondary" disabled={!hasTracking || tracker.status !== 'running'} onClick={startCalibration}>Recalibrate range</button>
                  <button className="neck-game-primary" disabled={!hasTracking || tracker.status !== 'running'} onClick={startNewSession}>{gameMode === 'flappy' ? 'Start Flappy Flight' : 'Start Sky Adventure'}</button>
                </>}
              </>}
            </div>}
          </div>
          {gameMode === 'story' ? <nav className="neck-game-stage-list" aria-label="Five game stages">
            {GAMEPLAY_STAGE_NAMES.map((name, index) => <div key={name} className={`neck-game-stage-chip${index === activeStageIndex ? ' is-current' : ''}${index < activeStageIndex ? ' is-complete' : ''}`}><small>STAGE {index + 1}</small><strong>{name}</strong><span>{index < activeStageIndex ? '✓ Complete' : index === activeStageIndex ? 'Playing now' : 'Coming next'}</span></div>)}
          </nav> : <p className="neck-game-flappy-note">Flappy Flight · fly up or down through each gate gap · repeats until your chosen session time.</p>}
          <div className="neck-game-controls">
            <div><strong>How to play</strong><span>{gameMode === 'flappy' ? 'Look up to rise and down to dip through each opening. Keep following the bird through the next gate.' : journeyPart === 1 ? 'Tilt up to fly toward stars · tilt down to dive to crystals · 50 points each' : adventureStage === 'gates' ? 'Fly up and down through the bright opening in each sky gate.' : adventureStage === 'surf' ? 'Avoid the gust, then hold steady in the calm cloud until its bar fills.' : adventureStage === 'creatures' ? 'Escort the friend along its glowing route: up, down, then up.' : adventureStage === 'guardian' ? `Follow and catch only the glowing ${guardianWeakpoint} to break a shield.` : 'The adventure continues in a new sky.'}</span><span>{journeyPart === 1 ? `${metrics.stars} stars · ${metrics.crystals} crystals` : gameMode === 'flappy' ? `${stageProgress} of 3 gates cleared` : `${stageProgress} of 3 · ${SKY_REALMS[realmIndex]}`}</span></div>
            {phase === 'playing' ? <><button className="neck-game-secondary" onClick={pauseSession}>Pause</button><button className="neck-game-stop" onClick={stopSession}>Stop session</button></> : camera.status === 'active' ? <button className="neck-game-secondary" onClick={camera.stop}>Stop camera</button> : null}
          </div>
          {(camera.error || tracker.error) && <p className="neck-game-error" role="alert">{camera.error?.message ?? tracker.error?.message} Check camera access and try again.</p>}
          {tracker.status === 'error' && <button className="neck-game-secondary" onClick={tracker.retry}>Retry pose tracking</button>}
        </section>

        <aside className="neck-game-dashboard" aria-label="Session dashboard">
          <div className="neck-game-panel-heading"><div><p className="neck-game-kicker">LIVE SESSION</p><h2>Your movement</h2></div><div className="neck-game-session-clocks"><span className="neck-game-timer">⏱ {formatTime(sessionElapsed)}</span><small>Elapsed · adventure loops to time target</small></div></div>
          <label className="neck-game-reminder">Session duration
            <select value={sessionDurationMinutes} disabled={phase === 'playing' || phase === 'calibrating'} onChange={(event) => setSessionDurationMinutes(Number(event.target.value))}>
              <option value={5}>5 minutes</option><option value={10}>10 minutes</option><option value={15}>15 minutes</option><option value={20}>20 minutes</option>
            </select>
            <small>The session ends at this time target. There are no timed break pop-ups.</small>
          </label>
          <div className="neck-game-metrics">
            <article className="neck-game-metric metric-up"><span className="metric-icon">↑</span><div><small>Upward excursion</small><strong>{Math.round(metrics.upwardExcursion)}<em>%</em></strong><p>of your calibrated range</p></div></article>
            <article className="neck-game-metric metric-down"><span className="metric-icon">↓</span><div><small>Downward excursion</small><strong>{Math.round(metrics.downwardExcursion)}<em>%</em></strong><p>of your calibrated range</p></div></article>
            <article className="neck-game-metric metric-star"><span className="metric-icon">✦</span><div><small>Catch accuracy</small><strong>{accuracy}<em>%</em></strong><p>{metrics.catches} of {metrics.attempts} catches</p></div></article>
            <article className="neck-game-metric metric-smooth"><span className="metric-icon">〰</span><div><small>Smooth tracking index</small><strong>{Math.round(metrics.smoothness)}<em>%</em></strong><p>frame-to-frame movement estimate</p></div></article>
          </div>
          <div className="neck-game-safety"><span>☼</span><p><strong>Your range, your pace</strong>The game maps your selected comfortable head range across the full bird lane. Stop your movement before pain or dizziness.</p></div>
          {savedSession && <details className="neck-game-saved"><summary>View last saved session · {new Date(savedSession.savedAt).toLocaleDateString()}</summary><p>{savedSession.endReason && `${savedSession.endReason} · `}{savedSession.score} points · {savedSession.stars} stars · {savedSession.crystals} crystals · {savedSession.elapsedSeconds}s · up {Math.round(savedSession.upwardExcursion)}% · down {Math.round(savedSession.downwardExcursion)}% · {Math.round(savedSession.smoothness)}% smooth</p></details>}
          <p className="neck-game-note">Movement values are game estimates, not clinical measurements.</p>
        </aside>
      </div>
    </main>
  );
}

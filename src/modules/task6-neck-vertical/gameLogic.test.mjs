import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampMovementToRange,
  GAMEPLAY_STAGE_NAMES,
  getCollectionHitRadius,
  getGateHitRadius,
  getMovementDirection,
  hasBidirectionalRange,
  hasSessionDurationElapsed,
  mapMovementToGameY,
  nextAdventureStage,
} from './gameLogic.ts';

test('story advances through every activity to one stable ending', () => {
  assert.equal(GAMEPLAY_STAGE_NAMES.length, 5);
  assert.equal(new Set(GAMEPLAY_STAGE_NAMES).size, 5);
  assert.equal(nextAdventureStage('gates'), 'surf');
  assert.equal(nextAdventureStage('surf'), 'creatures');
  assert.equal(nextAdventureStage('creatures'), 'guardian');
  assert.equal(nextAdventureStage('guardian'), 'ending');
  assert.equal(nextAdventureStage('ending'), 'ending');
});

test('movement is clamped at both patient-selected limits', () => {
  assert.equal(clampMovementToRange(0.2, 0.35, 0.65), 0.35);
  assert.equal(clampMovementToRange(0.8, 0.35, 0.65), 0.65);
  assert.equal(clampMovementToRange(0.5, 0.35, 0.65), 0.5);
});

test('the full bird lane follows a smaller patient-selected input range', () => {
  assert.equal(mapMovementToGameY(0.4, 0.5, 0.4, 0.6), 0.1);
  assert.equal(mapMovementToGameY(0.5, 0.5, 0.4, 0.6), 0.5);
  assert.equal(mapMovementToGameY(0.6, 0.5, 0.4, 0.6), 0.9);
  assert.equal(mapMovementToGameY(0.35, 0.5, 0.4, 0.6), 0.1);
  assert.ok(mapMovementToGameY(0.44, 0.46, 0.40, 0.60) < 0.5, 'nose up must move the bird up with an off-center neutral');
  assert.ok(mapMovementToGameY(0.48, 0.46, 0.40, 0.60) > 0.5, 'nose down must move the bird down with an off-center neutral');
});

test('calibration requires measurable input in both directions', () => {
  assert.equal(hasBidirectionalRange(0.5, 0.42, 0.58), true);
  assert.equal(hasBidirectionalRange(0.5, 0.495, 0.58), false);
  assert.equal(hasBidirectionalRange(0.5, 0.42, 0.505), false);
});

test('up/down readout follows the patient neutral and scaled range', () => {
  assert.equal(getMovementDirection(0.44, 0.46, 0.40, 0.60), 'UP');
  assert.equal(getMovementDirection(0.48, 0.46, 0.40, 0.60), 'DOWN');
  assert.equal(getMovementDirection(0.5, 0.5, 0.499, 0.501), 'CENTER');
  assert.equal(getMovementDirection(0.4998, 0.5, 0.499, 0.501), 'UP', 'small selected range still reports its movement direction');
});

test('focus changes game precision without widening the movement range', () => {
  const narrowRange = 0.04;
  const gentle = getCollectionHitRadius(narrowRange, 'gentle');
  const focus = getCollectionHitRadius(narrowRange, 'focus');
  assert.ok(focus <= gentle);
  assert.ok(getCollectionHitRadius(0.5, 'focus') < getCollectionHitRadius(0.5, 'gentle'));
  assert.ok(getGateHitRadius(narrowRange, 'focus') <= getGateHitRadius(narrowRange, 'gentle'));
  assert.ok(getGateHitRadius(narrowRange, 'gentle') < narrowRange);
  assert.ok(getGateHitRadius(narrowRange, 'gentle') >= 0.015, 'narrow calibration still needs a reachable checkpoint tolerance');
});

test('session continues before the configured duration and ends at its target', () => {
  assert.equal(hasSessionDurationElapsed(599, 10), false);
  assert.equal(hasSessionDurationElapsed(600, 10), true);
});


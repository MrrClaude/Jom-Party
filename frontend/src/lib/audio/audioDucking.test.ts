import { describe, expect, it } from 'vitest'
import {
  computeRmsFromTimeDomain,
  createDuckingMachineState,
  createVadChannelState,
  DEFAULT_AUDIO_DUCKING_CONFIG,
  evaluateDuckingState,
  stepDuckingMultiplier,
  updateVadChannel,
} from './audioDucking'

describe('VAD & multi-speaker Automatic Audio Ducking', () => {
  it('detects speech with hysteresis and ignores quiet background noise or muted microphones', () => {
    let vad = createVadChannelState()

    // Quiet background noise does not trigger speaking
    vad = updateVadChannel(vad, 0.01, 1000, true)
    expect(vad.speaking).toBe(false)

    // Muted microphone NEVER triggers speaking even with high RMS
    vad = updateVadChannel(vad, 0.2, 1100, false)
    expect(vad.speaking).toBe(false)

    // Speech above onset threshold enters speaking state
    vad = updateVadChannel(vad, 0.05, 1200, true)
    expect(vad.speaking).toBe(true)

    // Brief pause between syllables holds speaking state
    vad = updateVadChannel(vad, 0.005, 1350, true)
    expect(vad.speaking).toBe(true)

    // Sustained silence exits speaking state cleanly
    vad = updateVadChannel(vad, 0.005, 1600, true)
    expect(vad.speaking).toBe(false)

    // Muting mid-speech immediately stops speaking
    vad = updateVadChannel(vad, 0.08, 1700, true)
    expect(vad.speaking).toBe(true)
    vad = updateVadChannel(vad, 0.08, 1750, false)
    expect(vad.speaking).toBe(false)
  })

  it('computes normalized RMS from time-domain audio buffers', () => {
    const silence = new Uint8Array(64).fill(128)
    expect(computeRmsFromTimeDomain(silence)).toBe(0)

    const loud = new Uint8Array(64).fill(200)
    expect(computeRmsFromTimeDomain(loud)).toBeGreaterThan(0.5)
  })

  it('keeps movie ducked while multiple people speak and waits release hold before restoring', () => {
    let state = createDuckingMachineState()
    const cfg = { ...DEFAULT_AUDIO_DUCKING_CONFIG, duckLevel: 0.3, holdMs: 650 }

    // Nobody speaking -> normal volume (1.0)
    state = evaluateDuckingState(state, [], cfg, 1000)
    expect(state.isDucked).toBe(false)
    expect(state.targetMultiplier).toBe(1)

    // Person 1 speaks -> duck to 30%
    state = evaluateDuckingState(state, ['1'], cfg, 1200)
    expect(state.isDucked).toBe(true)
    expect(state.targetMultiplier).toBe(0.3)

    // Person 2 joins speaking simultaneously -> still ducked
    state = evaluateDuckingState(state, ['1', '2'], cfg, 1500)
    expect(state.isDucked).toBe(true)
    expect(state.activeSpeakers).toEqual(['1', '2'])
    expect(state.targetMultiplier).toBe(0.3)

    // Person 1 stops while Person 2 continues -> MUST remain ducked!
    state = evaluateDuckingState(state, ['2'], cfg, 2000)
    expect(state.isDucked).toBe(true)
    expect(state.activeSpeakers).toEqual(['2'])
    expect(state.targetMultiplier).toBe(0.3)
    expect(state.lastSpeechEndedAt).toBeNull()

    // Person 2 also stops -> holds lowered during 650ms hold window
    state = evaluateDuckingState(state, [], cfg, 2500)
    expect(state.isDucked).toBe(true)
    expect(state.targetMultiplier).toBe(0.3)
    expect(state.lastSpeechEndedAt).toBe(2500)

    state = evaluateDuckingState(state, [], cfg, 2900)
    expect(state.isDucked).toBe(true)
    expect(state.targetMultiplier).toBe(0.3)

    // After hold delay expires -> restores target to 1.0
    state = evaluateDuckingState(state, [], cfg, 3200)
    expect(state.isDucked).toBe(false)
    expect(state.targetMultiplier).toBe(1)
  })

  it('never ducks when Audio Ducking is disabled', () => {
    const cfg = { ...DEFAULT_AUDIO_DUCKING_CONFIG, enabled: false }
    const state = evaluateDuckingState(
      createDuckingMachineState(),
      ['1', '2'],
      cfg,
      1000,
    )
    expect(state.isDucked).toBe(false)
    expect(state.targetMultiplier).toBe(1)
  })

  it('smoothly fades volume down quickly and restores gradually without abrupt jumps', () => {
    const cfg = { attackMs: 150, releaseMs: 500 }

    // Attack fade-down (50ms step drops smoothly partway from 1.0 toward 0.3)
    const midDown = stepDuckingMultiplier(1, 0.3, 50, cfg)
    expect(midDown).toBeLessThan(1)
    expect(midDown).toBeGreaterThan(0.3)

    // Release fade-up (50ms step rises smoothly partway from 0.3 toward 1.0, slower than attack)
    const midUp = stepDuckingMultiplier(0.3, 1, 50, cfg)
    expect(midUp).toBeGreaterThan(0.3)
    expect(midUp).toBeLessThan(1)
    expect(1 - midDown).toBeGreaterThan(midUp - 0.3)
  })
})

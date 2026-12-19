'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const R = require('../js/rhythm.js');

test('a roll just before the next bar cancels scheduled notes and starts both parts and cursors together', () => {
  const keys = [], hits = [], bars = [], steps = [];
  const node = () => ({
    gain: { cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} },
    connect(to) { return to; },
    disconnect() { this.disconnected = true; },
  });
  const ctx = {
    currentTime: 0, sampleRate: 44100,
    createGain: node, createWaveShaper: node, createConvolver: node,
    createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => ({
      connect(gate) { this.gate = gate; },
      start(at) { hits.push({ at, gate: this.gate }); },
    }),
  };
  const window = {
    AudioContext: function () { return ctx; },
    DrumSynth: require('../js/drumsynth.js'),
    ChordKeys: { create: () => (_, event, at) => {
      const gate = node();
      keys.push({ note: event.note, at, gate });
      return gate;
    } },
  };
  let tick, frame;
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/audio.js'), 'utf8'), {
    window, setTimeout() {},
    setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = null; },
    requestAnimationFrame(fn) { frame = fn; return 1; }, cancelAnimationFrame() { frame = null; },
  });
  const player = window.ChordAudio.Player;
  const beat = R.normalize({ bars: 2, tracks: { bd: 'x...............r' } });
  let root = 60, kit = 'synth';
  player.start(() => ({ bpm: 120, style: 'whole', voicings: [[root], [67]], bass: [null, null] }),
    (i) => bars.push(i), (i) => steps.push(i), () => ({ beat, kit }));

  ctx.currentTime = keys[0].at + 1.995;
  tick();
  frame();
  assert.equal(keys[1].note, 67);
  assert.equal(hits.length, 3, 'both strokes of the next roll were scheduled');
  steps.length = 0;
  player.restart(() => {
    assert.ok(keys[1].gate.disconnected && hits[1].gate.disconnected && hits[2].gate.disconnected);
    assert.ok(!keys[0].gate.disconnected, 'the sounding chord can fade');
    ctx.currentTime += 0.02; // Generating the new pattern crosses the old downbeat.
    root = 62;
    kit = 'tr808'; // The new kit is still loading.
  });
  assert.equal(keys[2].note, root);
  assert.ok(keys[2].at > ctx.currentTime && keys[2].at < ctx.currentTime + 0.05);
  assert.equal(hits[3].at, keys[2].at);
  ctx.currentTime = keys[2].at + 0.001;
  frame();
  assert.deepEqual(bars, [0, 0]);
  assert.deepEqual(steps, [0]);
  player.stop();
  assert.equal(tick, null);
  assert.equal(frame, null);
});

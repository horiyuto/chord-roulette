/* コードルーレット: 鍵盤（音量と打鍵の強さは別。和音の音数で音色が変わらないようにする） */
(function (global) {
  'use strict';

  const roots = [52, 56, 60, 64, 68, 72, 76];
  const samples = roots.flatMap((n) => [`p${n}`, `m${n}`, `f${n}`]);
  const levels = { piano: 5.1, rhodes: 1.34, fm: 0.98, organ: 1.04 };

  // 同じ時刻に鳴る音は、トレモロや回転スピーカーの位相も合わせる。
  function motion(param, t, seconds, hz, center, depth, phase = 0) {
    const n = Math.ceil(seconds * 100);
    const wave = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      wave[i] = center + depth * Math.sin(2 * Math.PI * hz * (t + seconds * i / n) + phase);
    }
    param.setValueCurveAtTime(wave, t, seconds);
  }

  // 残響は鍵盤全体で共有し、ミュート・停止時はドライ音と一緒に閉じる。
  function create(ctx, bus, impulse, mtof) {
    const room = ctx.createConvolver();
    room.buffer = impulse;
    room.connect(bus);
    const wheels = new Map();
    const modulators = new Map();

    return function play(id, event, t, dur, strike, piano) {
      const { note, vel } = event;
      const pad = event.inst === 'pad';
      const shortPiano = id === 'piano' && event.dur < 2;
      const f = mtof(note);
      const release = pad ? 0.22 : id === 'organ' ? 0.018 : Math.min(0.105, dur * 0.24);
      const seconds = dur + 7 * release;
      const gate = ctx.createGain();
      const level = levels[id] * vel;
      gate.gain.setValueAtTime(0, t);
      if (id === 'piano') {
        // Pad でもハンマーの打鍵を少し残す。弦の減衰を打ち消すほどは持ち上げない。
        gate.gain.linearRampToValueAtTime(level * (pad ? 0.46 : shortPiano ? 0.8 : 1), t + 0.002);
        if (pad) gate.gain.linearRampToValueAtTime(level * 1.7, t + 0.24);
        else gate.gain.setTargetAtTime(level * 1.45, t + 0.08, 0.55);
      } else if (pad) {
        if (id === 'fm') gate.gain.linearRampToValueAtTime(level * 0.32, t + 0.004);
        gate.gain.linearRampToValueAtTime(level * 1.17, t + Math.min(0.28, dur * 0.3));
      } else {
        gate.gain.linearRampToValueAtTime(level, t + 0.002);
      }
      gate.gain.setTargetAtTime(0, t + dur, release);
      gate.connect(bus);
      const wet = ctx.createGain();
      wet.gain.value = id === 'piano' ? (pad ? 0.32 : 0.16) : (pad ? 0.55 : 0.29);
      gate.connect(wet).connect(room);

      if (id === 'piano') {
        // ピアノの刻みはペダルなし、白玉・弱打はペダルあり。event.dur は秒でなく拍数。
        const layer = pad || strike < 0.65 ? 'p' : shortPiano ? 'f' : 'm';
        const root = roots.reduce((a, b) => Math.abs(note - a) <= Math.abs(note - b) ? a : b);
        const source = ctx.createBufferSource();
        source.buffer = piano[layer + root];
        source.playbackRate.value = 2 ** ((note - root) / 12);
        source.connect(gate);
        source.start(t);
        source.stop(t + seconds);
        return gate;
      }

      const position = (note - 64) * 0.014;
      function pan(offset, rate, width) {
        if (!ctx.createStereoPanner) return gate;
        const node = ctx.createStereoPanner();
        if (rate) motion(node.pan, t, seconds, rate, position, width);
        else node.pan.value = position + offset;
        node.connect(gate);
        return node;
      }

      // 倍音ごとに減衰を変える。鍵盤を離した後の余韻は共通の gate が受け持つ。
      function tone(target, ratio, gain, decay, attack = 0.004, wave) {
        const o = ctx.createOscillator();
        if (wave) o.setPeriodicWave(wave);
        const a = ctx.createGain();
        o.frequency.value = f * ratio;
        a.gain.setValueAtTime(0, t);
        a.gain.linearRampToValueAtTime(gain, t + attack);
        if (decay) a.gain.setTargetAtTime(0, t + attack, decay);
        o.connect(a).connect(target);
        o.start(t);
        o.stop(t + seconds);
        return o;
      }

      // 部屋用に作ったノイズを短く切り、打鍵や接点の微かな音にする。
      function click(target, hz, gain) {
        const source = ctx.createBufferSource();
        source.buffer = impulse;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = hz;
        const a = ctx.createGain();
        a.gain.setValueAtTime(gain * strike, t);
        a.gain.setTargetAtTime(0, t, 0.006);
        source.connect(filter).connect(a).connect(target);
        source.start(t, 0.012, 0.045);
      }

      const tail = (pad ? 1.6 : 1) * (320 / f) ** 0.32;
      if (id === 'rhodes') {
        // タインの丸い基音と、先に消える金属の響き。スーツケース型の左右に揺れるトレモロ。
        const out = pan(0, 3.65, 0.28);
        tone(out, 1, 0.92, 2.65 * tail, 0.007);
        tone(out, 2.001, 0.29 * strike, 1.15 * tail);
        tone(out, 3, 0.16 * strike ** 2, 0.27);
        tone(out, 6.27, 0.19 * strike ** 2, 0.085, 0.002);
        click(out, 1250, 0.42);
      } else if (id === 'fm') {
        // DX7 系の3組。余弦波で周波数を振り、位相を正弦状に動かす。帰還のある組は第2倍音で近似。
        const scale = Math.sqrt(320 / f);
        const drift = 2 ** (4.6 * scale / 1200);
        const touch = (strike / 0.8) ** 2;
        function modulate(carrier, ratio, index, bell, feedback = 0) {
          if (!modulators.has(feedback)) {
            modulators.set(feedback, ctx.createPeriodicWave(new Float32Array([0, 1, feedback]),
              new Float32Array(3), { disableNormalization: true }));
          }
          const mod = ctx.createOscillator();
          mod.setPeriodicWave(modulators.get(feedback));
          mod.frequency.value = f * ratio;
          const depth = ctx.createGain();
          depth.gain.setValueAtTime(f * ratio * index * touch, t);
          depth.gain.setTargetAtTime(0, t, (bell ? 0.072 : 0.59) * scale);
          depth.gain.setTargetAtTime(0, t + (bell ? 0.145 : 0.205) * scale, (bell ? 0.32 : 1.94) * scale);
          mod.connect(depth).connect(carrier.frequency);
          mod.start(t);
          mod.stop(t + seconds);
        }
        // ベルの変調だけがすぐ消え、3つの基音と、緩やかに変化する2組の倍音が残る。
        modulate(tone(pan(0), drift ** 0.42, 0.76, 1.02 * tail), 14, 0.43, true);
        modulate(tone(pan(-0.36), 1, 0.82, 2.08 * tail), 1, 1.85, false);
        modulate(tone(pan(0.36), 1 / drift, 0.55, 2.08 * tail), drift, 0.8, false, 0.23 * touch);
      } else if (id === 'organ') {
        // トーンホイールのドローバー。低域とホーンを別々に回し、音の位置とドップラーを連動。
        function rotor(ratio, rate, width, cents, stops) {
          if (!wheels.has(ratio)) {
            const wave = ctx.createPeriodicWave(new Float32Array(stops.length), new Float32Array(stops),
              { disableNormalization: true });
            wheels.set(ratio, wave);
          }
          const o = tone(pan(0, rate, width), ratio, 1, 0, 0.004, wheels.get(ratio));
          motion(o.detune, t, seconds, rate, 0, cents, Math.PI / 2);
        }
        rotor(0.5, 0.68, 0.17, 3, [0, 0.29, 0.86, 0.27]);
        rotor(1, 0.91, 0.51, 8, [0, 0, 0.4, 0.18, 0.09, 0, 0, 0, 0.045]);
        tone(gate, 3, 0.26, 0.095, 0.002);
        click(gate, 2700, 0.62);
      }
      return gate;
    };
  }

  global.ChordKeys = { create, samples };
})(window);

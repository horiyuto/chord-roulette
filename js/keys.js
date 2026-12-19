/* コードルーレット: 鍵盤（音量と打鍵の強さは別。和音の音数で音色が変わらないようにする） */
(function (global) {
  'use strict';

  const roots = [52, 56, 60, 64, 68, 72, 76];
  const samples = roots.flatMap((n) => [`p${n}`, `m${n}`]);
  const levels = { piano: 3.8, rhodes: 1.34, wurli: 1.22, fm: 1.15, organ: 1.04 };
  const reedAmp = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 1.8));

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

    return function play(id, event, t, dur, strike, piano) {
      const { note, vel } = event;
      const pad = event.inst === 'pad';
      const f = mtof(note);
      const release = pad ? 0.22 : id === 'organ' ? 0.018 : Math.min(0.105, dur * 0.24);
      const seconds = dur + 7 * release;
      const gate = ctx.createGain();
      const level = levels[id] * vel;
      gate.gain.setValueAtTime(0, t);
      if (pad) {
        const swell = id === 'piano' ? 2.65 : 1.17;
        gate.gain.linearRampToValueAtTime(level * swell, t + Math.min(0.28, dur * 0.3));
      } else {
        gate.gain.linearRampToValueAtTime(level, t + 0.002);
        // ピアノはハンマーのピークに余裕を残し、弦が響く部分を少しずつ前に出す。
        if (id === 'piano') gate.gain.setTargetAtTime(level * 2.35, t + 0.06, 0.6);
      }
      gate.gain.setTargetAtTime(0, t + dur, release);
      gate.connect(bus);
      const wet = ctx.createGain();
      wet.gain.value = pad ? 0.55 : id === 'piano' ? 0.13 : 0.29;
      gate.connect(wet).connect(room);

      if (id === 'piano') {
        const root = roots.reduce((a, b) => Math.abs(note - a) <= Math.abs(note - b) ? a : b);
        const source = ctx.createBufferSource();
        source.buffer = piano[`${pad || strike < 0.65 ? 'p' : 'm'}${root}`];
        source.playbackRate.value = 2 ** ((note - root) / 12);
        source.connect(gate);
        source.start(t);
        source.stop(t + seconds);
        return;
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
      } else if (id === 'wurli') {
        // リードは強く弾くと中域が吠え、アンプを通した音量が脈打つ。
        const drive = ctx.createWaveShaper();
        drive.curve = reedAmp;
        drive.oversample = '2x';
        const speaker = ctx.createBiquadFilter();
        speaker.frequency.value = 2950;
        const tremolo = ctx.createGain();
        motion(tremolo.gain, t, seconds, 5.25, 1, 0.13);
        drive.connect(speaker).connect(tremolo).connect(pan(0));
        tone(drive, 1, 0.75, 1.9 * tail);
        tone(drive, 2, 0.53 * strike, 0.73 * tail);
        tone(drive, 3.002, 0.38 * strike ** 2, 0.32);
        tone(drive, 5, 0.24 * strike ** 2, 0.095);
        click(drive, 810, 0.7);
      } else if (id === 'fm') {
        // 2オペレータを3組。左右の芯をわずかにずらし、14倍音の変調で打鍵時だけベルを重ねる。
        function pair(out, ratio, gain, decay, mod, index, fall) {
          const carrier = tone(out, ratio, gain, decay * tail);
          tone(carrier.frequency, mod, f * mod * index * strike, fall, 0.001);
        }
        pair(pan(-0.34), 1, 0.81, 2.65, 1, 1.55, 0.50);
        pair(pan(0.34), 1.003, 0.49, 2.05, 2.006, 0.77, 0.64);
        pair(gate, 1, 0.23, 0.21, 14, 1.18, 0.12);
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
    };
  }

  global.ChordKeys = { create, samples };
})(window);

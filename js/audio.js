/* コードルーレット: Web Audio による試聴 */
(function (global) {
  'use strict';

  let ctx = null;
  let master = null;
  let cleanOut = null;

  function ensureContext() {
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      master = ctx.createGain();
      master.gain.value = 0.6;
      // 出口のガード: |音量| 0.9 までは素通しで、超えそうなときだけなめらかに抑える（クリップしないように）
      const out = ctx.createGain();
      out.gain.value = 0.5;
      const guard = ctx.createWaveShaper();
      guard.curve = softClipCurve();
      out.connect(guard).connect(ctx.destination);
      master.connect(comp).connect(out);
      // 録音をそのまま鳴らすキット（808）の出口。全体のコンプは通さない（コンプは小さな音でも形を変える）
      cleanOut = ctx.createGain();
      cleanOut.gain.value = CLEAN_LEVEL;
      cleanOut.connect(out);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function newBus(to) {
    const g = ctx.createGain();
    g.gain.value = 1;
    g.connect(to || master);
    return g;
  }

  function closeBus(bus, fade = 0.08) {
    const t = ctx.currentTime;
    bus.gain.cancelScheduledValues(t);
    bus.gain.setValueAtTime(bus.gain.value, t);
    bus.gain.linearRampToValueAtTime(0, t + fade);
    setTimeout(() => bus.disconnect(), 200);
  }

  function bassNote(bus, midi, t, dur, vel) {
    const f = mtof(midi);
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const env = ctx.createGain();
    o1.type = 'sine';
    o1.frequency.value = f;
    o2.type = 'triangle';
    o2.frequency.value = f;
    filt.type = 'lowpass';
    filt.frequency.value = 700;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.01);
    env.gain.setTargetAtTime(vel * 0.6, t + 0.02, 0.6);
    env.gain.setTargetAtTime(0, t + dur, 0.06);
    o1.connect(filt);
    o2.connect(filt);
    filt.connect(env).connect(bus);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.5);
    o2.stop(t + dur + 0.5);
    return env;
  }

  function arpSequence(voicing, length) {
    const up = voicing.concat([voicing[0] + 12]);
    const seq = up.concat(up.slice(1, -1).reverse());
    return Array.from({ length }, (_, i) => seq[i % seq.length]);
  }

  const WHOLE_BEATS = 3.88;

  // 弾き方ごとに、1小節ぶんの音を {inst, note, beat, dur, vel} で返す（beat と dur は拍単位）
  function styleEvents(style, voicing, bass) {
    const events = [];
    const vel = 0.5 / Math.max(3, voicing.length);
    const key = (note, beat, dur, v) => events.push({ inst: 'key', note, beat, dur, vel: v });
    const chord = (beat, dur, scale) => voicing.forEach((n) => key(n, beat, dur, vel * (scale || 1)));
    const low = (beat, dur, v) => {
      if (bass != null) events.push({ inst: 'bass', note: bass, beat, dur, vel: v });
    };
    const arp = (count, dur, v) => {
      arpSequence(voicing, count).forEach((n, i) => key(n, (i * 4) / count, dur, v));
      low(0, WHOLE_BEATS, 0.32);
    };

    if (style === 'quarter') {
      [0, 1, 2, 3].forEach((b) => chord(b, 0.85));
      low(0, 1.9, 0.32);
      low(2, 1.9, 0.3);
    } else if (style === 'eighth') {
      for (let i = 0; i < 8; i++) chord(i / 2, 0.42, i % 2 ? 0.6 : 1);
      low(0, 1.9, 0.32);
      low(2, 1.9, 0.3);
    } else if (style === 'sync') {
      [[0, 1.4], [1.5, 1.4], [3, 0.9]].forEach(([b, d]) => {
        chord(b, d);
        low(b, d, 0.3);
      });
    } else if (style === 'offbeat') {
      [0, 1, 2, 3].forEach((b) => {
        low(b, 0.45, 0.34);
        chord(b + 0.5, 0.3, 1.3);
      });
    } else if (style === 'strum') {
      // ダウンは低い弦から、アップは高い弦から少しずつずらして鳴らす（D・DU・UDU）
      [[0, 0.95, 1], [1, 0.45, 1], [1.5, 0.9, 0.7], [2.5, 0.45, 0.7], [3, 0.45, 1], [3.5, 0.45, 0.7]]
        .forEach(([b, d, v], k) => {
          const notes = [0, 1, 4].includes(k) ? voicing : voicing.slice().reverse();
          notes.forEach((n, j) => key(n, b + j * 0.02, d, vel * v));
        });
      low(0, 1.9, 0.32);
      low(2, 1.9, 0.3);
    } else if (style === 'pad') {
      voicing.forEach((n) => events.push({ inst: 'pad', note: n, beat: 0, dur: 3.9, vel: vel * 0.9 }));
      low(0, WHOLE_BEATS, 0.26);
    } else if (style === 'arp') {
      arp(8, 0.9, 0.16);
    } else if (style === 'arp16') {
      arp(16, 0.45, 0.13);
    } else if (style === 'arp3') {
      arp(12, 0.6, 0.15);
    } else if (style === 'alberti') {
      const top = voicing[voicing.length - 1];
      const mid = voicing[Math.floor(voicing.length / 2)];
      [voicing[0], top, mid, top, voicing[0], top, mid, top].forEach((n, i) => key(n, i / 2, 0.9, 0.16));
      low(0, WHOLE_BEATS, 0.32);
    } else {
      chord(0, WHOLE_BEATS);
      low(0, WHOLE_BEATS, 0.32);
    }
    return events;
  }

  function scheduleBar(bus, keys, keyboard, style, voicing, bass, t, beat, pending) {
    const events = styleEvents(style, voicing, bass);
    const strongest = Math.max(...events.filter((e) => e.inst !== 'bass').map((e) => e.vel));
    events.forEach((e) => {
      const at = t + e.beat * beat;
      const dur = e.dur * beat;
      const node = e.inst === 'bass'
        ? bassNote(bus, e.note, at, dur, e.vel)
        : keys(keyboard, e, at, dur, 0.8 * e.vel / strongest, kitBuffers.piano);
      if (pending) pending.push({ at, node });
    });
  }


  // ---- ドラム ----
  // 合成（チャンネルごとの音色をその場で波形にする）と、CC0 のサンプルキット（js/kits/*.js）を同じ仕組みで鳴らす
  const DRUM_IDS = ['bd', 'sd', 'cp', 'ch', 'oh', 'lt', 'rs', 'cy'];
  const KIT_PAN = { bd: 0, sd: 0, cp: 0.05, ch: 0.22, oh: 0.22, lt: -0.2, rs: -0.1, cy: -0.25 };
  const KIT_SEND = { bd: 0.02, sd: 0.16, cp: 0.18, ch: 0.04, oh: 0.08, lt: 0.12, rs: 0.12, cy: 0.1 };
  // 実機の録音を加工せずに鳴らすキット。コンプ・歪み・残響・パンを通さず（実機と同じモノラル）、
  // 同じ音を続けて鳴らしたら前の音を止める（実機は1音ずつの回路なので重ならない）
  const CLEAN_KITS = { tr808: true };
  const CLEAN_LEVEL = 0.5;
  const CHOKES = { ch: ['ch', 'oh'] };

  // 鍵盤のアタックとドラムが重なっても少し余裕を残す。0.9 までは素通し、それ以上は 0.96 に近づける。
  function softClipCurve() {
    const curve = new Float32Array(4097);
    for (let i = 0; i < curve.length; i++) {
      const x = ((i / (curve.length - 1)) * 2 - 1) * 2;
      const a = Math.abs(x);
      curve[i] = a <= 0.9 ? x : Math.sign(x) * (0.9 + 0.06 * Math.tanh((a - 0.9) / 0.06));
    }
    return curve;
  }
  const synthCache = new Map();
  const kitBuffers = {};
  const kitLoading = {};
  const kitScripts = {};
  const kitFailed = {};
  let reverbBuffer = null;

  function synthBuffer(ch, patch) {
    const S = global.DrumSynth;
    const key = `${ch}:${S.encodePatch(patch)}:${ctx.sampleRate}`;
    let buffer = synthCache.get(key);
    if (!buffer) {
      const data = S.render(patch, ctx.sampleRate, DRUM_IDS.indexOf(ch) + 1);
      buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.getChannelData(0).set(data);
      synthCache.set(key, buffer);
      if (synthCache.size > 240) synthCache.delete(synthCache.keys().next().value);
    }
    return buffer;
  }

  function voiceFor(ch, beat, kit) {
    const sampleKit = kit && kit !== 'synth';
    const samples = sampleKit ? kitBuffers[kit] : null;
    if (samples && samples[ch]) {
      const clean = CLEAN_KITS[kit] === true;
      return { buffer: samples[ch], gain: samples.gain[ch] || 0.7, pan: clean ? 0 : KIT_PAN[ch], clean };
    }
    // 読み込み中のサンプルキットの代わりに合成の音は鳴らさない（読み込めなかったときだけ合成で鳴らす）
    if (sampleKit && !kitFailed[kit]) return null;
    const patch = (beat && beat.sound && beat.sound[ch]) || global.DrumSynth.DEFAULT_KIT[ch];
    return { buffer: synthBuffer(ch, patch), gain: patch.level, pan: patch.pan };
  }

  // 新しいパターンの音色を先に波形にしておく（再生中に作ると音が遅れることがあるため）
  function prepareBeat(beat, kit) {
    if (!beat || !global.DrumSynth) return;
    ensureContext();
    if (kit && kit !== 'synth' && kitBuffers[kit]) return;
    DRUM_IDS.forEach((ch) => voiceFor(ch, beat, 'synth'));
  }

  function base64Buffer(text) {
    const bin = global.atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  // ドラムとピアノのサンプル。index.html を直接開いたときも動くよう、<script> で読み込む
  // （preloadKit は音を出す準備なしでファイルだけ先に読む。開いた直後に ▶ を押しても待たずに済むように）
  function preloadKit(id) {
    if (!id || id === 'synth') return Promise.resolve(true);
    if (kitScripts[id]) return kitScripts[id];
    kitScripts[id] = new Promise((resolve, reject) => {
      const bank = () => id === 'piano' ? global.PianoSamples : global.DrumKits && global.DrumKits[id];
      if (bank()) {
        resolve(bank());
        return;
      }
      const el = global.document.createElement('script');
      el.src = `js/kits/${id}.js${id === 'piano' ? '?v=touch' : ''}`;
      el.onload = () => (bank() ? resolve(bank()) : reject(new Error(id)));
      el.onerror = () => reject(new Error(id));
      global.document.head.appendChild(el);
    });
    kitScripts[id].catch(() => { delete kitScripts[id]; });
    return kitScripts[id];
  }

  function loadKit(id) {
    if (!id || id === 'synth') return Promise.resolve(true);
    if (kitBuffers[id]) return Promise.resolve(true);
    if (kitLoading[id]) return kitLoading[id];
    ensureContext();
    delete kitFailed[id];
    const ids = id === 'piano' ? global.ChordKeys.samples : DRUM_IDS;
    kitLoading[id] = preloadKit(id)
      .then((kit) => Promise.all(ids.map((ch) => new Promise((resolve, reject) => {
        ctx.decodeAudioData(base64Buffer(id === 'piano' ? kit[ch] : kit.wav[ch]), resolve, reject);
      }))).then((buffers) => {
        const out = { gain: kit.gain };
        ids.forEach((ch, i) => { out[ch] = buffers[i]; });
        kitBuffers[id] = out;
        return true;
      }))
      .catch((err) => {
        delete kitLoading[id];
        kitFailed[id] = true;
        throw err;
      });
    return kitLoading[id];
  }

  // ▶ の直後に、まだ読み込み中のキットの代わりに合成の音が鳴らないよう、読み込みを待つ（失敗したら合成で鳴らす）
  function kitReady(kit) {
    return !kit || kit === 'synth' || Boolean(kitBuffers[kit]) || Boolean(kitFailed[kit]);
  }

  // 小さな部屋の残響（減衰するノイズをその場で作る）
  function roomImpulse() {
    if (reverbBuffer) return reverbBuffer;
    const seconds = 1.3;
    const n = Math.floor(ctx.sampleRate * seconds);
    reverbBuffer = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = reverbBuffer.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / ctx.sampleRate;
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);
        data[i] = lp * Math.exp(-t / 0.28) * (t < 0.008 ? t / 0.008 : 1);
      }
    }
    return reverbBuffer;
  }

  function saturationCurve() {
    const curve = new Float32Array(1024);
    const k = 1.6;
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return curve;
  }

  // ドラムだけの通り道: 軽いコンプ → 少しの歪み → 本体、と残響へのセンド
  function drumChain(bus, wetBus) {
    const input = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 8;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.12;
    const shaper = ctx.createWaveShaper();
    shaper.curve = saturationCurve();
    shaper.oversample = '2x';
    const out = ctx.createGain();
    out.gain.value = 0.85;
    input.connect(comp).connect(shaper).connect(out).connect(bus);
    const send = ctx.createGain();
    const verb = ctx.createConvolver();
    verb.buffer = roomImpulse();
    const ret = ctx.createGain();
    ret.gain.value = 0.55;
    send.connect(verb).connect(ret).connect(wetBus || bus);
    return { input, send, clean: null, voices: {} };
  }

  function playDrum(chain, ch, beat, kit, t, vel) {
    const v = voiceFor(ch, beat, kit);
    if (!v) return null;
    const src = ctx.createBufferSource();
    src.buffer = v.buffer;
    const amp = ctx.createGain();
    amp.gain.value = vel * v.gain;
    src.connect(amp);
    if (v.clean && chain.clean) {
      amp.connect(chain.clean);
      // 同じ音は前の音を止める（ロールの2打目も）。クローズドハットはオープンハットも止める（実機と同じ）
      (CHOKES[ch] || [ch]).forEach((k) => {
        if (chain.voices[k]) chain.voices[k].gain.setTargetAtTime(0, t, 0.004);
      });
      chain.voices[ch] = amp;
      src.start(t);
      return amp;
    }
    let node = amp;
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = v.pan || 0;
      amp.connect(pan);
      node = pan;
    }
    node.connect(chain.input);
    if (KIT_SEND[ch]) {
      const send = ctx.createGain();
      send.gain.value = KIT_SEND[ch];
      node.connect(send).connect(chain.send);
    }
    src.start(t);
    return amp;
  }

  // 1マスが小節の何拍目か（16分の裏はスウィングぶん遅らせる）
  function stepBeat(beat, k) {
    const per = beat.steps / 4;
    return k / per + (beat.steps === 16 && k % 2 === 1 ? (beat.swing - 50) / 50 / per : 0);
  }

  const LEVEL = { o: 0.38, x: 0.7, X: 1, r: 0.7 };

  // ループ再生。getState() は毎小節の頭で呼ばれ、最新のコード・テンポを返す。
  // ドラムはマスごとに少し先まで予約し、getSounds() の最新のパターンを使う（編集がすぐ聞こえる）
  const PARTS = ['chords', 'drums'];
  const Player = {
    playing: false,
    bus: null,
    parts: null,
    muted: {},
    timer: null,
    raf: null,
    queue: [],
    steps: [],
    drumBars: [],
    pending: [],
    open: null,
    openLoop() {
      this.bus = newBus();
      this.parts = {};
      PARTS.forEach((part) => {
        const g = ctx.createGain();
        g.gain.value = this.muted[part] ? 0 : 1;
        g.connect(this.bus);
        this.parts[part] = g;
      });
      const sendMute = ctx.createGain();
      sendMute.gain.value = this.muted.drums ? 0 : 1;
      sendMute.connect(this.bus);
      this.parts.drumSend = sendMute;
      this.cleanBus = newBus(cleanOut);
      const cleanMute = ctx.createGain();
      cleanMute.gain.value = this.muted.drums ? 0 : 1;
      cleanMute.connect(this.cleanBus);
      this.parts.drumsClean = cleanMute;
      this.chain = drumChain(this.parts.drums, sendMute);
      this.chain.clean = cleanMute;
      this.keys = global.ChordKeys.create(ctx, this.parts.chords, roomImpulse(), mtof);
      this.bar = 0;
      this.queue = [];
      this.steps = [];
      this.drumBars = [];
      this.open = null;
    },
    start(getState, onBar, onStep, getSounds) {
      ensureContext();
      this.stop();
      this.playing = true;
      this.openLoop();
      let latest = null;
      let activeKit;
      const sounds = () => (getSounds ? getSounds() : latest) || {};
      // 鍵盤とドラムの両方がそろってから、同じ時刻に1小節目を始める。
      let waiting = true;
      this.tick = () => {
        if (waiting) {
          const { kit, keyboardPending } = sounds();
          if (keyboardPending) return;
          if (!kitReady(kit)) {
            if (!kitLoading[kit]) loadKit(kit).catch(() => {});
            return;
          }
          waiting = false;
          this.next = ctx.currentTime + 0.08;
        }
        const now = ctx.currentTime;
        this.pending = this.pending.filter((event) => event.at >= now);
        while (this.next < ctx.currentTime + 0.25) {
          const s = getState();
          latest = s;
          const beat = 60 / s.bpm;
          const i = this.bar % s.voicings.length;
          scheduleBar(this.parts.chords, this.keys, s.keyboard, s.style, s.voicings[i], s.bass[i], this.next, beat, this.pending);
          this.drumBars.push({ bar: this.bar, time: this.next, beat, pos: 0 });
          this.queue.push({ bar: i, time: this.next });
          this.next += beat * 4;
          this.bar += 1;
        }
        // 再生中のキット切り替えでは、読み込み中に振り直しても1拍目が抜けないようにする。
        const d = sounds();
        if (kitReady(d.kit)) activeKit = d.kit;
        this.scheduleDrums(d.beat, activeKit);
      };
      this.tick();
      this.timer = setInterval(this.tick, 25);
      const frame = () => {
        while (this.queue.length && this.queue[0].time <= ctx.currentTime) {
          onBar(this.queue.shift().bar);
        }
        while (this.steps.length && this.steps[0].time <= ctx.currentTime) {
          const s = this.steps.shift();
          if (onStep) onStep(s.step);
        }
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    },
    restart(change) {
      // 新しい音色の合成や描画中に、元の小節の先読み分が鳴り出さないようにする。
      this.cancelPending();
      change();
      if (!this.playing || !this.bar) return; // 初回ロード中は最初の tick が最新の1小節目を読む
      const previous = [this.bus, this.cleanBus, previewBus];
      previewBus = null;
      // 残響などの作り直しで無音の隙間ができないよう、新しい経路ができてから切り替える。
      this.openLoop();
      this.next = ctx.currentTime + 0.018;
      previous.forEach((bus) => { if (bus) closeBus(bus, 0.04); });
      this.tick();
    },
    scheduleDrums(beat, kit) {
      const horizon = ctx.currentTime + 0.12;
      while (this.drumBars.length) {
        const rec = this.drumBars[0];
        if (rec.time > horizon) break;
        if (!beat || !beat.steps) {
          this.drumBars.shift();
          continue;
        }
        const n = beat.steps;
        const pb = rec.bar % beat.bars;
        let done = false;
        for (;;) {
          const k = Math.ceil(rec.pos * n - 1e-6);
          if (k >= n) {
            done = true;
            break;
          }
          const t = rec.time + stepBeat(beat, k) * rec.beat;
          if (t > horizon) break;
          this.playStep(beat, kit, pb * n + k, Math.max(t, ctx.currentTime), (rec.beat * 4) / n);
          this.steps.push({ step: pb * n + k, time: t });
          rec.pos = (k + 0.5) / n;
        }
        if (!done) break;
        this.drumBars.shift();
      }
    },
    playStep(beat, kit, i, t, stepDur) {
      DRUM_IDS.forEach((ch) => {
        const cell = beat.tracks[ch][i];
        if (!cell || cell === '.') return;
        // クローズドハットはオープンハットを止める。オープン同士も重ねない（ロールの2打とも）
        if ((ch === 'ch' || ch === 'oh') && this.open) {
          this.open.forEach((amp) => amp.gain.setTargetAtTime(0, t, 0.012));
          this.open = null;
        }
        const vel = LEVEL[cell] || 0.7;
        const amps = [playDrum(this.chain, ch, beat, kit, t, vel)];
        if (cell === 'r') amps.push(playDrum(this.chain, ch, beat, kit, t + stepDur / 2, vel * 0.8));
        amps.forEach((node, j) => {
          if (node) this.pending.push({ at: t + j * stepDur / 2, node });
        });
        if (ch === 'oh') this.open = amps.filter(Boolean);
      });
    },
    cancelPending() {
      // 先読みした未発音の音はフェード中にも鳴らさず、鳴っている音と残響だけを短く消す。
      if (!this.pending.length) return;
      const now = ctx.currentTime;
      this.pending.forEach(({ at, node }) => {
        if (at >= now) node.disconnect();
      });
      this.pending = [];
    },
    stop() {
      if (this.timer) clearInterval(this.timer);
      if (this.raf) cancelAnimationFrame(this.raf);
      this.cancelPending();
      if (this.bus) closeBus(this.bus);
      if (this.cleanBus) closeBus(this.cleanBus);
      this.timer = null;
      this.raf = null;
      this.tick = null;
      this.bus = null;
      this.cleanBus = null;
      this.parts = null;
      this.chain = null;
      this.keys = null;
      this.open = null;
      this.playing = false;
    },
    setMute(muted) {
      this.muted = Object.assign({}, muted);
      if (!this.parts) return;
      const t = ctx.currentTime;
      PARTS.concat(['drumSend', 'drumsClean']).forEach((part) => {
        const gain = this.parts[part].gain;
        const off = this.muted[part === 'drumSend' || part === 'drumsClean' ? 'drums' : part];
        gain.cancelScheduledValues(t);
        gain.setTargetAtTime(off ? 0 : 1, t, 0.015);
      });
    },
  };

  let previewBus = null;
  function preview(voicing, bass, keyboard) {
    ensureContext();
    if (previewBus) closeBus(previewBus);
    previewBus = newBus();
    const keys = global.ChordKeys.create(ctx, previewBus, roomImpulse(), mtof);
    scheduleBar(previewBus, keys, keyboard, 'whole', voicing, bass, ctx.currentTime + 0.02, 1.6 / WHOLE_BEATS,
      Player.playing ? Player.pending : null);
  }

  let drumPreview = null;
  function previewDrum(ch, beat, kit) {
    ensureContext();
    if (!drumPreview) {
      drumPreview = drumChain(newBus());
      drumPreview.clean = newBus(cleanOut);
    }
    playDrum(drumPreview, ch, beat, kit, ctx.currentTime + 0.01, 0.85);
  }

  global.ChordAudio = { Player, preview, previewDrum, prepareBeat, preloadKit, loadKit, kitReady, styleEvents };
})(window);

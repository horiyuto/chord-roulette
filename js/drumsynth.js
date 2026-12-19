/* コードルーレット: ドラムの合成音源（Microtonic 風。ブラウザ / Node 共通） */
(function (global) {
  'use strict';

  // 1チャンネルの音色。オシレーター（ピッチの下降と揺れ）＋フィルターを通したノイズ＋アタックのクリックを
  // 混ぜて歪ませ、EQ をかける。保存・URL 用に各値を 0..1295 の36進2文字へ量子化する
  const PARAMS = [
    ['wave', 0, 2, 'int'], // 0 サイン / 1 三角 / 2 のこぎり
    ['freq', 20, 4000, 'log'], // Hz
    ['sweep', -24, 72, 'lin'], // ピッチエンベロープの深さ（半音）
    ['sweepTime', 2, 1000, 'log'], // ms
    ['fm', 0, 48, 'lin'], // サインでの揺れの深さ（半音）。速くすると金属的になる
    ['fmRate', 20, 3000, 'log'], // Hz
    ['oscDecay', 5, 3000, 'log'], // ms
    ['filter', 0, 2, 'int'], // ノイズのフィルター 0 LP / 1 BP / 2 HP
    ['noiseFreq', 40, 18000, 'log'], // Hz
    ['noiseQ', 0.4, 20, 'log'],
    ['noiseEnv', 0, 2, 'int'], // 0 指数 / 1 直線 / 2 クラップ
    ['noiseDecay', 5, 3000, 'log'], // ms
    ['mix', 0, 1, 'lin'], // 0 = オシレーターのみ、1 = ノイズのみ
    ['click', 0, 1, 'lin'],
    ['drive', 0, 1, 'lin'],
    ['eqFreq', 60, 12000, 'log'], // Hz
    ['eqGain', -12, 12, 'lin'], // dB
    ['level', 0, 1, 'lin'],
    ['pan', -1, 1, 'lin'],
  ];
  const NAMES = PARAMS.map((p) => p[0]);
  const STEPS = 1295;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function toNorm(name, value) {
    const [, min, max, curve] = PARAMS[NAMES.indexOf(name)];
    const v = clamp(value, min, max);
    return curve === 'log' ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  }

  function fromNorm(name, norm) {
    const [, min, max, curve] = PARAMS[NAMES.indexOf(name)];
    const n = clamp(norm, 0, 1);
    if (curve === 'int') return Math.round(min + n * (max - min));
    return curve === 'log' ? min * Math.pow(max / min, n) : min + n * (max - min);
  }

  function quantize(patch) {
    const out = {};
    NAMES.forEach((name) => { out[name] = fromNorm(name, Math.round(toNorm(name, patch[name]) * STEPS) / STEPS); });
    return out;
  }

  function encodePatch(patch) {
    return NAMES.map((name) => Math.round(toNorm(name, patch[name]) * STEPS).toString(36).padStart(2, '0')).join('');
  }

  function decodePatch(text) {
    if (typeof text !== 'string' || !/^[0-9a-z]+$/.test(text) || text.length !== NAMES.length * 2) return null;
    const patch = {};
    NAMES.forEach((name, i) => { patch[name] = fromNorm(name, parseInt(text.slice(i * 2, i * 2 + 2), 36) / STEPS); });
    return patch;
  }

  function patch(values) {
    const p = {
      wave: 0, freq: 100, sweep: 0, sweepTime: 30, fm: 0, fmRate: 100, oscDecay: 200,
      filter: 0, noiseFreq: 2000, noiseQ: 0.7, noiseEnv: 0, noiseDecay: 50,
      mix: 0, click: 0, drive: 0, eqFreq: 1000, eqGain: 0, level: 0.8, pan: 0,
    };
    return quantize(Object.assign(p, values));
  }

  // 何も指定がないときの、くせの少ない基本キット
  const DEFAULT_KIT = {
    bd: patch({ wave: 0, freq: 48, sweep: 34, sweepTime: 38, oscDecay: 460, filter: 0, noiseFreq: 3500, noiseDecay: 18, mix: 0.06, click: 0.35, drive: 0.28, eqFreq: 80, eqGain: 3, level: 1 }),
    sd: patch({ wave: 1, freq: 190, sweep: 12, sweepTime: 22, oscDecay: 150, filter: 2, noiseFreq: 1700, noiseQ: 0.8, noiseEnv: 0, noiseDecay: 210, mix: 0.62, click: 0.3, drive: 0.18, eqFreq: 4500, eqGain: 3, level: 0.82 }),
    cp: patch({ wave: 2, freq: 900, oscDecay: 8, filter: 1, noiseFreq: 1250, noiseQ: 1.8, noiseEnv: 2, noiseDecay: 260, mix: 0.97, click: 0.1, drive: 0.12, eqFreq: 2500, eqGain: 2, level: 0.72, pan: 0.05 }),
    ch: patch({ wave: 2, freq: 520, fm: 30, fmRate: 1650, oscDecay: 45, filter: 2, noiseFreq: 8200, noiseQ: 0.9, noiseDecay: 48, mix: 0.75, click: 0.1, drive: 0.05, eqFreq: 10000, eqGain: 4, level: 0.48, pan: 0.22 }),
    oh: patch({ wave: 2, freq: 520, fm: 30, fmRate: 1650, oscDecay: 380, filter: 2, noiseFreq: 8200, noiseQ: 0.9, noiseDecay: 420, mix: 0.75, click: 0.05, drive: 0.05, eqFreq: 10000, eqGain: 4, level: 0.42, pan: 0.22 }),
    lt: patch({ wave: 0, freq: 105, sweep: 7, sweepTime: 90, oscDecay: 420, filter: 0, noiseFreq: 900, noiseDecay: 50, mix: 0.12, click: 0.25, drive: 0.15, eqFreq: 200, eqGain: 2, level: 0.78, pan: -0.2 }),
    rs: patch({ wave: 1, freq: 1650, sweep: 4, sweepTime: 6, oscDecay: 28, filter: 1, noiseFreq: 3400, noiseQ: 2.5, noiseDecay: 22, mix: 0.4, click: 0.6, drive: 0.1, eqFreq: 2500, eqGain: 3, level: 0.58, pan: -0.1 }),
    cy: patch({ wave: 2, freq: 360, fm: 38, fmRate: 1180, oscDecay: 1100, filter: 2, noiseFreq: 6500, noiseQ: 0.8, noiseDecay: 900, mix: 0.55, click: 0.05, drive: 0.08, eqFreq: 8500, eqGain: 4, level: 0.32, pan: -0.25 }),
  };

  // ランダムに作るときの、チャンネルごとの幅（[最小, 最大] か、候補の配列）
  const ROLES = {
    bd: { wave: [0, 1], freq: [38, 68], sweep: [14, 48], sweepTime: [14, 90], fm: [0, 0], oscDecay: [180, 700], filter: [0], noiseFreq: [800, 6000], noiseQ: [0.5, 2], noiseEnv: [0], noiseDecay: [8, 60], mix: [0.02, 0.15], click: [0.1, 0.6], drive: [0.05, 0.45], eqFreq: [60, 140], eqGain: [0, 6], level: [0.92, 1], pan: [0, 0] },
    sd: { wave: [0, 1], freq: [150, 270], sweep: [4, 24], sweepTime: [8, 50], fm: [0, 0], oscDecay: [70, 220], filter: [1, 2], noiseFreq: [1200, 6000], noiseQ: [0.5, 1.6], noiseEnv: [0, 1], noiseDecay: [110, 320], mix: [0.45, 0.8], click: [0.1, 0.5], drive: [0, 0.35], eqFreq: [2000, 7000], eqGain: [-2, 6], level: [0.75, 0.88], pan: [-0.05, 0.05] },
    cp: { wave: [2], freq: [600, 1500], sweep: [0, 0], fm: [0, 0], oscDecay: [5, 20], filter: [1], noiseFreq: [900, 2200], noiseQ: [1, 4], noiseEnv: [2], noiseDecay: [150, 500], mix: [0.92, 1], click: [0, 0.2], drive: [0, 0.3], eqFreq: [1000, 4000], eqGain: [0, 4], level: [0.65, 0.78], pan: [-0.15, 0.15] },
    ch: { wave: [1, 2], freq: [300, 700], sweep: [0, 0], fm: [12, 40], fmRate: [700, 2500], oscDecay: [20, 80], filter: [2], noiseFreq: [6000, 11000], noiseQ: [0.5, 2], noiseEnv: [0], noiseDecay: [25, 90], mix: [0.6, 0.9], click: [0, 0.3], drive: [0, 0.2], eqFreq: [8000, 12000], eqGain: [0, 6], level: [0.4, 0.52], pan: [0.15, 0.35] },
    lt: { wave: [0, 1], freq: [80, 180], sweep: [3, 14], sweepTime: [40, 150], fm: [0, 0], oscDecay: [200, 600], filter: [0], noiseFreq: [400, 2000], noiseQ: [0.5, 1.5], noiseEnv: [0], noiseDecay: [20, 80], mix: [0.05, 0.25], click: [0.1, 0.4], drive: [0, 0.3], eqFreq: [120, 400], eqGain: [0, 4], level: [0.7, 0.84], pan: [-0.3, -0.1] },
    rs: { wave: [1, 2], freq: [400, 1800], sweep: [0, 8], sweepTime: [3, 20], fm: [0, 0], oscDecay: [15, 60], filter: [1, 2], noiseFreq: [2000, 6000], noiseQ: [1, 5], noiseEnv: [0], noiseDecay: [10, 40], mix: [0.2, 0.6], click: [0.3, 0.8], drive: [0, 0.3], eqFreq: [1500, 5000], eqGain: [0, 5], level: [0.5, 0.64], pan: [-0.2, 0.2] },
    cy: { wave: [2], freq: [250, 500], sweep: [0, 0], fm: [20, 48], fmRate: [500, 1800], oscDecay: [500, 1600], filter: [2], noiseFreq: [5000, 9000], noiseQ: [0.5, 1.5], noiseEnv: [0], noiseDecay: [400, 1400], mix: [0.4, 0.7], click: [0, 0.2], drive: [0, 0.15], eqFreq: [6000, 10000], eqGain: [0, 6], level: [0.28, 0.38], pan: [-0.35, -0.15] },
  };

  // ジャンルごとの味付け（ROLES の幅を上書き）
  const FLAVORS = {
    trap: { bd: { freq: [38, 52], sweep: [6, 20], sweepTime: [30, 120], oscDecay: [700, 1800], drive: [0.25, 0.6], click: [0.2, 0.5] }, ch: { noiseDecay: [18, 45], oscDecay: [15, 40] } },
    techno: { bd: { oscDecay: [250, 500], drive: [0.35, 0.8], click: [0.3, 0.7] }, rs: { freq: [600, 1500], fm: [0, 24], fmRate: [200, 900] } },
    house: { cp: { noiseDecay: [220, 500] }, bd: { oscDecay: [250, 450] } },
    lofi: { ch: { eqGain: [-10, -3], eqFreq: [6000, 9000], noiseFreq: [4000, 7000] }, sd: { eqGain: [-6, 0], noiseFreq: [900, 2500] }, bd: { drive: [0.2, 0.5], eqGain: [2, 6] } },
    boombap: { bd: { click: [0.4, 0.8], drive: [0.2, 0.5] }, sd: { drive: [0.2, 0.5], noiseDecay: [160, 300] } },
    dnb: { sd: { freq: [190, 280], noiseDecay: [120, 220], click: [0.4, 0.7] } },
  };

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(range, rng, name, position) {
    if (range.length === 1) return range[0];
    const u = position == null ? rng() : position;
    const curve = PARAMS[NAMES.indexOf(name)][3];
    if (curve === 'int') return range[Math.floor(u * range.length)];
    const [lo, hi] = range;
    if (curve === 'log' && lo > 0) return lo * Math.pow(hi / lo, u);
    return lo + (hi - lo) * u;
  }

  function rolesFor(ch, genre) {
    const role = ch === 'oh' ? Object.assign({}, ROLES.ch, { oscDecay: [200, 600], noiseDecay: [200, 650], level: [0.36, 0.46] }) : ROLES[ch];
    return Object.assign({}, role, (FLAVORS[genre] || {})[ch]);
  }

  function voice(ch, genre, rng, shape = {}) {
    const role = rolesFor(ch, genre);
    const values = {};
    Object.keys(role).forEach((name) => { values[name] = pick(role[name], rng, name, shape[name]); });
    return values;
  }

  function randomPatch(ch, genre, rng) {
    return patch(voice(ch, genre, rng));
  }

  // キックの落ち着く音を、元の低さに近い主音か完全5度に寄せる
  function tune(hz, keyPc) {
    if (!Number.isInteger(keyPc)) return hz;
    const note = 69 + 12 * Math.log2(hz / 440);
    const nearest = (pc) => pc + 12 * Math.round((note - pc) / 12);
    const root = nearest(keyPc);
    const fifth = nearest(keyPc + 7);
    const pitch = Math.abs(root - note) < Math.abs(fifth - note) ? root : fifth;
    return 440 * Math.pow(2, (pitch - 69) / 12);
  }

  // キット全体でアタックの硬さと余韻を決め、ジャンルごとの幅の中で各パートを組み合わせる
  function randomKit(genre, rng, { keyPc, gaps = {} } = {}) {
    const soft = ['lofi', 'ballad', 'jazz', 'bossa'].includes(genre);
    const hard = ['techno', 'dnb', 'breaks'].includes(genre);
    const bite = soft ? 0.1 + 0.4 * rng() : hard ? 0.5 + 0.45 * rng() : 0.12 + 0.76 * rng();
    const air = 0.15 + 0.7 * rng();
    const metal = rng() < 0.25 + 0.5 * bite;
    const bd = voice('bd', genre, rng, {
      freq: 0.25 + 0.5 * rng(), sweep: bite, sweepTime: 1 - bite, click: bite,
      noiseFreq: bite, noiseDecay: 1 - bite, oscDecay: 0.35 + 0.5 * air, drive: 0.2 + 0.5 * bite,
    });
    bd.freq = tune(bd.freq, keyPc);
    bd.eqFreq = bd.freq * (1.3 + bite);
    if (bite < 0.6) bd.wave = 0;

    const sd = voice('sd', genre, rng, {
      sweep: bite, sweepTime: 1 - bite, click: bite, noiseFreq: bite,
      oscDecay: air, noiseDecay: 1 - air, mix: 0.35 + 0.5 * bite,
    });
    // 直線のノイズは指数より長く残る。クラップの3連の立ち上がりと余韻を分ける
    if (sd.noiseEnv === 1) sd.noiseDecay *= 0.4;
    const cp = voice('cp', genre, rng, { noiseFreq: bite, noiseDecay: air, noiseQ: 1 - bite });

    const lt = voice('lt', genre, rng, { sweep: bite, sweepTime: 1 - bite, oscDecay: air });
    lt.freq = bd.freq * (rng() < 0.5 ? 2 : 3);
    lt.level *= 0.8;
    const rs = voice('rs', genre, rng, { click: bite, noiseFreq: bite, oscDecay: 1 - air });
    rs.freq = lt.freq * (metal ? 7 : 5);
    rs.fm = metal ? 8 + 12 * bite : 0;
    rs.fmRate = rs.freq * 1.41;

    const ch = voice('ch', genre, rng, {
      fm: metal ? 0.75 : 0.25, mix: metal ? 0.35 : 0.9, noiseFreq: bite, eqGain: bite,
      oscDecay: 1 - air, noiseDecay: 1 - air,
    });
    ch.fmRate = ch.freq * (metal ? 3.17 : 2.41);
    const open = rolesFor('oh', genre);
    const oh = Object.assign({}, ch, {
      oscDecay: pick(open.oscDecay, rng, 'oscDecay', air),
      noiseDecay: pick(open.noiseDecay, rng, 'noiseDecay', air),
      level: pick(open.level, rng, 'level'),
      click: ch.click * 0.5,
    });
    const cy = voice('cy', genre, rng, { noiseFreq: bite, eqGain: bite, oscDecay: air, noiseDecay: air });
    cy.freq = ch.freq * 0.73;
    cy.pan = -ch.pan;

    // 指数減衰は指定時間の半分で約 -30 dB。連打では次の音の芯を隠さない長さにする
    const kit = { bd, sd, cp, ch, oh, lt, rs, cy };
    Object.entries(kit).forEach(([id, v]) => {
      if (gaps[id] != null) {
        const limit = Math.max(id === 'bd' ? 200 : 45, gaps[id] * 1.8);
        v.oscDecay = Math.min(v.oscDecay, limit);
        v.noiseDecay = Math.min(v.noiseDecay, v.noiseEnv === 1 ? limit / 2 : limit);
      }
      kit[id] = patch(v);
    });
    return kit;
  }

  // 少しだけずらす（チャンネルの役割から大きく外れないよう、幅の少し外までに収める）
  function mutatePatch(p, ch, rng, amount) {
    const role = rolesFor(ch, null);
    const out = Object.assign({}, p);
    NAMES.forEach((name) => {
      if (rng() > 0.3) return;
      const range = role[name] || [PARAMS[NAMES.indexOf(name)][1], PARAMS[NAMES.indexOf(name)][2]];
      if (PARAMS[NAMES.indexOf(name)][3] === 'int') {
        if (rng() < 0.15) out[name] = range[Math.floor(rng() * range.length)];
        return;
      }
      const lo = toNorm(name, Math.min(...range)) - 0.08;
      const hi = toNorm(name, Math.max(...range)) + 0.08;
      const n = toNorm(name, out[name]) + (rng() * 2 - 1) * (amount || 0.08);
      out[name] = fromNorm(name, clamp(n, Math.max(0, lo), Math.min(1, hi)));
    });
    return quantize(out);
  }

  // ---- 波形を作る ----
  function biquad(type, freq, q, sr, gainDb) {
    const w = 2 * Math.PI * clamp(freq, 10, sr * 0.45) / sr;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'peak') {
      const A = Math.pow(10, gainDb / 40);
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
    } else if (type === 'lp') {
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (type === 'hp') {
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  function filterInPlace(data, c) {
    let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      data[i] = y;
    }
  }

  // のこぎり波の折り返しノイズを抑える（polyBLEP）
  function blep(t, dt) {
    if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
    if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
    return 0;
  }

  function noiseEnvelope(kind, t, decay) {
    if (kind === 1) return Math.max(0, 1 - t / decay);
    if (kind === 2) {
      // 手拍子: 細かい3回の立ち上がりのあとに余韻
      const bursts = [0, 0.011, 0.022].reduce((sum, at, i) => (t >= at ? sum + [1, 0.8, 0.9][i] * Math.exp(-(t - at) / 0.0045) : sum), 0);
      const tail = t >= 0.03 ? 0.75 * Math.exp(-(t - 0.03) / (decay / 6.9)) : 0;
      return Math.min(1.2, bursts + tail);
    }
    return Math.exp(-t / (decay / 6.9));
  }

  function render(p, sampleRate, seed) {
    const sr = sampleRate || 44100;
    const oscDecay = p.oscDecay / 1000;
    const noiseDecay = p.noiseDecay / 1000 + (p.noiseEnv === 2 ? 0.03 : 0);
    const oscGain = Math.cos(p.mix * Math.PI / 2);
    const noiseGain = Math.sin(p.mix * Math.PI / 2);
    const seconds = Math.min(3.2, Math.max(oscGain > 0.01 ? oscDecay : 0, noiseGain > 0.01 ? noiseDecay : 0, 0.02) + 0.01);
    const n = Math.ceil(seconds * sr);
    const out = new Float32Array(n);
    const rng = mulberry32(seed == null ? 1 : seed);

    if (oscGain > 0.001) {
      const tauSweep = Math.max(0.0005, p.sweepTime / 1000 / 3);
      const tauOsc = oscDecay / 6.9;
      let phase = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const semis = p.sweep * Math.exp(-t / tauSweep) + (p.fm ? p.fm * Math.sin(2 * Math.PI * p.fmRate * t) : 0);
        const f = Math.min(sr * 0.45, p.freq * Math.pow(2, semis / 12));
        const dt = f / sr;
        phase += dt;
        phase -= Math.floor(phase);
        let w;
        if (p.wave === 0) w = Math.sin(2 * Math.PI * phase);
        else if (p.wave === 1) w = 1 - 4 * Math.abs(phase - 0.5);
        else w = 2 * phase - 1 - blep(phase, dt);
        const attack = Math.min(1, t / 0.0006);
        out[i] = w * Math.exp(-t / tauOsc) * attack * oscGain;
      }
    }

    if (noiseGain > 0.001) {
      const noise = new Float32Array(n);
      for (let i = 0; i < n; i++) noise[i] = rng() * 2 - 1;
      filterInPlace(noise, biquad(['lp', 'bp', 'hp'][p.filter], p.noiseFreq, p.noiseQ, sr));
      // フィルターの幅で音量が変わらないよう、最初の部分の大きさをそろえる
      let sum = 0;
      const span = Math.min(n, Math.ceil(sr * 0.05));
      for (let i = 0; i < span; i++) sum += noise[i] * noise[i];
      const norm = 0.35 / Math.max(1e-6, Math.sqrt(sum / span));
      for (let i = 0; i < n; i++) out[i] += noise[i] * norm * noiseEnvelope(p.noiseEnv, i / sr, noiseDecay) * noiseGain;
    }

    if (p.click > 0.001) {
      const span = Math.min(n, Math.ceil(sr * 0.006));
      const c = biquad('hp', 2500, 0.7, sr);
      const burst = new Float32Array(span);
      for (let i = 0; i < span; i++) burst[i] = (rng() * 2 - 1) * Math.exp(-i / sr / 0.0007);
      filterInPlace(burst, c);
      for (let i = 0; i < span; i++) out[i] += burst[i] * p.click * 1.2;
    }

    if (p.drive > 0.001) {
      const k = 1 + p.drive * 10;
      const t = Math.tanh(k);
      for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * k) / t;
    }
    if (Math.abs(p.eqGain) > 0.05) filterInPlace(out, biquad('peak', p.eqFreq, 0.9, sr, p.eqGain));

    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
    const scale = peak > 0 ? 0.9 / peak : 0;
    const fade = Math.min(n, Math.ceil(sr * 0.004));
    for (let i = 0; i < n; i++) {
      out[i] *= scale;
      if (i >= n - fade) out[i] *= (n - i) / fade;
    }
    return out;
  }

  const api = {
    PARAMS, DEFAULT_KIT, ROLES, encodePatch, decodePatch, patch, randomPatch, randomKit, mutatePatch, render, mulberry32,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.DrumSynth = api;
})(typeof window !== 'undefined' ? window : globalThis);

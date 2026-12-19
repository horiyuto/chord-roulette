/* コードルーレット: ドラムのパターン（生成・進化・書き出し。ブラウザ / Node 共通） */
(function (global) {
  'use strict';

  const Synth = typeof module !== 'undefined' && module.exports ? require('./drumsynth.js') : global.DrumSynth;

  // Microtonic と同じく8チャンネル。note は General MIDI のドラム番号
  const CHANNELS = [
    { id: 'bd', label: 'BD', name: 'Kick', note: 36 },
    { id: 'sd', label: 'SD', name: 'Snare', note: 38 },
    { id: 'cp', label: 'CP', name: 'Clap', note: 39 },
    { id: 'ch', label: 'CH', name: 'Closed hat', note: 42 },
    { id: 'oh', label: 'OH', name: 'Open hat', note: 46 },
    { id: 'lt', label: 'LT', name: 'Tom', note: 45 },
    { id: 'rs', label: 'RS', name: 'Rim', note: 37 },
    { id: 'cy', label: 'CY', name: 'Ride', note: 51 },
  ];
  const IDS = CHANNELS.map((c) => c.id);
  // . 休み / x 通常 / X アクセント / o 弱く / r ロール（1マスで2回）。クリックでこの順に切り替える
  const CELLS = ['.', 'x', 'X', 'o', 'r'];
  const VELOCITY = { o: 0.38, x: 0.7, X: 1, r: 0.7 };
  const MIDI_VELOCITY = { o: 48, x: 96, X: 127, r: 96 };
  const STRENGTH = { '.': 0, o: 1, x: 2, r: 2, X: 3 };

  // コード画面の 🥁 で選べる定番のリズム。空白で区切った1かたまりが1拍（2文字=8分、3文字=3連、4文字=16分）
  const CLASSICS = {
    eight: { name: '8 beat', genre: 'pop', parts: { kick: 'x . x .', snare: '. x . x', hat: 'xx xx xx xx' } },
    sixteen: { name: '16 beat', genre: 'pop', parts: { kick: 'x..x .... x.x. ....', snare: '. x . x', hat: 'xoxo xoxo xoxo xoxo' } },
    four: { name: 'Four on floor', genre: 'disco', parts: { kick: 'x x x x', snare: '. x . x', hat: 'xx xx xx xx' } },
    half: { name: 'Half-time', genre: 'pop', parts: { kick: 'x . . .', snare: '. . x .', hat: 'xx xx xx xx' } },
    shuffle: { name: 'Shuffle', genre: 'shuffle', parts: { kick: 'x.. ... x.x ...', snare: '. x . x', hat: 'x.x x.x x.x x.x' } },
    ballad: { name: 'Ballad', genre: 'ballad', parts: { kick: 'x. .. x. .x', rim: '. x . x', hat: 'xo xo xo xo' } },
    triplet: { name: 'Triplet', genre: 'ballad', parts: { kick: 'x.. ... x.. ...', snare: '. x . x', hat: 'xoo xoo xoo xoo' } },
    disco: { name: 'Disco', genre: 'disco', parts: { kick: 'x x x x', snare: '. x . x', hat: 'xo.o xo.o xo.o xo.o', open: '..x. ..x. ..x. ..x.' } },
    funk: {
      name: 'Funk',
      genre: 'funk',
      parts: {
        kick: 'x..x ..x. ..x. ....', snare: '.... x..o .o.. x..o', hat: 'xoxo xoxo xoxo xo..', open: '.... .... .... ..x.',
      },
    },
    hiphop: { name: 'Hip-hop', genre: 'boombap', parts: { kick: 'x... ...x ..x. ....', snare: '. x . x', hat: 'xo xo xo xo' } },
    trap: { name: 'Trap', genre: 'trap', parts: { kick: 'x..x .... ..x. .x..', clap: '. . x .', hat: 'xx xx xx xxxxxx' } },
    reggaeton: { name: 'Reggaeton', genre: 'reggaeton', parts: { kick: 'x x x x', snare: '...x ..x. ...x ..x.', hat: 'xx xx xx xx' } },
    jazz: { name: 'Jazz', genre: 'jazz', parts: { ride: 'x.. x.x x.. x.x', hat: '. x . x', snare: '... ... ..o ...' } },
    bossa: { name: 'Bossa', genre: 'bossa', parts: { kick: 'x. .x x. .x', rim: 'x. .x .. x. .. x. .x ..', hat: 'xo xo xo xo' } },
    reggae: { name: 'Reggae', genre: 'reggae', parts: { kick: '. . x .', rim: '. . x .', hat: 'x.o x.o x.o x.o' } },
  };
  const SOUND_TO_CH = { kick: 'bd', snare: 'sd', clap: 'cp', hat: 'ch', open: 'oh', rim: 'rs', ride: 'cy' };

  // ジャンルの型。数字は鳴る確率（9=必ず、0=鳴らない）で1小節ぶん（2小節の型は2小節ぶん）。
  // chords はこのドラムに合わせてコードを提案するときの響きと弾き方
  const GENRES = {
    pop: {
      name: 'Pop', steps: 16, bpm: [88, 140], swing: [50, 50], accent: ['sd'], mood: 'major',
      tpl: { bd: '9010203080411020', sd: '0000900100009002', ch: '9292929292929292', oh: '0000000000000030', lt: '0000000000000002' },
      chords: { color: 'mix', style: 'strum' },
    },
    funk: {
      name: 'Funk', steps: 16, bpm: [88, 115], swing: [50, 54], accent: ['sd', 'ch'],
      tpl: { bd: '9002006030600200', sd: '0002902200029022', ch: '9595959595959595', oh: '0000000000000050' },
      chords: { color: 'seventh', style: 'sync' },
    },
    boombap: {
      name: 'Boom bap', steps: 16, bpm: [78, 98], swing: [54, 62], accent: ['sd'],
      tpl: { bd: '9001003070500100', sd: '0000900200009002', ch: '9292929292929292', oh: '0000000000000020' },
      chords: { color: 'seventh', style: 'quarter' },
    },
    lofi: {
      name: 'Lo-fi', steps: 16, bpm: [66, 90], swing: [56, 66], accent: [],
      tpl: { bd: '9000003060000200', sd: '0000700000007000', rs: '0000300000003000', ch: '9393939393939393', oh: '0000000000000020' },
      chords: { color: 'rich', style: 'arp' },
    },
    trap: {
      name: 'Trap', steps: 16, bpm: [60, 82], swing: [50, 50], accent: ['bd'], roll: { ch: 0.22 }, mood: 'minor',
      tpl: { bd: '9000004030700030', sd: '0000900000009000', cp: '0000500000005000', ch: '9595959595959595', oh: '0000000000000020' },
      chords: { color: 'triad', style: 'pad' },
    },
    house: {
      name: 'House', steps: 16, bpm: [115, 128], swing: [50, 56], accent: ['oh'],
      tpl: { bd: '9000900090009000', cp: '0000900000009000', sd: '0000000100000010', ch: '2020202020202020', oh: '0090009000900090', rs: '0000000300000300' },
      chords: { color: 'seventh', style: 'offbeat' },
    },
    techno: {
      name: 'Techno', steps: 16, bpm: [122, 140], swing: [50, 52], accent: ['bd'], mood: 'minor',
      tpl: { bd: '9000900090009000', cp: '0000400000004000', ch: '9595959595959595', oh: '0090009000900090', rs: '0030030000300300', lt: '0000000000000300' },
      chords: { color: 'triad', style: 'arp16' },
    },
    garage: {
      name: '2-step', steps: 16, bpm: [126, 138], swing: [58, 66], accent: ['sd'], mood: 'minor',
      tpl: { bd: '9000000020900000', sd: '0000900000009000', ch: '1191119111911191', rs: '0000003000000300' },
      chords: { color: 'seventh', style: 'sync' },
    },
    dnb: {
      name: 'D&B', steps: 16, bpm: [160, 178], swing: [50, 52], accent: ['sd'], mood: 'minor',
      tpl: { bd: '9000000000900020', sd: '0000900200009002', ch: '9393939393939393', oh: '0000000000000020' },
      chords: { color: 'rich', style: 'pad' },
    },
    breaks: {
      name: 'Breaks', steps: 16, bpm: [96, 132], swing: [50, 56], accent: ['sd'],
      tpl: { bd: '9060000000960000', sd: '0000906090009006', cy: '9090909090909090', ch: '0000000000000000', oh: '0000000000000030' },
      chords: { color: 'seventh', style: 'eighth' },
    },
    reggaeton: {
      name: 'Reggaeton', steps: 16, bpm: [86, 102], swing: [50, 52], accent: [], mood: 'minor',
      tpl: { bd: '9000900090009000', sd: '0009009000090090', ch: '9090909090909090' },
      chords: { color: 'triad', style: 'sync' },
    },
    afro: {
      name: 'Afro', steps: 16, bpm: [96, 115], swing: [52, 58], accent: [],
      tpl: { bd: '9000003090000030', rs: '0003002000030020', cp: '0000900000009000', ch: '9393939393939393', lt: '0000000300000030' },
      chords: { color: 'seventh', style: 'arp' },
    },
    disco: {
      name: 'Disco', steps: 16, bpm: [110, 128], swing: [50, 52], accent: ['oh'], mood: 'major',
      tpl: { bd: '9000900090009000', sd: '0000900000009000', ch: '9505950595059505', oh: '0090009000900090' },
      chords: { color: 'seventh', style: 'eighth' },
    },
    shuffle: {
      name: 'Shuffle', steps: 12, bpm: [86, 132], swing: [50, 50], accent: ['sd'],
      tpl: { bd: '900000902000', sd: '000900000900', ch: '909909909909', oh: '000000000002' },
      chords: { color: 'seventh', style: 'arp3' },
    },
    jazz: {
      name: 'Jazz', steps: 12, bpm: [100, 200], swing: [50, 50], accent: ['cy'], ghost: ['bd', 'sd', 'cy'], noDownbeat: true,
      tpl: { cy: '900909900909', ch: '000900000900', bd: '200000200000', sd: '000002002003' },
      chords: { color: 'rich', style: 'quarter' },
    },
    bossa: {
      name: 'Bossa', steps: 16, bars: 2, bpm: [110, 145], swing: [50, 50], accent: [],
      tpl: {
        bd: '90000090900000909000009090000090',
        rs: '90000090000090000000900000900000',
        ch: '90309030903090309030903090309030',
      },
      chords: { color: 'rich', style: 'sync' },
    },
    reggae: {
      name: 'Reggae', steps: 12, bpm: [70, 90], swing: [50, 50], accent: [], noDownbeat: true,
      tpl: { bd: '000000900000', rs: '000000900000', ch: '903903903903' },
      chords: { color: 'triad', style: 'offbeat' },
    },
    ballad: {
      name: 'Ballad', steps: 16, bpm: [58, 86], swing: [50, 52], accent: [],
      tpl: { bd: '9000000090200000', rs: '0000900000009000', ch: '9030903090309030', cy: '0000000000000000' },
      chords: { color: 'mix', style: 'arp' },
    },
  };
  const GENRE_IDS = Object.keys(GENRES);

  // 弾き方ごとに合いやすいジャンル
  const STYLE_GENRES = {
    whole: { ballad: 2, lofi: 1.5, pop: 1.2, trap: 1.3, dnb: 1.2 },
    pad: { lofi: 1.6, trap: 1.6, dnb: 1.5, ballad: 1.5, house: 1.2 },
    quarter: { pop: 1.5, jazz: 1.5, boombap: 1.4, disco: 1.2 },
    eighth: { pop: 1.6, disco: 1.5, breaks: 1.3, funk: 1.2 },
    sync: { funk: 1.7, garage: 1.5, bossa: 1.5, reggaeton: 1.4, boombap: 1.3 },
    offbeat: { reggae: 2, house: 1.7, reggaeton: 1.4, disco: 1.3, afro: 1.3 },
    strum: { pop: 1.8, ballad: 1.4, shuffle: 1.2, afro: 1.2 },
    arp: { pop: 1.3, afro: 1.5, ballad: 1.3, lofi: 1.3, house: 1.2 },
    arp3: { shuffle: 2, jazz: 1.6, ballad: 1.2, reggae: 1.4 },
    arp16: { techno: 1.8, house: 1.5, dnb: 1.5, trap: 1.3, garage: 1.3 },
    alberti: { pop: 1.5, ballad: 1.5, bossa: 1.2 },
  };
  const RICH_GENRES = ['jazz', 'bossa', 'lofi', 'funk', 'garage', 'house', 'boombap', 'dnb'];
  const PLAIN_GENRES = ['pop', 'trap', 'reggaeton', 'techno', 'reggae', 'ballad'];
  const DOMINANT_GENRES = ['funk', 'shuffle', 'jazz'];
  const STYLE_DENSITY = { whole: 0.75, pad: 0.75, quarter: 0.95, strum: 1, alberti: 0.95, arp: 1, arp3: 1, eighth: 1.05, sync: 1.05, offbeat: 1.05, arp16: 1.25 };
  // 👎 で「違う系統」へ移るときのまとまり
  const FAMILY = {
    pop: 'band', ballad: 'band', funk: 'band',
    boombap: 'hiphop', lofi: 'hiphop', trap: 'hiphop',
    house: 'club', techno: 'club', disco: 'club',
    garage: 'break', dnb: 'break', breaks: 'break',
    reggaeton: 'latin', afro: 'latin', bossa: 'latin', reggae: 'latin',
    shuffle: 'swing', jazz: 'swing',
  };
  // URL や保存データから来た名前（constructor など）を、Object の既定のプロパティと取り違えない
  [CLASSICS, GENRES, STYLE_GENRES, STYLE_DENSITY, FAMILY].forEach((table) => Object.setPrototypeOf(table, null));

  const WORDS = [
    ['Velvet', 'Rusty', 'Neon', 'Hollow', 'Paper', 'Liquid', 'Dusty', 'Static', 'Golden', 'Midnight', 'Copper', 'Crooked',
      'Lazy', 'Sticky', 'Bent', 'Hazy', 'Electric', 'Tiny', 'Heavy', 'Broken', 'Silver', 'Rubber', 'Sleepy', 'Cosmic',
      'Wobbly', 'Crisp', 'Muddy', 'Polite', 'Feral', 'Plastic', 'Woolly', 'Clumsy'],
    ['Hammer', 'Engine', 'Ladder', 'Pocket', 'Mirror', 'Rabbit', 'Cassette', 'Spiral', 'Machine', 'Garden', 'Bounce',
      'Shuffle', 'Signal', 'Ritual', 'Cloud', 'Hinge', 'Parade', 'Factory', 'Drift', 'Puzzle', 'Echo', 'Train', 'Window',
      'Carpet', 'Kettle', 'Lantern', 'Pebble', 'Comet', 'Biscuit', 'Thermos', 'Satellite', 'Accordion'],
  ];

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const pickOne = (list, rng) => list[Math.floor(rng() * list.length) % list.length];

  function weighted(entries, rng) {
    const total = entries.reduce((sum, [, w]) => sum + Math.max(0, w), 0);
    if (!(total > 0)) return entries.length ? entries[0][0] : null;
    let r = rng() * total;
    for (const [value, w] of entries) {
      r -= Math.max(0, w);
      if (r < 0) return value;
    }
    return entries[entries.length - 1][0];
  }

  function randomName(rng) {
    return `${pickOne(WORDS[0], rng)} ${pickOne(WORDS[1], rng)}`;
  }

  function emptyTracks(length) {
    const tracks = {};
    IDS.forEach((ch) => { tracks[ch] = '.'.repeat(length); });
    return tracks;
  }

  function defaultSound() {
    return clone(Synth.DEFAULT_KIT);
  }

  // 形をそろえる（足りないチャンネルや長さを補い、範囲外の値を直す）
  function normalize(p) {
    const steps = p.steps === 12 ? 12 : 16;
    const bars = p.bars === 2 ? 2 : 1;
    const length = steps * bars;
    const tracks = {};
    IDS.forEach((ch) => {
      const t = String((p.tracks || {})[ch] || '').replace(/[^.oxXr]/g, '.');
      tracks[ch] = (t + '.'.repeat(length)).slice(0, length);
    });
    const sound = {};
    IDS.forEach((ch) => { sound[ch] = (p.sound && p.sound[ch]) || clone(Synth.DEFAULT_KIT[ch]); });
    return {
      name: String(p.name || 'Untitled').replace(/[^A-Za-z0-9 '&-]/g, '').slice(0, 40) || 'Untitled',
      genre: GENRES[p.genre] ? p.genre : null,
      steps,
      bars,
      swing: steps === 16 ? clamp(Math.round(Number(p.swing) || 50), 50, 75) : 50,
      tracks,
      sound,
      classic: p.classic && CLASSICS[p.classic] ? p.classic : undefined,
    };
  }

  // 既存の書き方（1拍ずつのかたまり）を 16 または 12 マスの表に置き換える
  function classic(id) {
    const c = CLASSICS[id];
    if (!c) return null;
    const lists = Object.values(c.parts).map((s) => s.trim().split(/\s+/));
    const steps = lists.some((groups) => groups.some((g) => g.length === 3)) ? 12 : 16;
    const per = steps / 4;
    const bars = Math.max(...lists.map((groups) => groups.length / 4));
    const tracks = emptyTracks(steps * bars);
    Object.keys(c.parts).forEach((sound) => {
      const groups = c.parts[sound].trim().split(/\s+/);
      const cells = Array(steps * bars).fill('.');
      for (let b = 0; b < bars * 4; b++) {
        const group = groups[b % groups.length];
        const L = group.length;
        if (per % L === 0) {
          Array.from(group).forEach((ch, j) => { if (ch !== '.') cells[b * per + (j * per) / L] = ch; });
        } else if (L > per) {
          // 1拍に入りきらない連打（トラップの6連）は、後ろのマスをロールにして同じ数だけ打つ
          for (let k = 0; k < per; k++) cells[b * per + k] = k < 2 * per - L ? 'x' : 'r';
        } else {
          Array.from(group).forEach((ch, j) => { if (ch !== '.') cells[b * per + Math.round((j * per) / L)] = ch; });
        }
      }
      tracks[SOUND_TO_CH[sound]] = cells.join('');
    });
    return normalize({ name: c.name, genre: c.genre, steps, bars, swing: 50, tracks, sound: defaultSound(), classic: id });
  }

  // 1マスが小節の何拍目にあたるか（スウィングは16分の裏を遅らせる）
  function stepBeat(p, k) {
    const per = p.steps / 4;
    let beat = k / per;
    if (p.steps === 16 && k % 2 === 1) beat += (p.swing - 50) / 50 / per;
    return beat;
  }

  // パターンの bar 小節目に鳴る音（beat は拍単位）
  function events(p, bar) {
    if (!p) return [];
    const pb = ((bar || 0) % p.bars + p.bars) % p.bars;
    const list = [];
    IDS.forEach((ch) => {
      for (let k = 0; k < p.steps; k++) {
        const cell = p.tracks[ch][pb * p.steps + k];
        if (cell === '.') continue;
        list.push({ ch, step: pb * p.steps + k, beat: stepBeat(p, k), cell, vel: VELOCITY[cell], roll: cell === 'r' });
      }
    });
    return list.sort((a, b) => a.beat - b.beat || IDS.indexOf(a.ch) - IDS.indexOf(b.ch));
  }

  function hitCount(p) {
    return IDS.reduce((sum, ch) => sum + p.tracks[ch].replace(/\./g, '').length, 0);
  }

  function isEmpty(p) {
    return !p || hitCount(p) === 0;
  }

  function cycleCell(p, ch, i) {
    const out = clone(p);
    const t = out.tracks[ch];
    const next = CELLS[(CELLS.indexOf(t[i]) + 1) % CELLS.length];
    out.tracks[ch] = t.slice(0, i) + next + t.slice(i + 1);
    delete out.classic;
    return out;
  }

  // ---- ジャンルの型 ----
  function template(genre, steps, bars) {
    const g = GENRES[genre] || GENRES.pop;
    const out = {};
    IDS.forEach((ch) => {
      const src = g.tpl[ch] || '0'.repeat(g.steps * (g.bars || 1));
      const srcBars = src.length / g.steps;
      const arr = [];
      for (let i = 0; i < steps * bars; i++) {
        const bar = Math.floor(i / steps) % srcBars;
        const pos = ((i % steps) * g.steps) / steps;
        const j = Math.round(pos);
        const exact = Math.abs(pos - j) < 1e-9;
        const d = j < g.steps ? Number(src[bar * g.steps + j]) : 0;
        arr.push((d / 9) * (exact ? 1 : 0.5));
      }
      out[ch] = arr;
    });
    return out;
  }

  function hitLevel(g, ch, p, i, steps, rng) {
    if (p <= 0.34 && (g.ghost || ['sd', 'ch', 'rs', 'cy']).includes(ch) && rng() < 0.7) return 'o';
    if (g.roll && g.roll[ch] && rng() < g.roll[ch]) return 'r';
    if (p >= 0.85 && (g.accent || []).includes(ch) && rng() < (i % steps === 0 ? 0.7 : 0.35)) return 'X';
    return 'x';
  }

  // ---- コードからの手がかり ----
  // bpm, keyPc, style, mode, tones（各小節のコードの音の数）, dominants（属七系の数）, bassOnsets（ベースが鳴る拍）
  function hintsFromChords(info) {
    const o = info || {};
    const bpm = Number(o.bpm) || 100;
    const tones = o.tones || [];
    const rich = tones.length ? tones.filter((n) => n >= 4).length / tones.length : 0.3;
    const dominant = tones.length ? (o.dominants || 0) / tones.length : 0;
    const styleW = STYLE_GENRES[o.style] || {};
    const weights = {};
    GENRE_IDS.forEach((id) => {
      const g = GENRES[id];
      const fit = (t) => {
        const [lo, hi] = g.bpm;
        return t < lo ? lo - t : t > hi ? t - hi : 0;
      };
      // 倍・半分のテンポでも合うジャンル（170 BPM のコードに 85 BPM のヒップホップなど）は少し下げる
      const dist = Math.min(fit(bpm), fit(bpm * 2) + 14, fit(bpm / 2) + 14);
      let w = Math.exp(-dist / 14);
      w *= styleW[id] || 1;
      if (RICH_GENRES.includes(id)) w *= 1 + rich;
      if (PLAIN_GENRES.includes(id)) w *= 1 + (1 - rich) * 0.6;
      if (DOMINANT_GENRES.includes(id)) w *= 1 + dominant * 1.5;
      if (g.mood && o.mode) w *= (g.mood === 'minor') === (o.mode === 'minor') ? 1.3 : 0.85;
      weights[id] = w;
    });
    return {
      weights,
      bpm,
      keyPc: o.keyPc,
      density: STYLE_DENSITY[o.style] || 1,
      bassOnsets: Array.isArray(o.bassOnsets) ? o.bassOnsets.filter((b) => b >= 0 && b < 4) : [0],
    };
  }

  // コードに合うジャンルほど選ばれやすく（重みを2乗して、合うものをはっきり優先する）
  function genreFromHints(hints, rng) {
    const weights = (hints && hints.weights) || {};
    return weighted(GENRE_IDS.map((id) => [id, weights[id] == null ? 1 : weights[id] * weights[id]]), rng);
  }

  // 👍 した親のジャンルが今のコードにどれだけ合うか（0.15〜1）
  function genreFit(hints, genre) {
    const weights = hints && hints.weights;
    if (!weights) return 1;
    const max = Math.max(...Object.values(weights));
    const w = weights[genre];
    return max > 0 && w != null ? 0.15 + 0.85 * Math.pow(w / max, 2) : 0.15;
  }

  // ドラムから、合うコードの響き（⚙ の Chords）と弾き方を選ぶ
  function hintsFromBeat(p) {
    if (isEmpty(p)) return null;
    const g = GENRES[p.genre] || {};
    const bars = p.bars;
    const hits = (ch, test) => Array.from(p.tracks[ch]).filter((c, i) => c !== '.' && test(i % p.steps)).length / bars;
    const total = hitCount(p) / bars;
    let style;
    if (p.steps === 12) style = p.genre === 'jazz' ? 'quarter' : p.genre === 'reggae' ? 'offbeat' : 'arp3';
    else if (hits('oh', (k) => k % 4 === 2) >= 3) style = 'offbeat';
    else if (hits('bd', (k) => k % 4 !== 0 && k % 2 === 1) + hits('bd', (k) => k === 6 || k === 10 || k === 14) >= 2) style = 'sync';
    else if (hits('ch', (k) => k % 2 === 1) >= 4 || hits('cy', (k) => k % 2 === 1) >= 4) style = 'arp16';
    else if (total <= 8) style = 'pad';
    else style = (g.chords && g.chords.style) || 'eighth';
    return { style, color: (g.chords && g.chords.color) || 'mix', genre: p.genre };
  }

  // 新しいパターンの良し悪し。ジャンルの型にどれだけ近いかを主に見て、ベースとキックのそろい方なども足す
  function score(p, genre, hints) {
    const tpl = template(genre, p.steps, p.bars);
    let ll = 0;
    let count = 0;
    IDS.forEach((ch) => {
      const t = p.tracks[ch];
      for (let i = 0; i < t.length; i++) {
        const q = clamp(tpl[ch][i], 0.04, 0.96);
        // 型にない弱打や合いの手までキックと同じ重さで減点すると、飾りのない候補ばかり残る
        const weight = t[i] === 'o' ? 0.2 : (ch === 'rs' || ch === 'lt') ? 0.35 : 1;
        ll += t[i] !== '.' ? weight * Math.log(q) : Math.log(1 - q);
        count += 1;
      }
    });
    let s = ll / count;
    const per = p.steps / 4;
    const length = p.steps * p.bars;
    const total = hitCount(p);
    if (total > length * 3.2) s -= 0.3;
    if (total < length * 0.5) s -= 0.3;
    const onsets = (hints && hints.bassOnsets) || [];
    if (onsets.length && !(GENRES[genre] || {}).noDownbeat) {
      for (let bar = 0; bar < p.bars; bar++) {
        const kicks = onsets.filter((b) => p.tracks.bd[bar * p.steps + Math.round(b * per) % p.steps] !== '.').length;
        s += 0.15 * kicks / (onsets.length * p.bars);
      }
    }
    return s;
  }

  // ---- 生成 ----
  function tidy(p, genre) {
    const g = GENRES[genre] || {};
    const length = p.steps * p.bars;
    let ch = p.tracks.ch;
    for (let i = 0; i < length; i++) {
      if (p.tracks.oh[i] !== '.' && ch[i] !== '.') ch = ch.slice(0, i) + '.' + ch.slice(i + 1);
    }
    p.tracks.ch = ch;
    if (!g.noDownbeat) {
      for (let b = 0; b < p.bars; b++) {
        const i = b * p.steps;
        if (p.tracks.bd[i] === '.') p.tracks.bd = p.tracks.bd.slice(0, i) + 'x' + p.tracks.bd.slice(i + 1);
      }
    }
    if (isEmpty(p)) p.tracks.bd = 'x' + p.tracks.bd.slice(1);
    return p;
  }

  function fromTemplate(genre, hints, rng) {
    const g = GENRES[genre];
    const steps = g.steps;
    const bars = g.bars || 1;
    const tpl = template(genre, steps, bars);
    const per = steps / 4;
    const density = (hints && hints.density) || 1;
    const onsetSteps = ((hints && hints.bassOnsets) || []).map((b) => Math.round(b * per));
    const tracks = {};
    IDS.forEach((ch) => {
      let t = '';
      for (let i = 0; i < steps * bars; i++) {
        let q = tpl[ch][i];
        if (q < 0.99 && ch !== 'sd' && ch !== 'cp') q *= density;
        if (ch === 'bd' && !g.noDownbeat && onsetSteps.includes(i % steps) && tpl.sd[i] < 0.5) q = Math.max(q, 0.75);
        t += rng() < q ? hitLevel(g, ch, tpl[ch][i], i, steps, rng) : '.';
      }
      tracks[ch] = t;
    });
    const [lo, hi] = g.swing;
    return { genre, steps, bars, swing: Math.round(lo + (hi - lo) * rng()), tracks };
  }

  // 同じジャンルでも、間を空ける・別の周期を重ねる・弱く刻み続ける、を行き来する
  function texture(genre, hints, rng) {
    const soft = ['ballad', 'lofi', 'bossa', 'jazz', 'reggae'].includes(genre);
    const density = (hints && hints.density) || 1;
    return weighted([['space', soft ? 2 : 1], ['weave', 2], ['motor', soft ? 0.5 : 1.5 * density]], rng);
  }

  // 再生中には抽選せず、拍をまたぐ反復や2小節目の返しも通常の編集可能なマスにする
  function phrase(p, feel, rng) {
    const per = p.steps / 4;
    const bars = (p.bars === 2 || rng() < (feel === 'space' ? 0.5 : 0.8)) ? 2 : 1;
    const length = p.steps * bars;
    const t = {};
    IDS.forEach((ch) => { t[ch] = Array.from(p.tracks[ch].repeat(bars / p.bars)); });
    const period = pickOne(p.steps === 16 ? [3, 3, 5] : [2, 4, 5], rng);
    const phase = Math.floor(rng() * period);
    const lead = pickOne(['rs', 'lt'], rng);
    const reply = lead === 'rs' ? 'lt' : 'rs';
    const backbeats = [];
    for (let i = 0; i < length; i++) {
      const main = ['sd', 'cp', 'rs'].find((ch) => t[ch][i] === 'x' || t[ch][i] === 'X');
      if (main) backbeats.push([main, i]);
      const pulse = i % period === phase;
      if (t.oh[i] === '.' && t.ch[i] !== 'r') {
        if (feel === 'motor' && t.cy[i] === '.') {
          t.ch[i] = pulse ? 'X' : i % per === 0 ? 'x' : rng() < 0.85 ? 'o' : '.';
        } else if (t.ch[i] !== '.' && i % per !== 0) {
          if (pulse) t.ch[i] = 'X';
          else if (feel === 'space' && rng() < 0.6) t.ch[i] = '.';
          else t.ch[i] = 'o';
        }
      }
      if (!pulse || main) continue;
      const n = (i - phase) / period;
      if (feel !== 'weave' && n % 2 === 0) continue;
      const ch = n % 3 === 1 ? reply : lead;
      if (ch === 'lt' && t.bd[i] !== '.') continue;
      if (t[ch][i] === '.') t[ch][i] = t.bd[i] !== '.' || n % 3 === 2 ? 'o' : 'x';
      if (feel === 'weave' && t.ch[i] !== 'r') t.ch[i] = '.';
    }

    // 一度だけ複数の音をまとめて立てる。手前を抜くか、ごく小さく先取りする
    if (backbeats.length) {
      const [ch, i] = pickOne(backbeats, rng);
      const before = (i + length - 1) % length;
      t[ch][i] = 'X';
      if (ch !== 'rs' && rng() < 0.6) {
        const layer = ch === 'cp' ? 'sd' : 'cp';
        if (t[layer][i] === '.') t[layer][i] = rng() < 0.5 ? 'o' : 'x';
      }
      if (t.cy.every((c) => c === '.') && rng() < 0.35) t.cy[i] = feel === 'space' ? 'x' : 'o';
      if (feel === 'space') t.ch[before] = '.';
      else if (t[ch][before] === '.' && t.bd[before] === '.') t[ch][before] = 'o';
    }

    // 後半だけの食い込み。キックとタムを重ねず、短い連打の前後にも隙間を残す
    const end = length - (rng() < 0.7 ? 0 : per);
    const pickup = end - 1;
    if (feel === 'space') {
      t.ch[pickup] = '.';
      if (t.bd[pickup] === '.' && t[lead][pickup] === '.' && rng() < 0.5) t[lead][pickup] = 'o';
    } else {
      const fill = pickOne(['sd', 'ch', 'rs'], rng);
      const slot = end - per + (per === 4 && rng() < 0.35 ? 2 : 1);
      if (t[fill][slot] === '.' || fill === 'ch') {
        t[fill][slot] = rng() < 0.55 ? 'r' : 'o';
        if (fill !== 'ch' && t.ch[slot] === 'o') t.ch[slot] = '.';
      }
      if (t.bd[pickup] === '.' && t.lt[pickup] === '.' && t[reply][pickup] === '.') {
        const kick = !GENRES[p.genre].noDownbeat && t.bd[end - 2] === '.' && rng() < 0.4;
        t[kick ? 'bd' : reply][pickup] = 'x';
      }
    }
    const changed = (ch) => t[ch].some((v, i) => i >= p.steps && v !== t[ch][i - p.steps]);
    if (bars === 2 && IDS.some(changed)) p.bars = 2;
    IDS.forEach((ch) => { p.tracks[ch] = t[ch].slice(0, p.steps * p.bars).join(''); });
  }

  // MIDI・Live と同じ発音時刻から、ロールとループの継ぎ目も含めて最短の打間隔を求める
  function kitHints(p, hints) {
    const ms = 60000 / ((hints && hints.bpm) || 100);
    const notes = toNotes(p);
    const gaps = {};
    CHANNELS.forEach(({ id, note }) => {
      const times = notes.filter((n) => n.pitch === note).map((n) => n.start);
      if (!times.length) return;
      times.push(times[0] + p.bars * 4);
      gaps[id] = ms * Math.min(...times.slice(1).map((at, i) => at - times[i]));
    });
    return { keyPc: hints && hints.keyPc, gaps };
  }

  function fresh(genre, hints, rng, feel = texture(genre, hints, rng)) {
    const seeds = Object.keys(CLASSICS).filter((id) => CLASSICS[id].genre === genre);
    let base;
    if (seeds.length && rng() < 0.35) {
      const seed = classic(pickOne(seeds, rng));
      base = mutateTracks(regrid(seed, GENRES[genre].steps, seed.bars), genre, rng, 0.12);
      base.swing = GENRES[genre].swing[0] + Math.round((GENRES[genre].swing[1] - GENRES[genre].swing[0]) * rng());
    } else {
      base = fromTemplate(genre, hints, rng);
    }
    base.name = randomName(rng);
    base.genre = genre;
    phrase(base, feel, rng);
    tidy(base, genre);
    base.sound = Synth.randomKit(genre, rng, kitHints(base, hints));
    return normalize(base);
  }

  function setCell(t, i, c) {
    return t.slice(0, i) + c + t.slice(i + 1);
  }

  function mutateTracks(p, genre, rng, rate) {
    const out = clone(p);
    const g = GENRES[genre] || GENRES.pop;
    const tpl = template(genre, out.steps, out.bars);
    IDS.forEach((ch) => {
      let t = out.tracks[ch];
      for (let i = 0; i < t.length; i++) {
        if (rng() >= rate) continue;
        const q = tpl[ch][i];
        if (t[i] === '.') {
          if (rng() < q * 1.2) t = setCell(t, i, hitLevel(g, ch, q, i, out.steps, rng));
        } else if (rng() < 1 - q) {
          t = setCell(t, i, '.');
        } else {
          t = setCell(t, i, hitLevel(g, ch, q, i, out.steps, rng));
        }
      }
      out.tracks[ch] = t;
    });
    // ときどきハットやパーカッションを1マスずらす
    if (rng() < 0.15) {
      const ch = pickOne(['ch', 'oh', 'rs', 'lt', 'cy'], rng);
      const t = out.tracks[ch];
      out.tracks[ch] = rng() < 0.5 ? t.slice(1) + t[0] : t[t.length - 1] + t.slice(0, -1);
    }
    delete out.classic;
    return out;
  }

  function mutate(p, genre, rng, rate) {
    const out = mutateTracks(p, genre, rng, rate == null ? 0.06 : rate);
    if (out.steps === 16 && rng() < 0.3) out.swing = clamp(out.swing + Math.round((rng() * 2 - 1) * 4), 50, 75);
    IDS.forEach((ch) => {
      if (rng() < 0.2) out.sound[ch] = Synth.mutatePatch(out.sound[ch], ch, rng);
    });
    return tidy(normalize(out), genre);
  }

  // 別のマス目（12/16、1/2小節）に合わせて置き直す。重なったら強い方を残す
  function regrid(p, steps, bars) {
    if (p.steps === steps && p.bars === bars) return clone(p);
    const out = clone(p);
    out.steps = steps;
    out.bars = bars;
    IDS.forEach((ch) => {
      const cells = Array(steps * bars).fill('.');
      for (let b = 0; b < bars; b++) {
        const sb = b % p.bars;
        for (let k = 0; k < p.steps; k++) {
          const c = p.tracks[ch][sb * p.steps + k];
          if (c === '.') continue;
          const j = Math.round((k * steps) / p.steps);
          if (j >= steps) continue;
          if (STRENGTH[c] > STRENGTH[cells[b * steps + j]]) cells[b * steps + j] = c;
        }
      }
      out.tracks[ch] = cells.join('');
    });
    return normalize(out);
  }

  // 2つの親を掛け合わせる。チャンネルごとに（音色ごと）どちらかの親を受け継ぐ。ハットは2本まとめて受け継ぐ
  function cross(a, b, rng) {
    const other = regrid(b, a.steps, a.bars);
    const child = clone(a);
    const groups = [['bd'], ['sd'], ['cp'], ['ch', 'oh'], ['lt'], ['rs'], ['cy']];
    groups.forEach((group) => {
      const r = rng();
      group.forEach((ch) => {
        if (r < 0.4) {
          child.tracks[ch] = other.tracks[ch];
          child.sound[ch] = clone(other.sound[ch]);
        } else if (r < 0.55) {
          const half = a.steps * a.bars / 2;
          child.tracks[ch] = a.tracks[ch].slice(0, half) + other.tracks[ch].slice(half);
        }
      });
    });
    if (a.steps === 16 && b.steps === 16) child.swing = Math.round(rng() < 0.5 ? a.swing : (a.swing + b.swing) / 2);
    const [aw] = a.name.split(' ');
    const bw = b.name.split(' ').slice(-1)[0];
    child.name = rng() < 0.75 ? `${aw} ${bw}` : randomName(rng);
    delete child.classic;
    return child;
  }

  // 👍 で選ばれた親から子を作る。ジャンルを決めているときはその型に近い子を選ぶ
  function breed(a, b, opts) {
    const o = opts || {};
    const rng = o.random || Math.random;
    const genre = o.genre && GENRES[o.genre] ? o.genre : (a.genre || b.genre || 'pop');
    const g = GENRES[genre];
    const bars = Math.max(a.bars, b.bars, g.bars || 1);
    const first = regrid(a, o.genre && GENRES[o.genre] ? g.steps : a.steps, bars);
    let best = null;
    let bestScore = -Infinity;
    for (let n = 0; n < 6; n++) {
      const child = mutate(cross(first, b, rng), genre, rng, 0.05);
      child.genre = genre;
      const s = score(child, genre, o.hints) + (o.genre ? 0 : 0.5) * (rng() - 0.5) * 0.4;
      if (s > bestScore) {
        best = child;
        bestScore = s;
      }
    }
    return best;
  }

  function pickParent(pool, rng, not, hints) {
    const list = (pool || []).filter((e) => e.pattern && e.pattern !== not);
    if (!list.length) return null;
    return weighted(list.map((e) => [e.pattern, Math.max(1, e.likes || 1) * genreFit(hints, e.pattern.genre)]), rng);
  }

  // 🎲: 👍 した親がいれば半分は子孫を、残りはジャンルの型から作る（候補を数個作って良いものを選ぶ）
  function suggest(opts) {
    const o = opts || {};
    const rng = o.random || Math.random;
    const pool = (o.pool || []).filter((e) => e && e.pattern);
    const chosen = o.genre && GENRES[o.genre] ? o.genre : null;
    const hints = chosen ? null : o.hints;
    // 👍 した親がコードに合わないジャンルばかりなら、子孫より型から作るほうを多めにする
    const fitBest = pool.length ? Math.max(...pool.map((e) => genreFit(hints, e.pattern.genre))) : 0;
    if (pool.length && rng() < 0.5 * fitBest) {
      const a = pickParent(pool, rng, null, hints);
      const b = pickParent(pool, rng, a, hints) || fresh(chosen || a.genre || genreFromHints(o.hints, rng), o.hints, rng);
      return breed(a, b, { genre: chosen, hints: o.hints, random: rng });
    }
    const genre = chosen || genreFromHints(o.hints, rng);
    // 候補同士の採点で、打数の少ないタイプだけに偏らないようにする
    const feel = texture(genre, o.hints, rng);
    let best = null;
    let bestScore = -Infinity;
    for (let n = 0; n < 5; n++) {
      const candidate = fresh(genre, o.hints, rng, feel);
      const s = score(candidate, genre, o.hints) + (rng() - 0.5) * 0.1;
      if (s > bestScore) {
        best = candidate;
        bestScore = s;
      }
    }
    return best;
  }

  // 👍: 今のパターンを親として数え、その子を返す。もう一方の親は 👍 の多いものほど選ばれやすい
  function evolve(current, opts) {
    const o = opts || {};
    const rng = o.random || Math.random;
    const pool = (o.pool || []).filter((e) => e && e.pattern);
    const key = encode(current);
    const others = pool.filter((e) => encode(e.pattern) !== key);
    const chosen = o.genre && GENRES[o.genre] ? o.genre : null;
    const partner = others.length && rng() < 0.7
      ? pickParent(others, rng, null, chosen ? null : o.hints)
      : fresh(chosen || current.genre || genreFromHints(o.hints, rng), o.hints, rng);
    return breed(current, partner, { genre: chosen || current.genre, hints: o.hints, random: rng });
  }

  // 👍 の記録（同じパターンなら回数を増やす）。古くて 👍 の少ないものから消す
  function addLike(pool, p, max) {
    const key = encode(p);
    const list = (pool || []).slice();
    const found = list.find((e) => e.code === key);
    if (found) {
      found.likes = (found.likes || 1) + 1;
      found.at = Date.now();
    } else {
      list.unshift({ code: key, likes: 1, at: Date.now() });
    }
    const limit = max || 60;
    while (list.length > limit) {
      let worst = 0;
      list.forEach((e, i) => {
        const w = list[worst];
        if ((e.likes || 1) < (w.likes || 1) || ((e.likes || 1) === (w.likes || 1) && e.at < w.at)) worst = i;
      });
      list.splice(worst, 1);
    }
    return list;
  }

  // ---- 保存・共有 ----
  function encode(p) {
    const tracks = IDS.map((ch) => p.tracks[ch].replace(/\./g, '-')).join('_');
    const sound = IDS.map((ch) => Synth.encodePatch(p.sound[ch])).join('_');
    return ['1', p.name, p.genre || '', p.steps, p.bars, p.swing, tracks, sound].join('~');
  }

  function decode(text) {
    if (typeof text !== 'string') return null;
    const parts = text.split('~');
    if (parts.length !== 8 || parts[0] !== '1') return null;
    const [, name, genre, steps, bars, swing, tracks, sound] = parts;
    const s = Number(steps);
    const b = Number(bars);
    if (![12, 16].includes(s) || ![1, 2].includes(b)) return null;
    const t = tracks.split('_');
    const snd = sound.split('_');
    if (t.length !== IDS.length || snd.length !== IDS.length) return null;
    const out = { name, genre, steps: s, bars: b, swing: Number(swing), tracks: {}, sound: {} };
    for (let i = 0; i < IDS.length; i++) {
      if (!new RegExp(`^[-oxXr]{${s * b}}$`).test(t[i])) return null;
      const patch = Synth.decodePatch(snd[i]);
      if (!patch) return null;
      out.tracks[IDS[i]] = t[i].replace(/-/g, '.');
      out.sound[IDS[i]] = patch;
    }
    return normalize(out);
  }

  // ---- 書き出し ----
  function ruler(p) {
    const per = p.steps / 4;
    const bar = Array.from({ length: p.steps }, (_, k) => (k % per === 0 ? String(k / per + 1) : '.')).join(' ');
    return Array(p.bars).fill(bar).join(' | ');
  }

  // ステップ表（テキスト）。鳴らないチャンネルは省く
  function toText(p, opts) {
    const o = opts || {};
    const genre = GENRES[p.genre] ? GENRES[p.genre].name : 'Custom';
    const head = [p.name];
    if (genre !== p.name) head.push(genre);
    head.push(`${o.bpm || 100} BPM`);
    if (p.steps === 16 && p.swing > 50) head.push(`Swing ${p.swing}%`);
    if (p.steps === 12) head.push('Triplet grid');
    if (p.bars === 2) head.push('2 bars');
    const rows = CHANNELS.filter((c) => p.tracks[c.id].replace(/\./g, '') !== '').map((c) => {
      const cells = [];
      for (let b = 0; b < p.bars; b++) cells.push(Array.from(p.tracks[c.id].slice(b * p.steps, (b + 1) * p.steps)).join(' '));
      return `${c.label} ${String(c.note).padStart(2)}  ${cells.join(' | ')}`;
    });
    return [
      head.join(' · '),
      `       ${ruler(p)}`,
      ...rows,
      'x hit · X accent · o ghost · r roll · numbers = GM drum notes',
    ].join('\n');
  }

  function vlq(n) {
    const bytes = [n & 0x7f];
    let v = n >> 7;
    while (v > 0) {
      bytes.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    return bytes;
  }

  // ループ（opts.bars 小節。パターンより短くはしない）で鳴る音を GM ドラムのノートで返す。
  // ppq を渡すと位置と長さをその分解能のティックに丸める（MIDI 書き出し用）。渡さなければ拍単位のまま
  function toNotes(p, opts) {
    const o = opts || {};
    const unit = o.ppq || 1;
    const snap = o.ppq ? Math.round : (v) => v;
    const totalBars = Math.max(p.bars, Number(o.bars) || p.bars);
    const loopEnd = totalBars * unit * 4;
    const stepLen = (unit * 4) / p.steps;
    const notes = [];
    // スイングしたロールの2打目がループの終わりを越えるときは入れず、音の長さもループ内に収める
    const add = (start, pitch, vel, dur) => {
      if (start < loopEnd) notes.push({ pitch, start, dur: Math.min(dur, loopEnd - start), vel });
    };
    for (let bar = 0; bar < totalBars; bar++) {
      events(p, bar).forEach((e) => {
        const ch = CHANNELS.find((c) => c.id === e.ch);
        const k = e.step % p.steps;
        const start = bar * unit * 4 + snap(stepBeat(p, k) * unit);
        const vel = MIDI_VELOCITY[e.cell];
        if (e.roll) {
          const half = snap(stepLen / 2);
          add(start, ch.note, vel, snap(half / 2));
          add(start + half, ch.note, Math.round(vel * 0.8), snap(half / 2));
        } else {
          add(start, ch.note, vel, snap(stepLen / 2));
        }
      });
    }
    return notes;
  }

  // Standard MIDI File（形式0、10ch）。loopBars 小節ぶん並べる
  function toMidi(p, opts) {
    const o = opts || {};
    const ppq = 480;
    const bpm = clamp(Number(o.bpm) || 100, 20, 300);
    const totalBars = Math.max(p.bars, Number(o.bars) || p.bars);
    const loopEnd = totalBars * ppq * 4;
    const notes = toNotes(p, { bars: totalBars, ppq }).map((n) => [n.start, n.pitch, n.vel, n.dur]);
    const msgs = [];
    notes.forEach(([tick, note, vel, len]) => {
      msgs.push([tick, 1, [0x99, note, vel]]);
      msgs.push([tick + len, 0, [0x89, note, 0]]);
    });
    msgs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const name = Array.from(new TextEncoder().encode(p.name));
    const tempo = Math.round(60000000 / bpm);
    const track = [
      0, 0xff, 0x03, ...vlq(name.length), ...name,
      0, 0xff, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff,
      0, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08,
    ];
    let last = 0;
    msgs.forEach(([tick, , bytes]) => {
      track.push(...vlq(tick - last), ...bytes);
      last = tick;
    });
    track.push(...vlq(loopEnd - last), 0xff, 0x2f, 0x00);
    const len = track.length;
    return new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff,
      0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff,
      ...track,
    ]);
  }

  // 2つのパターンの近さ（0〜1）。拍の位置をそろえて、音ごとに鳴る位置の重なりを比べる
  const SIM_WEIGHT = { bd: 3, sd: 2.5, cp: 1.5, ch: 1, oh: 1, lt: 0.8, rs: 0.8, cy: 0.8 };
  function similarity(a, b) {
    if (!a || !b) return 0;
    const bars = Math.max(a.bars, b.bars);
    const onsets = (p, ch) => {
      const set = new Set();
      const t = p.tracks[ch];
      for (let bar = 0; bar < bars; bar++) {
        for (let k = 0; k < p.steps; k++) {
          if (t[(bar % p.bars) * p.steps + k] !== '.') set.add(bar * 48 + (k * 48) / p.steps);
        }
      }
      return set;
    };
    let sum = 0;
    let total = 0;
    IDS.forEach((ch) => {
      const x = onsets(a, ch);
      const y = onsets(b, ch);
      if (!x.size && !y.size) return;
      let both = 0;
      x.forEach((v) => { if (y.has(v)) both += 1; });
      sum += SIM_WEIGHT[ch] * (both / (x.size + y.size - both));
      total += SIM_WEIGHT[ch];
    });
    return 0.8 * (total ? sum / total : 1) + 0.2 * (a.genre === b.genre ? 1 : 0);
  }

  // 鳴る・鳴らないが入れ替わった量（a のマス目にそろえて数える）。キック・スネア・クラップは重く、ゴーストは軽く数える
  const MOVE_WEIGHT = { bd: 1.5, sd: 1.5, cp: 1.5, ch: 1, oh: 1, lt: 1, rs: 1, cy: 1 };
  function changes(a, b) {
    const bars = Math.max(a.bars, b.bars);
    const other = regrid(b, a.steps, bars);
    let n = 0;
    IDS.forEach((ch) => {
      const x = a.tracks[ch].repeat(bars / a.bars);
      const y = other.tracks[ch];
      for (let i = 0; i < x.length; i++) {
        if ((x[i] === '.') !== (y[i] === '.')) n += MOVE_WEIGHT[ch] * (x[i] === 'o' || y[i] === 'o' ? 0.5 : 1);
      }
    });
    // 1小節の親なら、子の2小節目の変化も含めて1小節あたりで比べる
    return n * a.bars / bars;
  }

  // 👍: 今の感じを残した、はっきり違う子。同じジャンルのまま、鳴る位置の半分近く（最低5マス分）を変える。
  // もう一方の親は、👍 したものか、同じジャンル・同じ系統のジャンルの新しいパターンから選ぶ
  function near(current, opts) {
    const o = opts || {};
    const rng = o.random || Math.random;
    const genre = o.genre && GENRES[o.genre] ? o.genre : GENRES[current.genre] ? current.genre : 'pop';
    const g = GENRES[genre];
    const base = regrid(current, g.steps, Math.max(current.bars, g.bars || 1));
    const kin = GENRE_IDS.filter((id) => FAMILY[id] === FAMILY[genre]);
    const key = encode(current);
    const pool = (o.pool || []).filter((e) => e && e.pattern && encode(e.pattern) !== key);
    const need = Math.max(5, hitCount(current) * 0.45);
    let best = null;
    let bestValue = -Infinity;
    // 足りないときに備えて、いちばん変わった子も残す
    let most = null;
    let mostChanged = -1;
    for (let n = 0; n < 12; n++) {
      const r = rng();
      const partner = pool.length && r < 0.3
        ? pickParent(pool, rng, null, o.hints)
        : fresh(r < 0.65 ? genre : pickOne(kin, rng), o.hints, rng);
      const child = mutate(cross(base, partner, rng), genre, rng, 0.06);
      child.genre = genre;
      const changed = changes(current, child);
      if (changed > mostChanged) {
        most = child;
        mostChanged = changed;
      }
      if (changed < need) continue;
      const v = score(child, genre, o.hints) - 1.5 * Math.abs(similarity(current, child) - 0.6) + (rng() - 0.5) * 0.1;
      if (v > bestValue) {
        best = child;
        bestValue = v;
      }
    }
    if (best) return best;
    // 足りないときは、いちばん変わった子をさらに少し崩す
    for (let n = 0; n < 4 && mostChanged < need; n++) {
      const more = mutate(most, genre, rng, 0.12 + n * 0.06);
      more.name = most.name;
      const changed = changes(current, more);
      if (changed > mostChanged) {
        most = more;
        mostChanged = changed;
      }
    }
    // それでも足りなければ（型の決まったジャンル）、型の中で鳴っても鳴らなくてもよいマスを入れ替える
    return mostChanged < need ? nudge(most, genre, need, current, rng) : most;
  }

  // current と同じ鳴り方のマスのうち、型で出やすさが半々に近いところから、変化が need に届くまで入れ替える（1拍目のキックは残す）
  function nudge(p, genre, need, current, rng) {
    const out = clone(p);
    const g = GENRES[genre] || GENRES.pop;
    const tpl = template(genre, out.steps, out.bars);
    const before = regrid(current, out.steps, out.bars);
    const spots = [];
    IDS.forEach((ch) => {
      const t = out.tracks[ch];
      for (let i = 0; i < t.length; i++) {
        if (ch === 'bd' && i % out.steps === 0) continue;
        if ((t[i] === '.') !== (before.tracks[ch][i] === '.')) continue;
        const q = tpl[ch][i];
        spots.push([[ch, i], 0.05 + (t[i] === '.' ? q : 1 - q)]);
      }
    });
    while (spots.length && changes(current, out) < need) {
      const spot = weighted(spots, rng);
      spots.splice(spots.findIndex((s) => s[0] === spot), 1);
      const [ch, i] = spot;
      if (ch === 'ch' && out.tracks.oh[i] !== '.') continue;
      if (ch === 'oh' && out.tracks.ch[i] !== '.') continue;
      const t = out.tracks[ch];
      out.tracks[ch] = setCell(t, i, t[i] === '.' ? hitLevel(g, ch, Math.max(tpl[ch][i], 0.3), i, out.steps, rng) : '.');
    }
    delete out.classic;
    return tidy(normalize(out), genre);
  }

  // 👎: 違う系統へ跳ぶ。ジャンルを決めていなければ別のまとまりのジャンルへ、決めていればその中で今と一番違う形へ
  function jump(current, opts) {
    const o = opts || {};
    const rng = o.random || Math.random;
    let genre = o.genre && GENRES[o.genre] ? o.genre : null;
    if (!genre) {
      const from = current && GENRES[current.genre] ? current.genre : null;
      const weights = (o.hints && o.hints.weights) || {};
      genre = weighted(GENRE_IDS.filter((id) => id !== from).map((id) => {
        const w = weights[id] == null ? 1 : weights[id];
        return [id, w * (from && FAMILY[id] === FAMILY[from] ? 0.1 : 1)];
      }), rng);
    }
    // ジャンルが今と同じ（⚙ で決めている）ときは、別の系統のジャンルの形を掛け合わせて大きく崩し、今からいちばん遠いものを選ぶ
    const same = current && current.genre === genre;
    const others = GENRE_IDS.filter((id) => FAMILY[id] !== FAMILY[genre]);
    let best = null;
    let bestValue = -Infinity;
    for (let n = 0; n < (same ? 16 : 8); n++) {
      let candidate = fresh(genre, o.hints, rng);
      if (same) candidate = mutate(cross(candidate, fresh(pickOne(others, rng), null, rng), rng), genre, rng, 0.12);
      const v = score(candidate, genre, o.hints) - (same ? 4 : 2) * (current ? similarity(current, candidate) : 0) + (rng() - 0.5) * 0.1;
      if (v > bestValue) {
        best = candidate;
        bestValue = v;
      }
    }
    // 型の決まったジャンルは作り直しても形が似るので、👍 の倍近く（鳴る位置の8割・最低8マス分）を入れ替える
    const far = same ? Math.max(8, hitCount(current) * 0.8) : 0;
    return same && changes(current, best) < far ? nudge(best, genre, far, current, rng) : best;
  }

  // 👍・👎 の積み重ね（ジャンルごとの点数 -5〜5）で、ジャンルの選ばれやすさを変える
  function withTaste(hints, taste) {
    if (!hints || !hints.weights || !taste) return hints;
    const weights = {};
    Object.keys(hints.weights).forEach((id) => {
      const s = Object.hasOwn(taste, id) ? Number(taste[id]) || 0 : 0;
      weights[id] = hints.weights[id] * Math.exp(0.5 * clamp(s, -5, 5));
    });
    return Object.assign({}, hints, { weights });
  }

  // コード画面の D キーで、コードに合いやすい定番リズムを選ぶ
  function pickClassic(hints, rng, exclude) {
    const ids = Object.keys(CLASSICS).filter((id) => !(exclude || []).includes(id));
    return weighted(ids.map((id) => [id, genreFit(hints, CLASSICS[id].genre)]), rng || Math.random);
  }

  const api = {
    CHANNELS, IDS, CELLS, VELOCITY, CLASSICS, GENRES, GENRE_IDS,
    classic, normalize, events, stepBeat, hitCount, isEmpty, cycleCell, template,
    hintsFromChords, hintsFromBeat, genreFromHints, score, fresh, mutate, regrid, cross, breed, suggest, evolve, addLike,
    similarity, changes, near, jump, withTaste, FAMILY,
    encode, decode, toText, toNotes, toMidi, pickClassic, randomName,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.RhythmBox = api;
})(typeof window !== 'undefined' ? window : globalThis);

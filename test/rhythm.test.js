const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const R = require('../js/rhythm.js');
const S = require('../js/drumsynth.js');

const top = (hints, n) => Object.keys(hints.weights).sort((a, b) => hints.weights[b] - hints.weights[a]).slice(0, n);

function valid(p, genre) {
  const g = R.GENRES[genre];
  assert.equal(p.genre, genre);
  assert.equal(p.steps, g.steps, genre);
  assert.match(p.name, /^[A-Za-z0-9 '&-]+$/);
  R.IDS.forEach((ch) => assert.match(p.tracks[ch], new RegExp(`^[.xXor]{${p.steps * p.bars}}$`), `${genre} ${ch}`));
  assert.ok(Array.from(p.tracks.oh).every((c, i) => c === '.' || p.tracks.ch[i] === '.'), 'open and closed hats alternate');
  if (!g.noDownbeat) assert.notEqual(p.tracks.bd[0], '.', `${genre} starts on the kick`);
  assert.ok(!R.isEmpty(p));
  assert.deepEqual(R.decode(R.encode(p)), R.normalize(JSON.parse(JSON.stringify(p))), genre);
}

test('ジャンルを決めた 🎲 と 👍 の子は、そのジャンルの枠で読み書きできるパターンになる', () => {
  const rng = S.mulberry32(11);
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const listed = Array.from(html.match(/<select id="genre"[^>]*>([\s\S]*?)<\/select>/)[1].matchAll(/value="(\w+)"/g), (m) => m[1]);
  assert.deepEqual(listed, ['auto'].concat(R.GENRE_IDS));
  R.GENRE_IDS.forEach((genre) => {
    const p = R.suggest({ genre, random: rng });
    valid(p, genre);
    const child = R.evolve(p, { genre, pool: [{ likes: 2, pattern: R.suggest({ genre: 'pop', random: rng }) }], random: rng });
    valid(child, genre);
  });
});

test('同じジャンルの 🎲 でも、余白のあるビートと、細かい強弱に単発の音を重ねるビートが出る', () => {
  const random = S.mulberry32(321);
  const patterns = Array.from({ length: 48 }, () => R.suggest({ genre: 'boombap', random }));
  const hits = (row) => row.replace(/\./g, '').length;
  assert.ok(patterns.some((p) => {
    const rows = Object.values(p.tracks);
    const rests = Array.from(p.tracks.bd).filter((_, i) => rows.every((t) => t[i] === '.'));
    return rests.length >= p.steps * p.bars / 3 && !rows.join('').includes('r');
  }));
  assert.ok(patterns.some((p) => {
    const rows = Object.values(p.tracks);
    return rows.some((t) => hits(t) >= t.length * 0.75 && t.includes('o') && t.includes('X'))
      && rows.some((t) => hits(t) === 1);
  }));

  const phrase = patterns.find((p) => p.bars === 2 && Object.values(p.tracks).join('').includes('r'));
  assert.ok(phrase);
  const saved = R.decode(R.encode(phrase));
  assert.notDeepEqual(R.events(saved, 0).map((e) => [e.ch, e.beat, e.cell]), R.events(saved, 1).map((e) => [e.ch, e.beat, e.cell]));
  const notes = R.toNotes(saved, { bars: 4 }).map((n) => [Math.round(n.start * 480), n.pitch, n.vel]);
  const midi = readMidi(R.toMidi(saved, { bars: 4 })).notes.map((n) => [n.tick, n.note, n.vel]);
  assert.deepEqual(notes.sort((a, b) => a[0] - b[0]), midi);
});

test('2小節目だけの変化も親子の距離に含め、👍 と掛け合わせで後半を切り捨てない', () => {
  const parent = R.classic('hiphop');
  const two = R.cycleCell(R.regrid(parent, 16, 2), 'rs', 23);
  assert.ok(R.changes(parent, two) > 0);
  const opts = { random: S.mulberry32(45), genre: 'boombap' };
  for (const child of [R.near(two, opts), R.breed(parent, two, opts)]) {
    valid(child, opts.genre);
    assert.equal(child.bars, 2);
  }
});

test('👍 の子は、まったく新しいパターンより親に似ている', () => {
  const rng = S.mulberry32(5);
  const similarity = (a, b) => {
    let same = 0;
    let total = 0;
    R.IDS.forEach((ch) => {
      for (let i = 0; i < a.tracks[ch].length; i++) {
        if (a.tracks[ch][i] === '.' && b.tracks[ch][i] === '.') continue;
        total += 1;
        if (a.tracks[ch][i] === b.tracks[ch][i]) same += 1;
      }
    });
    return same / total;
  };
  let child = 0;
  let stranger = 0;
  for (let n = 0; n < 30; n++) {
    const parent = R.suggest({ genre: 'house', random: rng });
    child += similarity(parent, R.evolve(parent, { random: rng }));
    stranger += similarity(parent, R.suggest({ genre: 'house', random: rng }));
  }
  assert.ok(child > stranger + 0.05, `${child / 30} vs ${stranger / 30}`);

  let pool = [];
  const p = R.classic('funk');
  pool = R.addLike(pool, p);
  pool = R.addLike(pool, p);
  assert.deepEqual(pool.map((e) => e.likes), [2]);
  for (let n = 0; n < 5; n++) pool = R.addLike(pool, R.suggest({ genre: 'pop', random: rng }), 3);
  assert.equal(pool.length, 3);
  assert.ok(pool.some((e) => e.code === R.encode(p)), 'the most liked parent is kept');
});

test('👍 は今に近い子、👎 は別の系統へ跳ぶ。どちらも好みの点数でジャンルを寄せる', () => {
  const rng = S.mulberry32(9);
  const hip = R.classic('hiphop');
  assert.equal(R.similarity(hip, hip), 1);
  assert.ok(R.similarity(hip, R.classic('four')) < 0.6);

  const hints = R.hintsFromChords({ bpm: 92, style: 'quarter', mode: 'major', tones: [3, 3, 3, 3], bassOnsets: [0, 2] });
  let near = 0;
  let jump = 0;
  let otherFamily = 0;
  for (let n = 0; n < 40; n++) {
    const parent = R.suggest({ genre: 'boombap', random: rng });
    const child = R.near(parent, { hints, random: rng });
    assert.equal(child.genre, 'boombap');
    assert.ok(R.changes(parent, child) >= Math.max(5, R.hitCount(parent) * 0.45), 'a 👍 child moves almost half of the hits');
    near += R.similarity(parent, child);
    const far = R.jump(parent, { hints, random: rng });
    assert.notEqual(far.genre, 'boombap');
    if (R.FAMILY[far.genre] !== R.FAMILY.boombap) otherFamily += 1;
    jump += R.similarity(parent, far);
  }
  assert.ok(near / 40 > jump / 40 + 0.25, `${near / 40} vs ${jump / 40}`);
  assert.ok(otherFamily >= 32, `${otherFamily}/40 jumps leave the hip-hop family`);
  // キック・スネアの入れ替えは重く、ゴーストは軽く数える
  const kick = R.decode(R.encode(hip));
  const i = kick.tracks.bd.search(/[^.o]/);
  kick.tracks.bd = kick.tracks.bd.slice(0, i) + '.' + kick.tracks.bd.slice(i + 1);
  assert.equal(R.changes(hip, kick), 1.5);

  // ジャンルを決めているときの 👎 は、そのジャンルのまま 👍 より遠くへ（型の決まったジャンルでも）
  ['house', 'reggaeton', 'disco'].forEach((genre) => {
    let nearSum = 0;
    let farSum = 0;
    for (let n = 0; n < 10; n++) {
      const parent = R.suggest({ genre, random: rng });
      const far = R.jump(parent, { genre, random: rng });
      valid(far, genre);
      nearSum += R.similarity(parent, R.near(parent, { genre, random: rng }));
      farSum += R.similarity(parent, far);
    }
    assert.ok(farSum < nearSum - 1, `${genre}: 👎 ${farSum / 10} vs 👍 ${nearSum / 10}`);
  });

  const liked = R.withTaste(hints, { jazz: 5, trap: -5, constructor: 3 });
  assert.ok(liked.weights.jazz > hints.weights.jazz * 10);
  assert.ok(liked.weights.trap < hints.weights.trap / 10);
  assert.equal(liked.weights.pop, hints.weights.pop);
  assert.equal(R.withTaste(null, { jazz: 5 }), null);
});

test('コードからドラムへ: テンポ・弾き方・響き・ベースの位置がジャンルとキックに効く', () => {
  assert.equal(top(R.hintsFromChords({ bpm: 172, style: 'eighth' }), 1)[0], 'dnb');
  assert.equal(top(R.hintsFromChords({ bpm: 128, style: 'offbeat' }), 1)[0], 'house');
  assert.ok(top(R.hintsFromChords({ bpm: 120, style: 'arp3' }), 2).includes('shuffle'));
  assert.equal(top(R.hintsFromChords({ bpm: 140, style: 'quarter', tones: [4, 4, 4, 4], dominants: 2 }), 1)[0], 'jazz');

  const kicksOn = (onsets, steer) => {
    const rng = S.mulberry32(3);
    let hits = 0;
    for (let n = 0; n < 40; n++) {
      const p = R.suggest({ genre: 'funk', hints: R.hintsFromChords({ bpm: 100, style: 'sync', bassOnsets: steer ? onsets : [] }), random: rng });
      hits += onsets.filter((b) => p.tracks.bd[Math.round(b * 4)] !== '.').length;
    }
    return hits / (40 * onsets.length);
  };
  assert.ok(kicksOn([1.5, 2.5], true) > kicksOn([1.5, 2.5], false) + 0.1);

  // 👍 した親が別ジャンル（ポップ）ばかりでも、コードに合うジャンルがいちばん多く出る
  const rng = S.mulberry32(8);
  const pops = [1, 2, 3].map(() => ({ likes: 2, pattern: R.suggest({ genre: 'pop', random: rng }) }));
  const hints = R.hintsFromChords({ bpm: 140, style: 'arp16', mode: 'minor', tones: [3, 3, 3, 3] });
  const counts = {};
  for (let n = 0; n < 100; n++) {
    const genre = R.suggest({ hints, pool: pops, random: rng }).genre;
    counts[genre] = (counts[genre] || 0) + 1;
  }
  assert.ok(counts.techno >= 40, JSON.stringify(counts));
  assert.ok(counts.pop < 30, JSON.stringify(counts));
});

test('ドラムからコードへ: 3連・裏の開いたハット・シンコペーション・ジャンルから弾き方と響きを選ぶ', () => {
  const fit = (id) => R.hintsFromBeat(R.classic(id));
  assert.deepEqual(fit('jazz'), { style: 'quarter', color: 'rich', genre: 'jazz' });
  assert.equal(fit('shuffle').style, 'arp3');
  assert.equal(fit('disco').style, 'offbeat');
  assert.equal(fit('funk').style, 'sync');
  assert.equal(fit('trap').color, 'triad');
  assert.equal(R.hintsFromBeat(null), null);
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const styles = Array.from(html.match(/<select id="style"[^>]*>([\s\S]*?)<\/select>/)[1].matchAll(/value="(\w+)"/g), (m) => m[1]);
  const rng = S.mulberry32(9);
  Object.keys(R.CLASSICS).map(R.classic)
    .concat(R.GENRE_IDS.map((genre) => R.suggest({ genre, random: rng })))
    .forEach((p) => assert.ok(styles.includes(R.hintsFromBeat(p).style), p.name));
});

function readMidi(bytes) {
  const b = Buffer.from(bytes);
  assert.equal(b.toString('latin1', 0, 4), 'MThd');
  assert.deepEqual([b.readUInt32BE(4), b.readUInt16BE(8), b.readUInt16BE(10)], [6, 0, 1]);
  const ppq = b.readUInt16BE(12);
  assert.equal(b.toString('latin1', 14, 18), 'MTrk');
  const end = 22 + b.readUInt32BE(18);
  assert.equal(end, b.length);
  let i = 22;
  let tick = 0;
  const notes = [];
  const meta = {};
  const vlq = () => {
    let v = 0;
    let c;
    do {
      c = b[i++];
      v = (v << 7) | (c & 0x7f);
    } while (c & 0x80);
    return v;
  };
  while (i < end) {
    tick += vlq();
    const status = b[i++];
    if (status === 0xff) {
      const type = b[i++];
      const len = vlq();
      meta[type] = b.subarray(i, i + len);
      i += len;
      if (type === 0x2f) meta.end = tick;
    } else {
      const [note, vel] = [b[i++], b[i++]];
      if (status === 0x99 && vel > 0) notes.push({ tick, note, vel });
      else assert.equal(status, 0x89);
    }
  }
  return { ppq, notes, meta };
}

test('MIDI は10chのドラム譜で、テンポ・スイング・ロール・ループ小節数を書き込む', () => {
  const p = R.normalize({
    name: 'Test', genre: 'funk', steps: 16, bars: 1, swing: 60,
    tracks: { bd: 'X.......x.......', sd: '....x.......o...', ch: '.x..............', oh: '..............r.' },
  });
  const { ppq, notes, meta } = readMidi(R.toMidi(p, { bpm: 90, bars: 2 }));
  assert.equal(ppq, 480);
  assert.equal(meta[0x51].readUIntBE(0, 3), Math.round(60000000 / 90));
  assert.equal(meta[0x03].toString(), 'Test');
  assert.equal(meta.end, 2 * 4 * 480);
  const bar = notes.filter((n) => n.tick < 4 * 480);
  assert.deepEqual(bar.map((n) => [n.tick, n.note, n.vel]), [
    [0, 36, 127],
    [120 + Math.round(0.2 * 120), 42, 96],
    [480, 38, 96],
    [960, 36, 96],
    [1440, 38, 48],
    [1680, 46, 96],
    [1740, 46, 77],
  ]);
  assert.equal(notes.length, bar.length * 2);

  const bossa = readMidi(R.toMidi(R.classic('bossa'), { bpm: 120, bars: 1 }));
  assert.equal(bossa.meta.end, 2 * 4 * 480, 'a 2-bar pattern is never cut in half');

  // 最後のステップのスイングしたロールも、ループの長さからはみ出さない
  [70, 75].forEach((swing) => {
    const tail = R.normalize({ name: 'Tail', steps: 16, bars: 1, swing, tracks: { ch: '...............r' } });
    const midi = readMidi(R.toMidi(tail, { bpm: 100, bars: 4 }));
    assert.equal(midi.meta.end, 4 * 4 * 480, `swing ${swing}`);
    assert.ok(midi.notes.every((n) => n.tick < 4 * 4 * 480));
  });
});

test('Live へ送るドラムの音は、拍単位で MIDI 書き出しと同じ位置・強さ（スイング・ロール込み）', () => {
  const p = R.normalize({
    name: 'Test', genre: 'funk', steps: 16, bars: 1, swing: 60,
    tracks: { bd: 'X.......x.......', ch: '.x..............', oh: '..............r.' },
  });
  const notes = R.toNotes(p, { bars: 2 });
  assert.deepEqual(notes.filter((n) => n.start < 4).map((n) => [n.start, n.pitch, n.vel, n.dur]), [
    [0, 36, 127, 0.125],
    [0.3, 42, 96, 0.125],
    [2, 36, 96, 0.125],
    [3.5, 46, 96, 0.0625],
    [3.625, 46, 77, 0.0625],
  ]);
  assert.equal(notes.length, 10);
  const ticks = readMidi(R.toMidi(p, { bars: 2 })).notes;
  assert.deepEqual(notes.map((n) => [Math.round(n.start * 480), n.pitch, n.vel]), ticks.map((n) => [n.tick, n.note, n.vel]));
});

test('ステップ表は空のパートを省き、小節線と凡例をつける', () => {
  const text = R.toText(R.classic('shuffle'), { bpm: 70 });
  const lines = text.split('\n');
  assert.equal(lines[0], 'Shuffle · 70 BPM · Triplet grid');
  assert.equal(lines[1], '       1 . . 2 . . 3 . . 4 . .');
  assert.ok(lines.some((line) => line.startsWith('CH 42  x . x x . x')));
  assert.ok(!text.includes('LT 45'));
  assert.match(lines[lines.length - 1], /^x hit · X accent/);
  const swung = R.toText(R.decode(R.encode(Object.assign(R.classic('eight'), { name: 'Swung', swing: 62 }))), { bpm: 100 });
  assert.match(swung, /^Swung · Pop · 100 BPM · Swing 62%/);
});

test('URL用の文字列は壊れた入力を受け付けない', () => {
  const code = R.encode(R.classic('trap'));
  assert.ok(R.decode(code));
  [null, '', 'nope', code.replace(/^1~/, '2~'), code.replace(/~16~/, '~15~'), code.replace(/_[^_~]+~/, '_zz~'), code.slice(0, -3)]
    .forEach((bad) => assert.equal(R.decode(bad), null, String(bad).slice(0, 20)));

  // Object の既定のプロパティ名をジャンルや定番として受け付けない（👍 や 🎲 が壊れないように）
  const rng = S.mulberry32(4);
  ['constructor', 'toString', '__proto__'].forEach((name) => {
    const p = R.decode(code.replace('~trap~', `~${name}~`));
    assert.equal(p.genre, null, name);
    assert.equal(R.hintsFromChords({ style: name }).density, 1);
    for (let n = 0; n < 10; n++) {
      R.evolve(p, { pool: [{ likes: 1, pattern: p }], random: rng });
      R.suggest({ pool: [{ likes: 1, pattern: p }], random: rng });
    }
  });
  assert.equal(R.classic('constructor'), null);
});

test('合成ドラムは全パートで有限の音を出し、0dBを超えない', () => {
  const rng = S.mulberry32(21);
  const kits = [S.DEFAULT_KIT, S.randomKit('trap', rng), S.randomKit('techno', rng), S.randomKit('lofi', rng)];
  kits.forEach((kit, k) => {
    R.IDS.forEach((ch) => {
      const data = S.render(kit[ch], 44100, 1);
      assert.ok(data.length > 441, `${k} ${ch}`);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        assert.ok(Number.isFinite(data[i]), `${k} ${ch} ${i}`);
        peak = Math.max(peak, Math.abs(data[i]));
      }
      assert.ok(peak > 0.1 && peak <= 1, `${k} ${ch} peak ${peak}`);
    });
  });
  const patch = S.randomPatch('sd', 'pop', rng);
  assert.deepEqual(S.decodePatch(S.encodePatch(patch)), patch);
});

test('Synth の低音は生成時のキーに合い、同じフレーズでも次の打音が近いと余韻が短い', () => {
  const make = (bpm, keyPc) => R.suggest({
    genre: 'techno', random: S.mulberry32(1),
    hints: R.hintsFromChords({ bpm, keyPc, style: 'quarter', bassOnsets: [0] }),
  });
  const slow = make(60, 0);
  const fast = make(180, 0);
  assert.deepEqual(slow.tracks, fast.tracks);
  assert.equal(slow.sound.bd.freq, fast.sound.bd.freq);
  for (const keyPc of [0, 2, 9]) {
    const { bd, lt } = make(100, keyPc).sound;
    const midi = 69 + 12 * Math.log2(bd.freq / 440);
    assert.ok([keyPc, (keyPc + 7) % 12].includes(Math.round(midi) % 12));
    assert.ok(Math.abs(midi - Math.round(midi)) < 0.05);
    const ratio = lt.freq / bd.freq;
    assert.ok(Math.abs(ratio - 2) < 0.02 || Math.abs(ratio - 3) < 0.02);
  }

  // 最後の16分から次の小節頭までの間隔でキックを切る。音量ではなく波形の後半を比べる
  const tail = (voice) => S.render(voice, 48000, 1).slice(120 * 48, 190 * 48).reduce((sum, x) => sum + x * x, 0);
  assert.ok(tail(fast.sound.bd) < tail(slow.sound.bd) / 2);
  assert.ok(tail(fast.sound.oh) > tail(fast.sound.ch));
  assert.deepEqual(R.decode(R.encode(fast)).sound, fast.sound);
});

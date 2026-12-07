'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/theory.js');
const fs = require('node:fs');
const vm = require('node:vm');

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const chord = (mode, id, q) => T.chordFromId(mode, id, q);

test('every suggested chord name can be played back from a lyric sheet in its original key', () => {
  for (const mode of ['major', 'minor']) {
    for (let key = 0; key < 12; key++) {
      for (const entry of T.POOLS[mode]) {
        for (const q of new Set([...entry.tri, ...entry.sev, ...entry.ext])) {
          const original = chord(mode, entry.id, q);
          const label = T.chordName(key, mode, original);
          const parsed = T.parseChordName(key, mode, label);
          assert.ok(parsed, label);
          assert.deepEqual([parsed.q, parsed.semi, T.chordName(key, mode, parsed)], [q, original.semi, label]);
        }
      }
    }
  }
  assert.equal(T.parseChordName(0, 'major', 'Bbm7b5/Eb').bassPc, 3);
  assert.equal(T.parseChordName(0, 'major', 'D/Garbage'), null);
});

test('キーに合わせてコード名を書く', () => {
  const am = ['Im', 'bVI', 'bIII', 'bVII', 'V'].map((id, i) => chord('minor', id, ['m', 'maj', 'maj', 'maj', 'dom7'][i]));
  assert.deepEqual(am.map((c) => T.chordName(9, 'minor', c)), ['Am', 'F', 'C', 'G', 'E7']);

  assert.equal(T.chordName(1, 'major', chord('major', 'bVI', 'maj')), 'A');
  assert.equal(T.chordName(6, 'major', chord('major', 'VIIm7b5', 'm7b5')), 'Fm7(♭5)');
  assert.equal(T.chordName(3, 'minor', chord('minor', 'V', 'dom7')), 'B♭7');
  assert.equal(T.keyLabel(1, 'major'), 'D♭ major');
  assert.equal(T.keyLabel(1, 'minor'), 'C♯ minor');
});

test('構成音を音名で返す', () => {
  assert.deepEqual(T.chordToneNames(0, 'major', chord('major', 'IIm', 'm7')), ['D', 'F', 'A', 'C']);
  assert.deepEqual(T.chordToneNames(0, 'major', chord('major', 'sIdim7', 'dim7')), ['C♯', 'E', 'G', 'B♭']);
  assert.deepEqual(T.chordToneNames(1, 'minor', chord('minor', 'V', 'dom7')), ['G♯', 'B♯', 'D♯', 'F♯']);
});

test('度数表記（マイナーは主音基準と平行調基準）', () => {
  assert.equal(T.romanName(chord('major', 'IIm', 'm7'), 'major'), 'IIm7');
  assert.equal(T.romanName(chord('major', 'bVII', 'maj'), 'major'), '♭VII');
  assert.equal(T.romanName(chord('major', 'sIVm7b5', 'm7b5'), 'major'), '♯IVm7(♭5)');

  const prog = [['Im', 'm'], ['bVI', 'maj'], ['bIII', 'maj'], ['bVII', 'maj']].map(([id, q]) => chord('minor', id, q));
  assert.deepEqual(prog.map((c) => T.romanName(c, 'minor', 'tonic')), ['Im', '♭VI', '♭III', '♭VII']);
  assert.deepEqual(prog.map((c) => T.romanName(c, 'minor', 'relative')), ['VIm', 'IV', 'I', 'V']);
  assert.equal(T.romanName(chord('minor', 'V', 'dom7'), 'minor', 'relative'), 'III7');
});

test('セカンダリードミナントには解決先を添える', () => {
  assert.equal(T.tagLabel(chord('major', 'III7', 'dom7'), 'major'), 'Secondary dominant → VIm');
});

// 同じルートが続くのは IV→IVm・I→I7 のような定番の組み合わせだけ
function assertLoopFlows(mode, chords) {
  chords.forEach((a, i) => {
    const b = chords[(i + 1) % chords.length];
    assert.ok(a.semi !== b.semi || (a.id !== b.id && T.flow(mode, a, b) > 0), `${mode} ${T.encodeChords(chords)}`);
  });
}

test('ランダム提案: 4小節・固定は維持・隣り合う小節で同じルートが続かない', () => {
  for (const feel of ['smooth', 'balanced', 'random']) {
    for (const mode of ['major', 'minor']) {
      for (const color of ['triad', 'seventh', 'mix', 'rich']) {
        for (let seed = 1; seed <= 150; seed++) {
          const rng = seeded(seed * 31 + color.length);
          const first = T.generate({ mode, color, outside: 0.45, feel }, null, null, rng);
          assert.equal(first.length, 4);
          first.forEach((c) => assert.ok(T.QUALITIES[c.q], `${c.id}.${c.q}`));
          assertLoopFlows(mode, first);
          const locks = [true, false, true, false];
          const next = T.generate({ mode, color, outside: 0.45, feel }, first, locks, rng);
          assert.equal(next[0], first[0]);
          assert.equal(next[2], first[2]);
          assertLoopFlows(mode, next);
        }
      }
    }
  }
});

const FEELS = ['smooth', 'balanced', 'random'];

test('ノンダイアトニック「なし」ならダイアトニックだけ', () => {
  for (const feel of FEELS) {
    for (let seed = 1; seed <= 200; seed++) {
      const p = T.generate({ mode: seed % 2 ? 'major' : 'minor', outside: 0, bars: [2, 4, 8][seed % 3], feel }, null, null, seeded(seed));
      p.forEach((c) => assert.ok(['diatonic', 'harmonic'].includes(c.tag), c.id));
    }
  }
});

test('1小節目をトニックから始められる', () => {
  for (const feel of FEELS) {
    for (let seed = 1; seed <= 100; seed++) {
      const mode = seed % 2 ? 'major' : 'minor';
      const p = T.generate({ mode, startTonic: true, outside: 0.2, bars: [2, 4, 8][seed % 3], feel }, null, null, seeded(seed));
      assert.equal(p[0].id, mode === 'major' ? 'I' : 'Im');
    }
  }
});

test('2・4・8小節の進行を生成し、ループ境界でも同じルートを避ける', () => {
  for (const bars of [2, 4, 8]) {
    for (let seed = 1; seed <= 100; seed++) {
      const progression = T.generate({ mode: seed % 2 ? 'major' : 'minor', bars, outside: 0.2 }, null, null, seeded(seed * bars));
      assert.equal(progression.length, bars);
      assertLoopFlows(seed % 2 ? 'major' : 'minor', progression);
    }
  }
});

test('1小節だけ変えると、そのコードは別のものになる', () => {
  for (const feel of FEELS) {
    for (let seed = 1; seed <= 200; seed++) {
      const rng = seeded(seed);
      const p = T.generate({ mode: 'major', color: 'triad', outside: 0, feel }, null, null, rng);
      const q = T.generate({ mode: 'major', color: 'triad', outside: 0, avoid: { 1: p[1] }, feel }, p, [true, false, true, true], rng);
      assert.ok(q[1].id !== p[1].id || q[1].q !== p[1].q);
      assert.equal(q[0], p[0]);
    }
  }
});

test('定番の進行は、ループしても自然につながる', () => {
  for (const mode of ['major', 'minor']) {
    for (const { ids } of T.TEMPLATES[mode]) {
      assert.ok([2, 4, 8].includes(ids.length), ids.join(' '));
      const chords = ids.map((id) => T.findEntry(mode, id));
      assert.ok(chords.every(Boolean), ids.join(' '));
      assertLoopFlows(mode, chords);
    }
  }
});

// 進行全体のつながりの自然さ（ループの継ぎ目も含む）
function flowScore(mode, chords) {
  return chords.reduce((s, a, i) => s + Math.log(T.flow(mode, a, chords[(i + 1) % chords.length])), 0) / chords.length;
}

test('流れ重視ほど、自然なつながりと定番の進行が出やすい', () => {
  const famous = new Set(T.TEMPLATES.major.filter((t) => t.ids.length === 4).flatMap(({ ids }) =>
    ids.map((_, r) => ids.map((__, i) => ids[(i + r) % 4]).join(' '))));
  const stats = {};
  for (const feel of FEELS) {
    let score = 0;
    let hits = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const p = T.generate({ mode: 'major', outside: 0.2, feel }, null, null, seeded(seed));
      score += flowScore('major', p) / 400;
      if (famous.has(p.map((c) => c.id).join(' '))) hits++;
    }
    stats[feel] = { score, hits };
  }
  assert.ok(stats.smooth.score > stats.balanced.score && stats.balanced.score > stats.random.score, JSON.stringify(stats));
  assert.ok(stats.smooth.hits > stats.balanced.hits && stats.balanced.hits > stats.random.hits * 3, JSON.stringify(stats));
  assert.ok(stats.balanced.hits < 300, '全部が定番にはならない');
});

test('1小節だけ変えるときは、前後の小節につながるコードが出やすい', () => {
  // IIm _ I VIm の2小節目は V が自然
  const fixed = ['IIm', 'IIIm', 'I', 'VIm'].map((id) => chord('major', id, T.findEntry('major', id).tri[0]));
  const share = (feel) => {
    let v = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const q = T.generate({ mode: 'major', outside: 0, avoid: { 1: fixed[1] }, feel }, fixed, [true, false, true, true], seeded(seed));
      if (q[1].id === 'V') v++;
    }
    return v / 300;
  };
  assert.ok(share('smooth') > 0.7, String(share('smooth')));
  assert.ok(share('random') < 0.4, String(share('random')));
});

test('ボイシングは決めた音域に収まる', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const keyPc = seed % 12;
    const p = T.generate({ mode: 'major', color: 'rich', outside: 0.45 }, null, null, seeded(seed));
    for (const withBass of [true, false]) {
      T.voiceProgression(keyPc, p, withBass).forEach((notes, i) => {
        assert.ok(notes[0] >= 52 && notes[0] <= 64, `low ${notes}`);
        assert.ok(notes[notes.length - 1] <= 83, `high ${notes}`);
        assert.ok(notes.length >= 3 && notes.length <= 4);
        for (let j = 1; j < notes.length; j++) assert.ok(notes[j] > notes[j - 1]);
        const pcs = new Set(T.QUALITIES[p[i].q].iv.map((x) => T.mod(T.rootPc(keyPc, p[i]) + x, 12)));
        notes.forEach((n) => assert.ok(pcs.has(T.mod(n, 12))));
      });
    }
    p.forEach((c) => {
      const b = T.bassNote(keyPc, c);
      assert.ok(b >= 40 && b <= 51);
      assert.equal(T.mod(b, 12), T.rootPc(keyPc, c));
    });
  }
});

test('URL用の文字列から元に戻せる', () => {
  const p = T.generate({ mode: 'minor', color: 'mix', outside: 0.45 }, null, null, seeded(7));
  assert.deepEqual(T.decodeChords('minor', T.encodeChords(p)), p);
  assert.equal(T.decodeChords('minor', 'Im.m_nope.m'), null);
  assert.equal(T.decodeChords('major', ''), null);
});

test('キーをまたいで復元したコードは、名前・音を保ち、今のキーの度数で共有できる', () => {
  const restored = T.rebaseChord(chord('major', 'I', 'maj'), 0, 6, 'major');
  assert.equal(T.chordName(6, 'major', restored), 'C');
  assert.equal(T.romanName(restored, 'major'), '♭V');
  assert.equal(T.tagLabel(restored, 'major'), 'Retained');
  const borrowed = T.rebaseChord(chord('major', 'I', 'maj'), 0, 2, 'major');
  assert.deepEqual(borrowed, chord('major', 'bVII', 'maj'));

  for (const mode of ['major', 'minor']) {
    for (const entry of T.POOLS[mode]) {
      for (const q of new Set([...entry.tri, ...entry.sev, ...entry.ext])) {
        const original = chord(mode, entry.id, q);
        for (let fromKey = 0; fromKey < 12; fromKey++) {
          for (let toKey = 0; toKey < 12; toKey++) {
            const rebased = T.rebaseChord(original, fromKey, toKey, mode);
            assert.equal(T.chordName(toKey, mode, rebased), T.chordName(fromKey, mode, original));
            assert.equal(T.rootPc(toKey, rebased), T.rootPc(fromKey, original));
            assert.equal(T.bassNote(toKey, rebased), T.bassNote(fromKey, original));
            assert.equal(rebased.q, q);
            assert.deepEqual(T.decodeChords(mode, T.encodeChords([rebased])), [rebased]);
          }
        }
      }
    }
  }
  for (const invalid of ['r7-0.maj', 'r0-12.maj', 'r-1-0.maj', 'r0-0.nope', 'r0-0.constructor']) {
    assert.equal(T.decodeChords('major', invalid), null);
  }
});

test('ドラムのリズムパターンは小節内の指定拍に配置される', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/audio.js'), 'utf8'), { window });
  const events = window.ChordAudio.drumEvents;
  const summarize = (pattern, sound) => Array.from(events(pattern))
    .filter((event) => event.sound === sound)
    .map((event) => event.beat);

  assert.deepEqual(summarize('none', 'kick'), []);
  assert.deepEqual(summarize('eight', 'kick'), [0, 2]);
  assert.deepEqual(summarize('eight', 'snare'), [1, 3]);
  assert.deepEqual(summarize('four', 'kick'), [0, 1, 2, 3]);
  assert.deepEqual(summarize('half', 'kick'), [0]);
  assert.deepEqual(summarize('half', 'snare'), [2]);
  assert.deepEqual(summarize('eight', 'hat'), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
});

test('増やしたリズムも3連・弱い音・2小節でひと回りするパターンを拍どおりに並べる', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/audio.js'), 'utf8'), { window });
  const events = (pattern, bar) => Array.from(window.ChordAudio.drumEvents(pattern, bar));
  const beats = (pattern, sound, bar) => events(pattern, bar)
    .filter((event) => event.sound === sound)
    .map((event) => event.beat);

  assert.deepEqual(beats('shuffle', 'hat'), [0, 2 / 3, 1, 1 + 2 / 3, 2, 2 + 2 / 3, 3, 3 + 2 / 3]);
  assert.deepEqual(beats('trap', 'hat').filter((beat) => beat >= 3),
    [3, 3 + 1 / 6, 3 + 2 / 6, 3 + 3 / 6, 3 + 4 / 6, 3 + 5 / 6]);

  const funkSnare = events('funk').filter((event) => event.sound === 'snare');
  assert.deepEqual(funkSnare.filter((event) => event.vel === 1).map((event) => event.beat), [1, 3]);
  assert.ok(funkSnare.some((event) => event.vel < 1));

  assert.deepEqual(beats('bossa', 'rim', 0), [0, 1.5, 3]);
  assert.deepEqual(beats('bossa', 'rim', 1), [1, 2.5]);
  assert.deepEqual(events('nope'), []);

  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const select = html.match(/<select id="rhythm">([\s\S]*?)<\/select>/)[1];
  const patterns = Array.from(select.matchAll(/<option value="(\w+)"/g), (m) => m[1]);
  ['none', 'eight', 'four', 'half'].forEach((saved) => assert.ok(patterns.includes(saved), saved));
  const sounds = ['kick', 'snare', 'hat', 'open', 'clap', 'rim', 'ride'];
  patterns.filter((pattern) => pattern !== 'none').forEach((pattern) => {
    [0, 1].forEach((bar) => {
      const list = events(pattern, bar);
      assert.ok(list.length > 0, pattern);
      list.forEach((event) => {
        assert.ok(sounds.includes(event.sound), `${pattern}: ${event.sound}`);
        assert.ok(event.beat >= 0 && event.beat < 4, `${pattern}: ${event.beat}`);
      });
      assert.deepEqual(events(pattern, bar + 2), list, pattern);
    });
    if (pattern !== 'bossa') assert.deepEqual(events(pattern, 1), events(pattern, 0), pattern);
  });
});

test('弾き方は1小節の中で拍どおりに鳴り、保存済みの白玉・4分刻み・アルペジオも選べる', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/audio.js'), 'utf8'), { window });
  const voicing = [60, 64, 67];
  const events = (style) => Array.from(window.ChordAudio.styleEvents(style, voicing, 36));
  const onsets = (style, inst) => Array.from(new Set(events(style)
    .filter((event) => event.inst === inst).map((event) => event.beat)));
  const notes = (style) => events(style).filter((event) => event.inst === 'key').map((event) => event.note);

  assert.deepEqual(onsets('whole', 'key'), [0]);
  assert.deepEqual(onsets('quarter', 'key'), [0, 1, 2, 3]);
  assert.deepEqual(onsets('arp', 'key'), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  assert.deepEqual(notes('arp'), [60, 64, 67, 72, 67, 64, 60, 64]);
  assert.deepEqual(onsets('eighth', 'key'), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  assert.deepEqual(onsets('sync', 'key'), [0, 1.5, 3]);
  assert.deepEqual(onsets('offbeat', 'key'), [0.5, 1.5, 2.5, 3.5]);
  assert.deepEqual(onsets('offbeat', 'bass'), [0, 1, 2, 3]);
  assert.deepEqual(onsets('arp3', 'key'), Array.from({ length: 12 }, (_, i) => i / 3));
  assert.deepEqual(onsets('arp16', 'key'), Array.from({ length: 16 }, (_, i) => i / 4));
  assert.deepEqual(notes('alberti').slice(0, 4), [60, 67, 64, 67]);
  assert.deepEqual(onsets('pad', 'pad'), [0]);
  assert.deepEqual(events('nope'), events('whole'));

  const strum = events('strum').filter((event) => event.inst === 'key');
  const stroke = (beat) => strum.filter((event) => Math.abs(event.beat - beat) < 0.1).map((event) => event.note);
  assert.deepEqual(stroke(0), [60, 64, 67]);
  assert.deepEqual(stroke(1.5), [67, 64, 60]);

  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const select = html.match(/<select id="style">([\s\S]*?)<\/select>/)[1];
  const styles = Array.from(select.matchAll(/<option value="(\w+)"/g), (m) => m[1]);
  ['whole', 'quarter', 'arp'].forEach((saved) => assert.ok(styles.includes(saved), saved));
  styles.forEach((style) => {
    const list = events(style);
    assert.ok(list.some((event) => event.inst === 'bass'), style);
    list.forEach((event) => {
      assert.ok(['key', 'bass', 'pad'].includes(event.inst), style);
      assert.ok(event.beat >= 0 && event.beat < 4 && event.dur > 0 && event.vel > 0, style);
    });
  });
});

test('伴奏の書き出しは 16bit PCM の WAV で、チャンネルを交互に並べ、はみ出した音は切り詰める', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/audio.js'), 'utf8'), { window });
  const channels = [[0, 1, -1], [0.5, 2, -2]];
  const wav = new DataView(window.ChordAudio.encodeWav({
    numberOfChannels: 2, sampleRate: 44100, length: 3, getChannelData: (c) => Float32Array.from(channels[c]),
  }));
  const ascii = (at) => String.fromCharCode(...Array.from({ length: 4 }, (_, i) => wav.getUint8(at + i)));

  assert.equal(wav.byteLength, 44 + 3 * 2 * 2);
  assert.deepEqual([ascii(0), ascii(8), ascii(12), ascii(36)], ['RIFF', 'WAVE', 'fmt ', 'data']);
  assert.deepEqual([wav.getUint32(4, true), wav.getUint32(40, true)], [36 + 12, 12]);
  assert.deepEqual([wav.getUint16(20, true), wav.getUint16(22, true), wav.getUint32(24, true)], [1, 2, 44100]);
  assert.deepEqual([wav.getUint32(28, true), wav.getUint16(32, true), wav.getUint16(34, true)], [44100 * 4, 4, 16]);
  assert.deepEqual(Array.from({ length: 6 }, (_, i) => wav.getInt16(44 + i * 2, true)),
    [0, 16383, 32767, 32767, -32768, -32768]);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const T = require('../js/theory.js');
const R = require('../js/rhythm.js');
const realAudio = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../js/audio.js'), 'utf8'), { window: realAudio });

function element() {
  const selectors = new Map();
  return {
    children: [], dataset: {}, style: {}, classList: { add() {}, toggle() {} },
    setAttribute(name, value) { this[name] = value; },
    set innerHTML(html) { this.html = html; this.children = []; selectors.clear(); },
    appendChild(child) { this.children.push(child); },
    querySelectorAll() { return []; },
    querySelector(selector) {
      if (!selectors.has(selector)) selectors.set(selector, element());
      return selectors.get(selector);
    },
    closest(selector) { return this.querySelector(selector); },
    focus() { this.focused = true; },
    click() { this.clicked = true; },
    remove() {},
    select() {},
    addEventListener(type, handler) { this[type] = handler; },
  };
}

function openApp(hash, entries, { random = Math.random, theory = T, rhythm = R, settings, songs, beats, loadKit, fetch } = {}) {
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const nodes = new Map(Array.from(html.matchAll(/ id="([^"]+)"/g), (m) => [m[1], Object.assign(element(), { id: m[1] })]));
  for (const [, id, content] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const select = nodes.get(id);
    select.options = select.children;
    for (const [, value, textContent] of content.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)) {
      select.appendChild({ value, textContent });
    }
  }
  const historyKey = 'chord-roulette:history';
  const storage = new Map([[historyKey, JSON.stringify(entries)]]);
  if (settings) storage.set('chord-roulette:settings', JSON.stringify(settings));
  if (songs !== undefined) storage.set('chord-roulette:songs', typeof songs === 'string' ? songs : JSON.stringify(songs));
  if (beats) storage.set('chord-roulette:beats', JSON.stringify(beats));
  const location = { hash };
  const previews = [];
  const drumPreviews = [];
  const kits = [];
  const downloads = [];
  const clipboard = [];
  const window = Object.assign(element(), {
    ChordTheory: theory,
    RhythmBox: rhythm,
    LiveLink: require('../js/live.js'),
    ChordAudio: {
      preview: (notes, bass, keyboard) => previews.push({ notes, bass, keyboard }),
      previewDrum: (ch, beat, kit) => drumPreviews.push({ ch, beat, kit }),
      styleEvents: realAudio.ChordAudio.styleEvents,
      prepareBeat() {},
      loadKit: loadKit || ((id) => { kits.push(id); return Promise.resolve(true); }),
      Player: {
        playing: false,
        starts: 0,
        restarts: 0,
        start(getState, onBar, onStep, getDrums) {
          this.playing = true;
          this.starts += 1;
          Object.assign(this, { getState, onBar, onStep, getDrums });
        },
        restart(change) { this.restarts += 1; change(); },
        stop() { this.playing = false; },
        setMute(muted) { this.muted = Object.assign({}, muted); },
      },
    },
    history: { replaceState(_state, _title, url) { location.hash = url; } },
  });
  const document = Object.assign(element(), {
    getElementById: (id) => nodes.get(id),
    createElement: element,
    body: element(),
    execCommand: () => false,
  });
  class Blob {
    constructor(parts, opts) { this.parts = parts; this.type = opts.type; }
  }
  const URL = {
    createObjectURL: (blob) => { downloads.push({ blob }); return 'blob:test'; },
    revokeObjectURL() {},
  };
  const navigator = { clipboard: { writeText: (text) => { clipboard.push(text); return Promise.resolve(); } } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/app.js'), 'utf8'), {
    document, window, location, URLSearchParams, setTimeout: () => 0, clearTimeout() {}, Blob, URL, navigator,
    fetch: fetch || (() => Promise.reject(new TypeError('Failed to fetch'))),
    Math: Object.assign(Object.create(Math), { random }),
    localStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  });
  return {
    node: (id) => nodes.get(id), entries: () => JSON.parse(storage.get(historyKey)), window, document, location, previews,
    drumPreviews, kits, downloads, clipboard,
    settings: () => JSON.parse(storage.get('chord-roulette:settings')),
    store: (key) => JSON.parse(storage.get(key) || 'null'),
    songs: () => JSON.parse(storage.get('chord-roulette:songs')),
    beats: () => JSON.parse(storage.get('chord-roulette:beats') || '[]'),
    names: () => nodes.get('bars').children.map((card) => card.html.match(/<span class="name">([^<]+)</)[1]),
    hashParam: (name) => new URLSearchParams(location.hash.slice(1)).get(name),
    beat: () => window.ChordAudio.Player.getDrums().beat,
    clickBar(i, button) {
      const bars = nodes.get('bars');
      const card = bars.children[i];
      bars.click({ target: { closest: (s) => (s === '.bar' ? card : s === button) } });
    },
    clickCell(ch, i) {
      nodes.get('grid').click({ target: { closest: (s) => (s === '.cell' ? { dataset: { ch, i: String(i) } } : null) } });
    },
    tab(v) {
      nodes.get('tabs').click({ target: { closest: () => ({ dataset: { v } }) } });
    },
    target(v) {
      nodes.get('target').click({ target: { closest: () => ({ dataset: { v } }) } });
    },
  };
}

// 毎回同じ結果になる乱数
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('playback button keeps its symbol, tooltip and accessible action in sync', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  const play = app.node('play');
  for (const [symbol, action] of [['■', 'Stop'], ['▶', 'Play']]) {
    play.click();
    assert.equal(play.textContent, symbol);
    assert.equal(play['aria-label'], action);
    assert.equal(play.title, `${action} (Space)`);
  }
});

test('tapping or clicking a select keeps its picker open; only a mouse choice drops focus', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  const control = (tag) => {
    const el = { blurred: 0, blur() { this.blurred += 1; } };
    el.closest = (selector) => (selector.split(',').map((s) => s.trim()).includes(tag) ? el : null);
    return el;
  };
  for (const pointerType of ['mouse', 'touch']) {
    const select = control('select');
    app.document.pointerdown({ pointerType });
    app.document.click({ target: select });
    assert.equal(select.blurred, 0, `${pointerType}: opening the picker`);
    app.document.change({ target: select });
    assert.equal(select.blurred, pointerType === 'mouse' ? 1 : 0, `${pointerType}: after choosing`);
    const button = control('button');
    app.document.click({ target: button });
    assert.equal(button.blurred, 1, `${pointerType}: button`);
  }
});

test('key options are updated in place instead of being rebuilt', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  const key = app.node('key');
  const options = key.children.slice();
  assert.equal(options.length, 12);
  app.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  key.change({ target: { value: '3' } });
  assert.equal(key.children.length, 12);
  key.children.forEach((o, pc) => {
    assert.equal(o, options[pc]);
    assert.equal(o.textContent, T.tonicName(pc, 'minor'));
  });
  assert.equal(key.value, '3');
});

test('phone choices commit to the loop and keep the labels, settings and live playback in sync', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  app.node('play').click();
  for (const [id, label, value] of [['key', 'G', '7'], ['style', 'Arp', 'arp'], ['keyboard', 'FM EP', 'fm'], ['genre', 'Bossa', 'bossa']]) {
    const picker = app.node(`${id}Picker`);
    const buttons = picker.querySelector('.choices').children;
    const choice = buttons.find((b) => b.textContent === label);
    assert.ok(choice);
    picker.open = true;
    picker.click({ target: { closest: () => choice } });
    assert.equal(app.node(id).value, value);
    assert.deepEqual(buttons.filter((b) => b['aria-pressed'] === 'true'), [choice]);
    assert.equal(picker.querySelector('strong').textContent, label);
    assert.equal(picker.open, false);
    assert.equal(picker.querySelector('summary').focused, true);
  }
  assert.deepEqual(app.names(), ['G', 'C']);
  assert.equal(new URLSearchParams(app.location.hash.slice(1)).get('k'), '7');
  const playback = app.window.ChordAudio.Player.getState();
  assert.deepEqual([playback.style, playback.rhythm, playback.beat.genre], ['arp', 'box', 'bossa']);
  assert.deepEqual([app.settings().style, app.settings().genre], ['arp', 'bossa']);
  assert.equal(playback.keyboard, 'fm');
  const restored = openApp(app.location.hash, [], { settings: app.settings() });
  restored.clickBar(0, '.chord');
  assert.equal(restored.previews[0].keyboard, 'fm');
  assert.equal(restored.node('keyboard').value, 'fm');

  app.location.hash = '#m=minor&k=1&c=Im.m_IVm.m&t=80&b=2';
  app.window.hashchange();
  assert.equal(app.node('keyPicker').querySelector('strong').textContent, T.tonicName(1, 'minor'));
});

test('Feel は以前の設定がなければ Balanced で、選んだものが提案に使われ保存される', () => {
  const feels = [];
  const theory = Object.assign({}, T, { generate: (opts, ...rest) => { feels.push(opts.feel); return T.generate(opts, ...rest); } });
  const app = openApp('', [], { theory, settings: { outside: '0' } });
  assert.deepEqual(feels, ['balanced']);

  app.node('feel').click({ target: { closest: () => ({ dataset: { v: 'smooth' } }) } });
  assert.equal(app.settings().feel, 'smooth');
  app.node('roll').click();
  app.clickBar(1, '.reroll');
  assert.deepEqual(feels.slice(1), ['smooth', 'smooth']);

  const reopened = [];
  const spy = Object.assign({}, T, { generate: (opts, ...rest) => { reopened.push(opts.feel); return T.generate(opts, ...rest); } });
  openApp('', [], { theory: spy, settings: app.settings() });
  assert.deepEqual(reopened, ['smooth']);
});

test('the key is random only when opened fresh; shuffling then stays in the chosen key', () => {
  const app = openApp('', [], { random: () => 0.5, settings: { keyPc: 0, randomKey: true } });
  assert.equal(app.entries()[0].keyPc, 6);
  app.node('key').change({ target: { value: '2' } });
  for (let n = 0; n < 5; n++) {
    app.node('roll').click();
    assert.equal(app.entries()[0].keyPc, 2);
  }
  app.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  app.node('barCount').click({ target: { closest: () => ({ dataset: { v: '8' } }) } });
  assert.equal(app.entries()[0].keyPc, 2);
  assert.equal(app.names().length, 8);

  const shared = openApp('#m=major&k=9&c=I.maj_IV.maj&t=90&b=2', [], { random: () => 0.5 });
  assert.deepEqual(shared.names(), ['A', 'D']);
});

test('共有URL・移調・1小節の再提案を履歴からお気に入りにできる', () => {
  const code = 'I.maj_IV.maj_V.dom7_IIm.m';
  const legacy = { mode: 'major', keyPc: 0, code, fav: true, at: 123 };
  const app = openApp(`#m=major&k=2&c=${code}&t=120`, [legacy]);
  const firstStar = () => app.node('history').children[0].querySelector('.star');
  const current = () => app.entries()[0];

  assert.equal(current().code, code);
  assert.equal(current().keyPc, 2);
  assert.equal(current().bars, 4);
  assert.equal(app.node('bpm').value, 120);
  firstStar().click();
  const sharedFavorite = current();
  assert.equal(sharedFavorite.fav, true);

  app.node('key').change({ target: { value: '0' } });
  assert.deepEqual(current(), legacy);
  assert.equal(app.entries().length, 2);

  app.clickBar(1, '.reroll');
  assert.notEqual(current().code, code);
  assert.equal(current().keyPc, 0);
  assert.equal(new URLSearchParams(app.location.hash.slice(1)).get('c'), current().code);

  app.location.hash = '#m=major&k=7&c=I.maj_IV.maj&t=80&b=2';
  app.window.hashchange();
  assert.equal(current().keyPc, 7);
  assert.equal(current().bars, 2);
  const displayed = current();
  app.node('historyFilter').click({ target: { closest: () => ({ dataset: { v: 'fav' } }) } });
  assert.equal(app.node('history').children.length, 3);
  app.node('clearHistory').click();
  assert.deepEqual(app.entries(), [displayed, legacy, sharedFavorite]);
  firstStar().click();
  assert.equal(current().fav, true);
});

test('固定した小節はシャッフルでも残り、キーを変えてもコードそのものを保つ', () => {
  const app = openApp('#m=major&k=9&c=I.M7_IV.M7_V.sus47_IIm.m7&t=119', [], { settings: { lockDrums: true } });
  const original = app.names();
  assert.equal(original[0], 'AM7');
  app.clickBar(0, '.lock');
  app.clickBar(2, '.lock');
  for (let n = 0; n < 5; n++) {
    app.node('roll').click();
    assert.equal(app.names()[0], original[0]);
    assert.equal(app.names()[2], original[2]);
  }
  const before = app.names();
  app.node('key').change({ target: { value: '4' } });
  assert.equal(app.names()[0], original[0]);
  assert.equal(app.names()[2], original[2]);
  assert.notEqual(app.names()[1], before[1]);
  app.clickBar(0, '.chord');
  assert.deepEqual(app.previews[0].notes.map((note) => note % 12).sort((a, b) => a - b), [1, 4, 8, 9]);
  assert.equal(app.previews[0].bass % 12, 9);
  assert.deepEqual(openApp(app.location.hash, []).names(), app.names());
});

test('🎹 / 🎹🥁 / 🥁 picks what 🎲 changes; tabs only switch the view and keep the loop, tempo and playback', () => {
  const app = openApp('#m=major&k=0&c=I.maj_VIm.m_IV.maj_V.dom7&t=96&b=4&mel=old-tune', [], { settings: { melody: 'busy' }, random: seeded(7) });
  const player = app.window.ChordAudio.Player;
  app.node('play').click();
  assert.equal(app.settings().target, 'both');
  assert.equal(app.hashParam('rhythm'), 'eight');
  let before = app.names();

  app.node('roll').click();
  assert.equal(player.restarts, 1, '🎹🥁 goes back to the downbeat');
  assert.notDeepEqual(app.names(), before, '🎹🥁 changes the chords');
  assert.equal(app.hashParam('rhythm'), 'box', '🎹🥁 changes the drums');
  const drums = app.hashParam('d');

  app.target('chords');
  assert.equal(app.settings().target, 'chords');
  before = app.names();
  app.node('roll').click();
  assert.equal(player.restarts, 2, '🎹 restarts the unchanged drums too');
  assert.notDeepEqual(app.names(), before);
  assert.equal(app.hashParam('d'), drums, '🎹 keeps the drums');

  app.tab('drums');
  assert.equal(app.node('app').dataset.tab, 'drums');
  assert.equal(app.settings().tab, 'drums');
  app.target('drums');
  const chords = app.names();
  app.node('roll').click();
  assert.deepEqual(app.names(), chords, '🥁 keeps the chords');
  assert.notEqual(app.hashParam('d'), drums);
  assert.equal(app.beat().name, R.decode(app.hashParam('d')).name, 'the next drum step already plays the new beat');

  app.tab('chords');
  assert.equal(player.restarts, 3, '🥁 restarts the unchanged chords too');
  assert.deepEqual(app.names(), chords);
  assert.equal(app.node('bpm').value, 96);
  assert.equal(player.playing, true);
  assert.equal(player.starts, 1, 'switching tabs does not restart playback');
  assert.equal(player.restarts, 3);
  const sound = player.getState();
  assert.equal(sound.rhythm, 'box');
  assert.equal(sound.beat.name, app.beat().name);
  assert.ok(!('melody' in sound));
  assert.equal(app.hashParam('mel'), null);
  assert.equal(app.node('lockDrums'), undefined);
  assert.equal(app.node('rhythm'), undefined, 'the Chords tab has no rhythm picker');
});

test('only a full shuffle during playback restarts the loop, including the keyboard shortcuts', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], { random: seeded(9) });
  const player = app.window.ChordAudio.Player;
  app.node('roll').click();
  assert.equal(player.playing, false);
  app.node('play').click();
  app.clickBar(0, '.reroll');
  app.clickBar(1, '.lock');
  app.node('back').click();
  app.node('like').click();
  app.node('dislike').click();
  app.node('genre').change({ target: { value: 'jazz' } });
  assert.equal(player.restarts, 0);
  for (const key of ['Enter', 'r', 'c', 'd']) app.document.keydown({ key, target: {}, preventDefault() {} });
  assert.equal(player.restarts, 4);
  app.node('play').click();
  app.node('roll').click();
  assert.equal(player.restarts, 4);
  assert.equal(player.playing, false);
});

test('drum suggestions follow the chords, and chord suggestions follow the drums', () => {
  const seen = [];
  const rhythm = Object.assign({}, R, { suggest: (opts) => { seen.push(opts); return R.suggest(opts); } });
  const colors = [];
  const theory = Object.assign({}, T, { generate: (opts, ...rest) => { colors.push(opts.color); return T.generate(opts, ...rest); } });
  const app = openApp('#m=minor&k=9&c=Im.m7_IVm.m7_bVII.dom7_Im.m9&t=124&b=4&style=offbeat&rhythm=hiphop', [], { rhythm, theory });
  app.node('play').click();

  app.target('drums');
  app.node('roll').click();
  const hints = seen[0].hints;
  const top = Object.keys(hints.weights).sort((a, b) => hints.weights[b] - hints.weights[a]).slice(0, 3);
  assert.ok(top.includes('house'), `124 BPM offbeat chords lean to house: ${top}`);
  assert.deepEqual([...hints.bassOnsets], [0, 1, 2, 3], 'the kick is steered toward the offbeat style bass notes');

  // ジャズのドラムに替えてからコードを選び直す → 響きは 9th 系、弾き方は4分刻み
  app.node('genre').change({ target: { value: 'jazz' } });
  assert.equal(app.beat().genre, 'jazz');
  app.target('chords');
  app.node('roll').click();
  assert.equal(colors[colors.length - 1], 'rich');
  assert.equal(app.node('style').value, 'quarter');
  // 同じドラムのあいだは、選び直した弾き方をそのまま使う
  app.node('style').change({ target: { value: 'arp' } });
  app.node('roll').click();
  assert.equal(app.node('style').value, 'arp');
  // ⚙ で響きを選んでいれば、その設定を優先する
  app.node('color').click({ target: { closest: () => ({ dataset: { v: 'triad' } }) } });
  app.node('roll').click();
  assert.equal(colors[colors.length - 1], 'triad');

  // 🎹🥁 は先にドラムを選び、同じ 🎲 でコードの弾き方もそのドラムに合わせる
  app.target('both');
  app.node('genre').change({ target: { value: 'reggae' } });
  app.node('style').change({ target: { value: 'whole' } });
  app.node('roll').click();
  assert.equal(app.beat().genre, 'reggae');
  assert.equal(app.node('style').value, R.hintsFromBeat(app.beat()).style);
});

test('🥁 👍 keeps the beat as a parent and moves to a close child; ↶ goes back', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=92&b=2&rhythm=hiphop', [], { random: seeded(3) });
  app.node('play').click();
  app.target('drums');
  const chords = app.names();
  const parent = R.encode(R.classic('hiphop'));
  app.node('like').click();
  assert.deepEqual(app.beats().map((e) => [e.code, e.likes]), [[parent, 1]]);
  const child = app.hashParam('d');
  assert.ok(R.decode(child));
  assert.notEqual(child, parent);
  assert.equal(app.hashParam('rhythm'), 'box');
  assert.equal(R.decode(child).genre, 'boombap', '👍 stays in the same genre');
  assert.deepEqual(app.names(), chords, '🥁 👍 keeps the chords');
  assert.equal(app.store('chord-roulette:taste').genres.boombap, 1);

  app.node('like').click();
  assert.equal(app.beats().length, 2);
  app.node('back').click();
  assert.equal(app.hashParam('d'), child);
  app.node('back').click();
  assert.equal(app.hashParam('rhythm'), 'hiphop');
  assert.equal(app.beat().classic, 'hiphop');

  // 👍 したドラムは 🎲 の親にもなる
  const seen = [];
  const rhythm = Object.assign({}, R, { suggest: (opts) => { seen.push(opts); return R.suggest(opts); } });
  const reopened = openApp('#m=major&k=0&c=I.maj_IV.maj&t=92&b=2', [], { rhythm, beats: app.beats() });
  reopened.node('roll').click();
  assert.deepEqual([...seen[0].pool.map((e) => e.likes)], [1, 1]);
  assert.equal(R.encode(seen[0].pool[1].pattern), parent);
});

test('🎹 👍 keeps the rest of the flow and swaps about 40% of the free bars for close chords; it stars the progression and is learned', () => {
  const app = openApp('#m=major&k=0&c=IV.maj_V.maj_IIIm.m_VIm.m&t=90&b=4', [], { random: seeded(11) });
  app.target('chords');
  const before = app.names();
  const liked = app.entries()[0].code;
  app.node('like').click();
  const after = app.names();
  assert.equal(after.filter((n, i) => n !== before[i]).length, 2, '4 bars: two bars change');
  const entry = app.entries().find((h) => h.code === liked);
  assert.equal(entry.fav, true, '👍 stars the progression in ☆');
  const taste = app.store('chord-roulette:taste').chords;
  assert.equal(taste['IV.maj'], 1);
  assert.equal(taste['IV>V'], 1);
  assert.equal(app.node('toast').textContent, '👍');

  app.node('back').click();
  assert.deepEqual(app.names(), before);

  // 続けて 👍 しても、少し前に出た進行へは戻らない（響きの近い・好みのコードは、ひとつ前の進行にもなりやすい）
  for (let s = 1; s <= 12; s++) {
    const again = openApp('#m=minor&k=3&c=Im.m7_IVm.m9_bVI.M7_V.dom7&t=124&b=4', [], { random: seeded(s), settings: { target: 'chords' } });
    const seen = [again.names().join(' ')];
    for (let n = 0; n < 6; n++) {
      again.node('like').click();
      const now = again.names().join(' ');
      assert.ok(!seen.slice(-7).includes(now), `seed ${s}: 👍 ${n + 1} went back to ${now}`);
      seen.push(now);
    }
  }

  const eight = openApp('#m=major&k=0&c=I.maj_V.maj_VIm.m_IV.maj_I.maj_V.maj_IV.maj_V.maj&t=90&b=8', [], { random: seeded(5), settings: { target: 'chords' } });
  const was = eight.names();
  eight.node('like').click();
  assert.equal(eight.names().filter((n, i) => n !== was[i]).length, 3, '8 bars: three bars change');

  // 固定した小節は 👍 でも変わらない（4小節のうち3つ固定なら、残りの1つだけ）
  const locked = openApp('#m=major&k=0&c=IV.maj_V.maj_IIIm.m_VIm.m&t=90&b=4', [], { random: seeded(4), settings: { target: 'chords' } });
  [0, 1, 3].forEach((i) => locked.clickBar(i, '.lock'));
  const kept = locked.names();
  locked.node('like').click();
  assert.deepEqual(locked.names().map((n, i) => n === kept[i]), [true, true, false, true]);
});

test('👎 jumps both parts to a different family; it is learned and ↶ undoes it in one step', () => {
  const app = openApp('#m=major&k=0&c=I.maj_V.maj_VIm.m_IV.maj&t=90&b=4&rhythm=hiphop', [], { random: seeded(21) });
  app.node('play').click();
  const before = app.names();
  app.node('dislike').click();
  const beat = app.beat();
  assert.notEqual(beat.genre, 'boombap');
  assert.equal(app.hashParam('rhythm'), 'box');
  const changed = app.names().filter((n, i) => n !== before[i]).length;
  assert.ok(changed >= 2, `the chords jump too: ${changed} bars`);
  const taste = app.store('chord-roulette:taste');
  assert.equal(taste.genres.boombap, -1);
  assert.equal(taste.chords['I.maj'], -1);

  app.node('back').click();
  assert.deepEqual(app.names(), before);
  assert.equal(app.hashParam('rhythm'), 'hiphop');
  assert.deepEqual(app.store('chord-roulette:taste'), { chords: {}, genres: {} }, '↶ also forgets what 👎 taught');

  // 何度押しても、同じ系統（ヒップホップ系）にはまず戻らない
  const families = [];
  for (let n = 0; n < 12; n++) {
    const from = app.beat();
    app.node('dislike').click();
    families.push(R.FAMILY[from.genre] !== R.FAMILY[app.beat().genre]);
  }
  assert.ok(families.filter(Boolean).length >= 9, `${families}`);

  // 全部固定したコードは 👎 でも変わらず、ドラムだけ跳ぶ
  const locked = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], { random: seeded(2) });
  locked.clickBar(0, '.lock');
  locked.clickBar(1, '.lock');
  const kept = locked.names();
  locked.node('dislike').click();
  assert.deepEqual(locked.names(), kept);
  assert.equal(locked.hashParam('rhythm'), 'box');

  // maj／min や小節数の切り替えも ↶ で戻せる
  const code = 'I.maj_IV.maj_V.maj_VIm.m';
  const modes = openApp(`#m=major&k=2&c=${code}&t=90&b=4`, []);
  modes.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  modes.node('barCount').click({ target: { closest: () => ({ dataset: { v: '8' } }) } });
  assert.deepEqual([modes.hashParam('m'), modes.hashParam('b')], ['minor', '8']);
  modes.node('back').click();
  assert.deepEqual([modes.hashParam('m'), modes.hashParam('b')], ['minor', '4']);
  modes.node('back').click();
  assert.deepEqual([modes.hashParam('m'), modes.hashParam('k'), modes.hashParam('c')], ['major', '2', code]);
});

test('each part can be muted from its tab; old "drums off" settings and links open with the drums muted', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  const player = app.window.ChordAudio.Player;
  assert.deepEqual(player.muted, { chords: false, drums: false });
  app.node('muteDrums').click();
  assert.deepEqual(player.muted, { chords: false, drums: true });
  assert.equal(app.node('muteDrums')['aria-pressed'], 'true');
  assert.equal(app.node('muteDrums').textContent, '🔇');
  assert.equal(app.node('app').dataset.muted, 'drums');
  app.node('muteChords').click();
  app.node('muteDrums').click();
  assert.deepEqual(player.muted, { chords: true, drums: false });
  assert.deepEqual(app.settings().muted, { chords: true, drums: false });
  app.node('play').click();
  assert.deepEqual(player.muted, { chords: true, drums: false }, 'playback starts with the saved mute');

  const reopened = openApp('', [], { settings: app.settings() });
  assert.deepEqual(reopened.window.ChordAudio.Player.muted, { chords: true, drums: false });

  const oldSettings = openApp('', [], { settings: { rhythm: 'none' } });
  assert.deepEqual(oldSettings.window.ChordAudio.Player.muted, { chords: false, drums: true });
  assert.equal(oldSettings.hashParam('rhythm'), 'eight');
  const oldLink = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2&rhythm=none', []);
  assert.deepEqual(oldLink.window.ChordAudio.Player.muted, { chords: false, drums: true });
});

test('the drum tab shows the pattern picture; the step grid opens from ⚙ only when asked', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2&rhythm=bossa', []);
  const pattern = app.node('pattern');
  assert.equal(pattern.hidden, false);
  assert.equal(app.node('grid').hidden, true);
  assert.match(pattern.html, /^<svg viewBox="0 0 200 200"/);
  const bossa = R.classic('bossa');
  assert.equal((pattern.html.match(/<g data-k=/g) || []).length, bossa.steps * bossa.bars, 'one spoke per step');
  assert.equal((pattern.html.match(/class="d /g) || []).length, R.hitCount(bossa));

  app.node('showGrid').click();
  assert.equal(pattern.hidden, true);
  assert.equal(app.node('grid').hidden, false);
  assert.equal(app.node('showGrid')['aria-pressed'], 'true');
  assert.equal(app.settings().showGrid, true);
  assert.equal(openApp('', [], { settings: app.settings() }).node('grid').hidden, false);
});

test('editing a step turns a preset into My beat that is shared by URL and settings', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=100&b=2&rhythm=eight', []);
  app.node('play').click();
  app.clickCell('bd', 3);
  const beat = app.beat();
  assert.equal(beat.tracks.bd, 'x..x....x.......');
  assert.equal(beat.name, '8 beat');
  assert.equal(app.hashParam('rhythm'), 'box');
  app.clickCell('bd', 3);
  assert.equal(app.beat().tracks.bd[3], 'X');
  assert.equal(app.settings().beat, app.hashParam('d'));

  const shared = openApp(app.location.hash, []);
  shared.node('play').click();
  assert.equal(R.encode(shared.beat()), app.hashParam('d'));
  const reopened = openApp('', [], { settings: app.settings() });
  reopened.node('play').click();
  assert.equal(R.encode(reopened.beat()), app.hashParam('d'));

  app.node('swing').input({ target: { value: '62' } });
  assert.equal(app.beat().swing, 62);
  app.node('grid').click({ target: { closest: (s) => (s === '.ch' ? { dataset: { ch: 'sd' } } : null) } });
  assert.equal(app.drumPreviews[0].ch, 'sd');
});

test('MIDI download and step-table copy use the current beat and tempo', async () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj_V.maj_I.maj&t=88&b=4&rhythm=bossa', []);
  app.node('exportMidi').click();
  const link = app.document.body.children.find((el) => el.download);
  assert.equal(link.download, 'bossa-88bpm.mid');
  assert.equal(link.clicked, true);
  const blob = app.downloads[0].blob;
  assert.equal(blob.type, 'audio/midi');
  assert.equal(Buffer.from(blob.parts[0].slice(0, 4)).toString(), 'MThd');

  app.node('copySteps').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.clipboard[0], /^Bossa · 88 BPM · 2 bars/);
  assert.match(app.clipboard[0], /RS 37 {2}x \. \. \. \. \. x/);
  assert.equal(app.node('toast').textContent, '⧉ Copied');
});

test('the Live button is on by default and sends the notes that are playing as one scene', async () => {
  const posts = [];
  let reply = { ok: true, scene: 9, warnings: [] };
  const fetch = (url, init) => {
    posts.push({ url, init, body: JSON.parse(init.body) });
    return Promise.resolve({ ok: true, json: () => Promise.resolve(reply) });
  };
  const hash = '#m=major&k=0&c=I.maj_IV.maj&t=90&b=2&style=quarter&rhythm=eight';
  const app = openApp(hash, [], { fetch });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.node('sendLive').hidden, false);
  assert.equal(app.node('liveOn').checked, true);
  await flush();
  assert.equal(posts.length, 0, 'no request to 127.0.0.1 until the button is pressed');

  // ⚙ でオフにしたら隠れて送らない。開き直してもオフのまま
  app.node('liveOn').change({ target: { checked: false } });
  assert.equal(app.node('sendLive').hidden, true);
  assert.equal(app.settings().liveOff, true);
  app.node('sendLive').click();
  await flush();
  assert.equal(posts.length, 0);
  const reopened = openApp(hash, [], { fetch, settings: app.settings() });
  assert.equal(reopened.node('sendLive').hidden, true);
  assert.equal(reopened.node('liveOn').checked, false);
  // 以前の版が設定を触らなくても保存していた live: false では隠さない
  assert.equal(openApp(hash, [], { fetch, settings: { live: false, kit: 'tr808' } }).node('sendLive').hidden, false);

  app.node('liveOn').change({ target: { checked: true } });
  assert.equal(app.node('sendLive').hidden, false);
  assert.equal(app.settings().liveOff, false);
  app.node('keyboard').change({ target: { value: 'fm' } });
  app.node('sendLive').click();
  await flush();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'http://127.0.0.1:9878/scene');
  assert.equal(posts[0].init.method, 'POST');
  const { name, bpm, bars, parts } = posts[0].body;
  assert.deepEqual({ name, bpm, bars }, { name: 'C F · 90', bpm: 90, bars: 2 });
  assert.deepEqual(Object.keys(parts).sort(), ['bass', 'drums', 'keys']);

  // 🎹 Quarter: 4分で和音（試聴と同じボイシング）、ベースは1拍目と3拍目。強さは小節でいちばん強い音を 100 にする
  app.clickBar(0, '.chord');
  app.clickBar(1, '.chord');
  const [c, f] = app.previews;
  assert.equal(posts[0].body.keyboard, 'fm');
  assert.equal(c.keyboard, posts[0].body.keyboard);
  assert.equal(parts.keys.clip, 'C F');
  assert.deepEqual(parts.keys.notes.filter((n) => n.start === 0).map((n) => n.pitch), c.notes);
  assert.deepEqual(parts.keys.notes.filter((n) => n.start === 5).map((n) => n.pitch), f.notes);
  assert.deepEqual(Array.from(new Set(parts.keys.notes.map((n) => n.start))), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(parts.keys.notes.every((n) => n.vel === 100 && n.dur === 0.85));
  assert.deepEqual(parts.bass.notes.map((n) => [n.pitch, n.start, n.vel]),
    [[c.bass, 0, 100], [c.bass, 2, 94], [f.bass, 4, 100], [f.bass, 6, 94]]);

  // 🥁 8 beat を2小節ぶん（GM: 36 キック・38 スネア・42 ハット）
  const at = (pitch) => parts.drums.notes.filter((n) => n.pitch === pitch).map((n) => n.start);
  assert.equal(parts.drums.clip, '8 beat');
  assert.deepEqual(at(36), [0, 2, 4, 6]);
  assert.deepEqual(at(38), [1, 3, 5, 7]);
  assert.deepEqual(at(42), Array.from({ length: 16 }, (_, i) => i / 2));
  assert.equal(app.node('toast').textContent, '✓ Live · Scene 9');

  // ミュート中のパートは送らない。音が出ないトラックは成功の知らせで隠さない
  reply = { ok: true, scene: 10, warnings: ['Drums: no instrument'] };
  app.node('muteDrums').click();
  app.node('sendLive').click();
  await flush();
  assert.deepEqual(Object.keys(posts[1].body.parts).sort(), ['bass', 'keys']);
  assert.equal(app.node('toast').textContent, '⚠ Live · Scene 10 · Drums: no instrument');

  // 中継が動いていない・Live につながらない
  const down = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  down.node('sendLive').click();
  await flush();
  assert.equal(down.node('toast').textContent, '⚠ No bridge');
  const noLive = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], {
    fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({ ok: false, code: 'live', error: 'not reachable' }) }),
  });
  noLive.node('sendLive').click();
  await flush();
  assert.equal(noLive.node('toast').textContent, '⚠ No Live');
});

test('a piano saved with Pad waits for one load; only the latest chord preview plays', async () => {
  const loads = [];
  let finish;
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2&style=pad', [], {
    settings: { keyboard: 'piano' },
    loadKit(id) { loads.push(id); return new Promise((resolve) => { finish = resolve; }); },
  });
  assert.deepEqual(loads, []);
  app.node('play').click();
  const player = app.window.ChordAudio.Player;
  assert.equal(player.getDrums().keyboardPending, true);
  app.clickBar(0, '.chord');
  app.clickBar(1, '.chord');
  assert.equal(app.node('toast').textContent, '…');
  assert.deepEqual(loads, ['piano']);
  assert.equal(app.previews.length, 0);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(player.getDrums().keyboardPending, false);
  assert.equal(player.getState().keyboard, 'piano');
  assert.equal(player.getState().style, 'pad');
  assert.equal(app.previews.length, 1);
  assert.equal(app.previews[0].keyboard, 'piano');
  assert.equal(app.previews[0].bass % 12, 5);
});

test('a piano failure restores the playing keyboard, never a stale selection or cancelled audition', async () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], {
    settings: { keyboard: 'organ', kit: 'tr808' },
    loadKit(id) { return id === 'piano' ? Promise.reject(new Error('offline')) : Promise.resolve(); },
  });
  const change = (value) => app.node('keyboard').change({ target: { value } });
  const player = app.window.ChordAudio.Player;
  app.node('play').click();
  change('piano');
  assert.equal(player.getState().keyboard, 'organ');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.node('toast').textContent, /⚠.*Organ/);
  assert.equal(app.node('keyboard').value, 'organ');
  assert.equal(app.settings().keyboard, 'organ');
  assert.equal(app.settings().kit, 'tr808');
  change('piano');
  app.clickBar(1, '.chord');
  change('rhodes');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.settings().keyboard, 'rhodes');
  assert.equal(player.getState().keyboard, 'rhodes');
  assert.equal(player.starts, 1);
  assert.equal(app.previews.length, 0);
});

test('a saved Wurli selection becomes Rhodes for previews, loops and Live without loading a sample', async () => {
  const posts = [];
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], {
    settings: { keyboard: 'wurli', feel: 'smooth' },
    fetch: async (_, init) => {
      posts.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ ok: true, scene: 9, warnings: [] }) };
    },
  });
  assert.deepEqual(app.node('keyboard').options.map((o) => o.value), ['piano', 'rhodes', 'fm', 'organ']);
  assert.equal(app.node('keyboard').value, 'rhodes');
  assert.equal(app.settings().keyboard, 'rhodes');
  assert.equal(app.settings().feel, 'smooth');
  app.clickBar(0, '.chord');
  app.node('play').click();
  app.node('sendLive').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.previews[0].keyboard, 'rhodes');
  assert.equal(app.window.ChordAudio.Player.getState().keyboard, 'rhodes');
  assert.equal(posts[0].keyboard, 'rhodes');
  assert.deepEqual(app.kits, []);
});

test('shuffling just the drums also cancels a pending piano preview', async () => {
  let finish;
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], {
    settings: { target: 'drums' },
    loadKit: () => new Promise((resolve) => { finish = resolve; }),
  });
  app.node('play').click();
  app.node('keyboard').change({ target: { value: 'piano' } });
  app.clickBar(0, '.chord');
  app.node('roll').click();
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.window.ChordAudio.Player.getState().keyboard, 'piano');
  assert.equal(app.previews.length, 0);
});

test('choosing a sample kit loads it and falls back to the synth if loading fails', async () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  app.node('kit').change({ target: { value: 'tr808' } });
  assert.deepEqual(app.kits, ['tr808']);
  assert.equal(app.settings().kit, 'tr808');
  app.node('play').click();
  assert.equal(app.window.ChordAudio.Player.getDrums().kit, 'tr808');

  const broken = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], { loadKit: () => Promise.reject(new Error('offline')) });
  broken.node('kit').change({ target: { value: 'acoustic' } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(broken.settings().kit, 'synth');
  assert.equal(broken.node('kit').value, 'synth');

  // 保存しておいた 808 が ▶ のときに読み込めなければ、808 の表示のまま合成で鳴らさず、Synth に戻して知らせる
  const offline = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], { settings: { kit: 'tr808' }, loadKit: () => Promise.reject(new Error('offline')) });
  assert.equal(offline.node('kit').value, 'tr808');
  offline.node('play').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(offline.node('toast').textContent, '⚠');
  assert.equal(offline.settings().kit, 'synth');
  assert.equal(offline.node('kit').value, 'synth');
  assert.equal(offline.window.ChordAudio.Player.getDrums().kit, 'synth');
});

test('songs saved by the old lyrics editor are left untouched', () => {
  const songs = JSON.stringify([{ id: 1, title: 'Morning', sections: [{ id: 1, chart: '[C]Hello' }] }]);
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', [], { songs, settings: { songId: 1 } });
  app.node('roll').click();
  app.node('key').change({ target: { value: '5' } });
  assert.equal(JSON.stringify(app.songs()), songs);
  assert.equal(app.settings().songId, 1);
  assert.equal(app.node('songs'), undefined);
  assert.equal(app.node('score'), undefined);
});

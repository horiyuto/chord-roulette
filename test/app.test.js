'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const T = require('../js/theory.js');

function element() {
  const selectors = new Map();
  return {
    children: [], dataset: {}, classList: { add() {}, toggle() {} },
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
    addEventListener(type, handler) { this[type] = handler; },
  };
}

function openApp(hash, entries, { random = Math.random, theory = T, settings, songs } = {}) {
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const nodes = new Map(Array.from(html.matchAll(/ id="([^"]+)"/g), (m) => [m[1], Object.assign(element(), { id: m[1] })]));
  for (const [, id, content] of html.matchAll(/<select id="([^"]+)">([\s\S]*?)<\/select>/g)) {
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
  const location = { hash };
  const previews = [];
  const window = Object.assign(element(), {
    ChordTheory: theory,
    ChordAudio: {
      preview: (notes, bass) => previews.push({ notes, bass }),
      Player: {
        playing: false,
        start(getState) { this.playing = true; this.getState = getState; },
        stop() { this.playing = false; },
        setMute(muted) { this.muted = Object.assign({}, muted); },
      },
    },
    history: { replaceState(_state, _title, url) { location.hash = url; } },
  });
  const document = Object.assign(element(), {
    getElementById: (id) => nodes.get(id), createElement: element,
  });
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/app.js'), 'utf8'), {
    document, window, location, URLSearchParams, setTimeout: () => 0, clearTimeout() {},
    Math: Object.assign(Object.create(Math), { random }),
    localStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  });
  return {
    node: (id) => nodes.get(id), entries: () => JSON.parse(storage.get(historyKey)), window, document, location, previews,
    settings: () => JSON.parse(storage.get('chord-roulette:settings')),
    songs: () => JSON.parse(storage.get('chord-roulette:songs')),
    names: () => nodes.get('bars').children.map((card) => card.html.match(/<span class="name">([^<]+)</)[1]),
    clickBar(i, button) {
      const bars = nodes.get('bars');
      const card = bars.children[i];
      bars.click({ target: { closest: (s) => (s === '.bar' ? card : s === button) } });
    },
  };
}

test('playback button names the current action on screen and in its shortcut hint', () => {
  const app = openApp('#m=major&k=0&c=I.maj_IV.maj&t=90&b=2', []);
  const play = app.node('play');
  for (const action of ['Stop', 'Play']) {
    play.click();
    assert.equal(play.textContent, action);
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
  for (const [id, label, value] of [['key', 'G', '7'], ['style', 'Arpeggio', 'arp'], ['rhythm', 'Bossa nova', 'bossa']]) {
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
  assert.deepEqual([playback.style, playback.rhythm], ['arp', 'bossa']);
  assert.deepEqual([app.settings().style, app.settings().rhythm], ['arp', 'bossa']);

  app.location.hash = '#m=minor&k=1&c=Im.m_IVm.m&t=80&b=2';
  app.window.hashchange();
  assert.equal(app.node('keyPicker').querySelector('strong').textContent, T.tonicName(1, 'minor'));
});

test('Feel は以前の設定がなければ Balanced で、選んだものが提案に使われ保存される', () => {
  const feels = [];
  const theory = Object.assign({}, T, { generate: (opts, ...rest) => { feels.push(opts.feel); return T.generate(opts, ...rest); } });
  const app = openApp('', [], { theory, settings: { outside: '0', settingsVersion: 2 } });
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

  const card = app.node('bars').children[1];
  app.node('bars').click({ target: { closest: (s) => s === '.bar' ? card : s === '.reroll' } });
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

test('小節ごとに前のコードへ戻せて、ほかの小節はそのまま', () => {
  const code = 'I.maj_IV.maj_V.dom7_IIm.m';
  const app = openApp(`#m=major&k=2&c=${code}&t=120`, []);
  const bars = app.node('bars');
  const codes = () => app.entries()[0].code.split('_');
  const click = (i, button) => {
    const card = bars.children[i];
    bars.click({ target: { closest: (s) => (s === '.bar' ? card : s === button) } });
  };
  const undoDisabled = (i) => / disabled>↶/.test(bars.children[i].html);

  const original = codes();
  assert.ok(undoDisabled(1));
  click(1, '.undo');
  assert.deepEqual(codes(), original);

  click(1, '.reroll');
  const once = codes();
  click(1, '.reroll');
  assert.notEqual(codes()[1], once[1]);
  assert.ok(!undoDisabled(1));
  assert.ok(undoDisabled(2));
  click(1, '.undo');
  assert.deepEqual(codes(), once);
  click(1, '.undo');
  assert.deepEqual(codes(), original);
  assert.ok(undoDisabled(1));
  assert.equal(app.entries()[0].keyPc, 2);

  click(0, '.lock');
  let before;
  for (let n = 0; n < 20; n++) {
    before = codes();
    app.node('roll').click();
    if (codes().some((c, i) => c !== before[i])) break;
  }
  const rolled = codes();
  assert.equal(rolled[0], before[0]);
  const changed = rolled.findIndex((c, i) => c !== before[i]);
  assert.ok(changed > 0);
  click(changed, '.undo');
  assert.deepEqual(codes(), rolled.map((c, i) => (i === changed ? before[i] : c)));

  app.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  bars.children.forEach((_, i) => assert.ok(undoDisabled(i)));
});

test('移調前のコードと音へ小節ごとに戻せる', () => {
  const code = 'I.maj_IV.maj_V.dom7_IIm.m';
  const app = openApp(`#m=major&k=0&c=${code}&t=120`, [], { random: () => 0.5 });
  const original = app.names();
  assert.deepEqual(original, ['C', 'F', 'G7', 'Dm']);

  app.node('key').change({ target: { value: '6' } });
  assert.equal(app.entries()[0].keyPc, 6);
  assert.equal(app.entries()[0].code.split('_')[0], code.split('_')[0]);
  const rolled = app.names();
  assert.equal(rolled[0], 'F♯');
  assert.ok(!/ disabled>↶/.test(app.node('bars').children[0].html));

  app.clickBar(0, '.undo');
  assert.deepEqual(app.names(), ['C', ...rolled.slice(1)]);
  assert.equal(app.entries()[0].keyPc, 6);
  app.clickBar(0, '.chord');
  assert.deepEqual(app.previews[0].notes.map((note) => note % 12).sort((a, b) => a - b), [0, 4, 7]);
  assert.equal(app.previews[0].bass % 12, 0);

  const reopened = openApp(app.location.hash, app.entries());
  assert.deepEqual(reopened.names(), app.names());
  reopened.node('history').children[1].querySelector('.load').click();
  reopened.node('history').children[1].querySelector('.load').click();
  assert.deepEqual(reopened.names(), app.names());
  for (let i = 1; i < original.length; i++) app.clickBar(i, '.undo');
  assert.deepEqual(app.names(), original);
  assert.equal(app.entries()[0].keyPc, 6);
});

test('初回だけランダムに選び、以前のランダムキー設定があっても以降の提案と再訪でキーを保つ', () => {
  const app = openApp('', [], { random: () => 0.5, settings: { randomKey: true } });
  assert.equal(app.node('key').value, '6');
  app.node('key').change({ target: { value: '0' } });
  app.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  app.node('barCount').click({ target: { closest: () => ({ dataset: { v: '8' } }) } });
  for (const id of ['roll', 'newChords', 'newDrums', 'roll']) {
    app.node(id).click();
    assert.deepEqual([hashParam(app, 'k'), hashParam(app, 'm')], ['0', 'minor']);
  }
  const again = openApp('', [], { random: () => 0.75, settings: app.settings() });
  assert.deepEqual([hashParam(again, 'k'), hashParam(again, 'm')], ['0', 'minor']);
});

test('キー変更・1小節の変更を重ねても、小節ごとに表示されていた順に戻せる', () => {
  const app = openApp('#m=minor&k=9&c=Im.m_bVI.maj_bIII.maj_bVII.maj&t=90', []);
  const original = app.names();
  app.node('key').change({ target: { value: '0' } });
  const transposed = app.names();
  app.clickBar(0, '.reroll');
  const rerolled = app.names();
  assert.notEqual(rerolled[0], transposed[0]);
  app.node('key').change({ target: { value: '4' } });
  const latest = app.names();

  for (const name of [rerolled[0], transposed[0], original[0]]) {
    app.clickBar(0, '.undo');
    assert.deepEqual(app.names(), [name, ...latest.slice(1)]);
    assert.equal(app.entries()[0].keyPc, 4);
  }
  assert.ok(/ disabled>↶/.test(app.node('bars').children[0].html));
  app.clickBar(1, '.undo');
  assert.deepEqual(app.names(), [original[0], transposed[1], ...latest.slice(2)]);
  app.clickBar(1, '.undo');
  assert.deepEqual(app.names(), [original[0], original[1], ...latest.slice(2)]);

  app.node('key').change({ target: { value: '4' } });
  assert.ok(/ disabled>↶/.test(app.node('bars').children[0].html));
  app.node('barCount').click({ target: { closest: () => ({ dataset: { v: '2' } }) } });
  app.node('bars').children.forEach((card) => assert.ok(/ disabled>↶/.test(card.html)));
});

test('固定は度数ではなくコードそのものを、キー変更・再提案後も保つ', () => {
  const app = openApp('#m=major&k=9&c=I.M7_IV.M7_V.sus47_IIm.m7&t=119', [], {
    settings: { lockDrums: true },
  });
  const original = app.names();
  assert.equal(original[0], 'AM7');
  app.clickBar(0, '.lock');
  app.clickBar(2, '.lock');

  for (const key of [0, 6]) {
    app.node('key').change({ target: { value: String(key) } });
    app.node('roll').click();
    assert.equal(app.entries()[0].keyPc, key);
    assert.equal(app.names()[0], original[0]);
    assert.equal(app.names()[2], original[2]);
    assert.ok(/ disabled>↶/.test(app.node('bars').children[0].html));
    assert.ok(/ disabled>↶/.test(app.node('bars').children[2].html));
  }
  app.clickBar(0, '.chord');
  assert.deepEqual(app.previews[0].notes.map((note) => note % 12).sort((a, b) => a - b), [1, 4, 8, 9]);
  assert.equal(app.previews[0].bass % 12, 9);
  assert.deepEqual(openApp(app.location.hash, []).names(), app.names());

  const before = app.names();
  app.clickBar(1, '.lock');
  app.clickBar(3, '.lock');
  app.node('roll').click();
  assert.equal(app.entries()[0].keyPc, 6);
  assert.deepEqual(app.names(), before);
  app.node('key').change({ target: { value: '4' } });
  assert.equal(app.entries()[0].keyPc, 4);
  assert.deepEqual(app.names(), before);

  app.clickBar(0, '.lock');
  app.node('key').change({ target: { value: '5' } });
  assert.equal(app.names()[0], 'B♭M7');
  assert.deepEqual(app.names().slice(1), before.slice(1));
  app.clickBar(0, '.undo');
  assert.deepEqual(app.names(), before);
  assert.equal(app.entries()[0].keyPc, 5);
});

// ---- 曲ノート ----
const SONG_LOOP = '#m=major&k=0&c=I.maj_VIm.m_IV.maj_V.dom7&t=96&b=4';
const hashParam = (app, name) => new URLSearchParams(app.location.hash.slice(1)).get(name);
const sheetHtml = (app) => app.node('songs').html;
const holderOf = (sec) => (sec === undefined ? null : Object.assign(element(), { dataset: { sec: String(sec) } }));
const text = (v) => (v === undefined ? undefined : String(v));

function songClick(app, act, { sec, label, song } = {}) {
  const holder = holderOf(sec);
  const btn = { dataset: { act, label, song: text(song) }, closest: (s) => s === '[data-sec]' ? holder : null };
  if (act === 'chord') {
    app.node('score').click({ target: { closest: (s) => s === '[data-act="chord"]' ? btn : null } });
    return;
  }
  const box = act === 'addToSong' ? app.node('loopBuilder') : app.node('songs');
  box.click({ target: { closest: (s) => (s === '[data-act]' || s === '[data-act="addToSong"]' ? btn : s === '[data-sec]' ? holder : null) } });
}

function songType(app, field, value, { sec } = {}) {
  const holder = holderOf(sec);
  app.node('songs').input({ target: { value, dataset: { field }, closest: (s) => (s === '[data-sec]' ? holder : null) } });
}

function openLoop(app, hash) {
  app.location.hash = hash;
  app.window.hashchange();
}

test('shuffle suggests a drum pattern with chords unless locked, even with old melody settings', () => {
  const app = openApp(SONG_LOOP + '&mel=old-tune', [], { settings: { melody: 'busy' } });
  const initial = app.node('rhythm').value;
  app.node('roll').click();
  const rhythm = app.node('rhythm').value;
  assert.notEqual(rhythm, initial);
  assert.notEqual(rhythm, 'none');
  app.node('lockDrums').click();
  app.node('roll').click();
  assert.equal(hashParam(app, 'rhythm'), rhythm);
  app.node('newDrums').click();
  assert.notEqual(hashParam(app, 'rhythm'), rhythm);
  app.node('play').click();
  const sound = app.window.ChordAudio.Player.getState();
  assert.equal(sound.rhythm, hashParam(app, 'rhythm'));
  assert.ok(!('melody' in sound));
  assert.equal(hashParam(app, 'mel'), null);
  assert.equal(app.node('melodyPart'), undefined);
});

test('a song can start with lyrics alone; free-length charts and slash chords play as written', () => {
  const app = openApp(SONG_LOOP, []);
  const player = app.window.ChordAudio.Player;
  songClick(app, 'new');
  assert.match(sheetHtml(app), /class="chart-editor" open/);
  songType(app, 'chart', 'まだ歌詞だけ', { sec: 1 });
  songClick(app, 'load', { sec: 1 });
  assert.equal(player.playing, false);
  assert.match(app.node('toast').textContent, /Add a chord/);
  songType(app, 'chart', 'まだ[D/F#]歌詞[Am]だけ\n[Cmaj7]', { sec: 1 });
  const loop = app.location.hash;
  songClick(app, 'load', { sec: 1 });
  assert.equal(player.playing, true);
  const sound = player.getState();
  assert.deepEqual(Array.from(sound.bass, (n) => n % 12), [6, 9, 0]);
  assert.deepEqual(sound.voicings[0].map((n) => n % 12).sort((a, b) => a - b), [2, 6, 9]);
  assert.equal(app.location.hash, loop, 'a 3-chord chart does not overwrite the 4-bar idea');
  songType(app, 'chart', '[D/F#]違う歌詞[Am][Cmaj7]', { sec: 1 });
  assert.equal(player.playing, true, 'writing lyrics does not interrupt the accompaniment');
  songType(app, 'chart', '[D/F#]続き[unknown]', { sec: 1 });
  assert.equal(player.playing, false);
  songClick(app, 'load', { sec: 1 });
  assert.equal(player.playing, false);
  assert.match(app.node('toast').textContent, /cannot be played/);
  songClick(app, 'blank');
  assert.deepEqual(app.songs()[0].sections.map((s) => s.chart), ['[D/F#]続き[unknown]', '']);
});

test('a loop becomes an editable chord sheet; inline chord positions, lyrics and blank lines survive reopening', () => {
  const app = openApp(SONG_LOOP, []);
  assert.match(sheetHtml(app), /data-act="new"/);
  assert.match(sheetHtml(app), /Saved in this browser only/);
  const history = app.entries();
  songClick(app, 'addToSong');
  const [song] = app.songs();
  assert.deepEqual(song.sections, [{
    id: 1, name: 'Verse', keyPc: 0, mode: 'major', chart: '[C] [Am] [F] [G7]', bpm: 96,
    style: 'whole', rhythm: 'eight',
  }]);
  assert.equal(app.settings().songId, song.id);
  const html = sheetHtml(app);
  assert.doesNotMatch(html, /class="tune"/);
  const sheet = app.node('score').html;
  assert.match(html, /class="chart-source"/);
  assert.doesNotMatch(html, /class="sheet-chord"/);
  assert.doesNotMatch(sheet, /<textarea|<input/);
  assert.deepEqual(Array.from(sheet.matchAll(/class="sheet-chord"[^>]*>([^<]+)</g), (m) => m[1]), app.names());

  songType(app, 'title', 'My <song> "1"');
  songType(app, 'name', 'Intro', { sec: 1 });
  const chart = '\nそっと[C]声を[Am]重ねて\n\n[F]Hello & goodbye [G7]<end>';
  songType(app, 'chart', chart, { sec: 1 });
  const score = app.node('score').querySelector('.score-section[data-sec="1"]');
  assert.equal(app.node('score').querySelector('.score-title').textContent, 'My <song> "1"');
  assert.equal(score.querySelector('.score-name').textContent, 'Intro');
  const preview = score.querySelector('.chart-lines').html;
  assert.equal(preview.match(/class="chart-line"/g).length, 4);
  assert.match(preview, />C<\/button><span class="chart-lyric">声を</);
  assert.match(preview, />Am<\/button><span class="chart-lyric">重ねて</);
  assert.match(preview, /&#60;end&#62;/);
  assert.equal(sheetHtml(app), html, 'typing does not redraw the sheet');
  const saved = app.songs()[0];
  assert.deepEqual([saved.title, saved.sections[0].name], ['My <song> "1"', 'Intro']);
  assert.equal(saved.sections[0].chart, chart);
  assert.deepEqual(app.entries(), history);

  const again = openApp(SONG_LOOP, [], { songs: app.songs(), settings: app.settings() });
  assert.match(sheetHtml(again), /value="My &#60;song&#62; &#34;1&#34;"/);
  assert.match(sheetHtml(again), /Hello &#38; goodbye/);
  assert.match(sheetHtml(again), /value="Intro"/);
  assert.match(again.node('score').html, /class="score-name">Intro</);
  assert.match(again.node('score').html, />Am<\/button><span class="chart-lyric">重ねて</);
  songClick(again, 'back');
  assert.match(sheetHtml(again), /<span class="song-name">My &#60;song&#62; &#34;1&#34;<\/span>/);
  assert.match(sheetHtml(again), /1 section\b/);
  songClick(again, 'open', { song: 1 });
  assert.match(sheetHtml(again), /data-sec="1"/);
});

test('sections can be moved and replaced without losing lyrics; playback restores the saved backing', () => {
  const app = openApp(SONG_LOOP, []);
  const asked = [];
  let answer = true;
  app.window.confirm = (message) => { asked.push(message); return answer; };
  const order = () => app.songs()[0].sections.map((s) => s.id);
  const previewOrder = () => Array.from(app.node('score').html.matchAll(/class="score-section" data-sec="(\d+)"/g), (m) => Number(m[1]));
  songClick(app, 'addToSong');
  openLoop(app, '#m=minor&k=9&c=Im.m_IVm.m_Im.m_IVm.m&t=120&b=4&rhythm=bossa&style=arp');
  const chorus = app.names();
  songClick(app, 'build');
  assert.equal(app.node('loopBuilder').open, true);
  songClick(app, 'addToSong');
  assert.equal(app.node('loopBuilder').open, false);
  assert.equal(app.node('toast').textContent, 'Added: Pre-chorus');
  songClick(app, 'up', { sec: 2 });
  assert.deepEqual(order(), [2, 1]);
  assert.deepEqual(previewOrder(), [2, 1]);
  songClick(app, 'down', { sec: 2 });
  songClick(app, 'down', { sec: 2 });
  assert.deepEqual(order(), [1, 2]);

  songType(app, 'chart', '[C]a[Am]b\n[F]c[G7]d', { sec: 1 });
  openLoop(app, '#m=major&k=7&c=I.maj_IV.maj&t=100&b=2&rhythm=none&style=pad');
  answer = false;
  songClick(app, 'replace', { sec: 1 });
  assert.match(asked.pop(), /Your lyrics will stay/);
  assert.equal(app.songs()[0].sections[0].keyPc, 0, 'cancelling keeps the section');
  answer = true;
  songClick(app, 'replace', { sec: 1 });
  const verse = app.songs()[0].sections[0];
  assert.deepEqual(
    [verse.name, verse.keyPc, verse.chart, verse.bpm, verse.style, verse.rhythm],
    ['Verse', 7, '[G]a[C]b\ncd', 100, 'pad', 'none'],
  );

  songClick(app, 'load', { sec: 2 });
  assert.deepEqual(app.names(), ['G', 'C'], 'auditioning another key leaves the current proposal untouched');
  assert.deepEqual([hashParam(app, 'm'), hashParam(app, 'k'), hashParam(app, 't')], ['major', '7', '100']);
  assert.equal(app.window.ChordAudio.Player.playing, true);
  const backing = app.window.ChordAudio.Player.getState();
  assert.deepEqual([backing.style, backing.rhythm, backing.bpm], ['arp', 'bossa', 120]);
  assert.ok(!('melody' in backing));
  songClick(app, 'chord', { sec: 2, label: chorus[1] });
  assert.equal(app.previews.at(-1).bass, backing.bass[1]);

  answer = false;
  songClick(app, 'remove', { sec: 2 });
  assert.deepEqual(order(), [1, 2]);
  answer = true;
  songClick(app, 'remove', { sec: 2 });
  assert.deepEqual(order(), [1]);
  assert.deepEqual(previewOrder(), [1]);
  assert.equal(app.window.ChordAudio.Player.playing, false);
  songClick(app, 'deleteSong');
  assert.deepEqual(app.songs(), []);
  assert.match(sheetHtml(app), /data-act="new"/);
  assert.match(app.node('score').html, /Current loop/);
});

test('the page-wide score follows loop ideas until a song is open, without replacing its saved sheet', () => {
  const app = openApp(SONG_LOOP, []);
  const labels = () => Array.from(app.node('score').html.matchAll(/class="sheet-chord"[^>]*>([^<]+)</g), (m) => m[1]);
  assert.deepEqual(labels(), app.names());
  app.node('key').change({ target: { value: '2' } });
  assert.deepEqual(labels(), ['D', 'Bm', 'G', 'A7']);
  songClick(app, 'chord', { label: 'D' });
  assert.equal(app.previews.at(-1).bass % 12, 2);
  songClick(app, 'addToSong');
  const score = app.node('score').html;
  songClick(app, 'build');
  app.node('key').change({ target: { value: '5' } });
  assert.equal(app.node('score').html, score);
  songClick(app, 'back');
  assert.deepEqual(labels(), app.names());
  songClick(app, 'open', { song: 1 });
  assert.equal(app.node('score').html, score);
});

test('次のセクションは曲のキーを使い、別の曲や共有ループを試した後も元の曲のキーを復元する', () => {
  const app = openApp(SONG_LOOP, []);
  songClick(app, 'addToSong');
  const verse = app.songs()[0].sections[0];
  songClick(app, 'blank');
  songType(app, 'chart', 'まだ歌詞だけ', { sec: 2 });
  app.node('key').change({ target: { value: '2' } });
  app.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  songClick(app, 'build');
  app.node('roll').click();
  const nextChart = app.names().map((name) => `[${name}]`).join(' ');
  songClick(app, 'addToSong');
  const song = app.songs()[0];
  const key = ({ keyPc, mode }) => [keyPc, mode];
  assert.deepEqual(key(song), [2, 'minor']);
  assert.deepEqual(song.sections[0], verse, 'written chords are not transposed');
  assert.deepEqual(song.sections.slice(1).map(key), [[2, 'minor'], [2, 'minor']]);
  assert.deepEqual(song.sections.slice(1).map((s) => s.chart), ['まだ歌詞だけ', nextChart]);

  const shared = openApp(SONG_LOOP, [], { songs: [song], settings: app.settings() });
  assert.equal(shared.settings().songId, 0, 'opening a conflicting shared key does not overwrite the saved song');
  assert.deepEqual(shared.songs()[0], song);
  songClick(shared, 'new');
  songClick(shared, 'back');
  songClick(shared, 'open', { song: song.id });
  songClick(shared, 'build');
  shared.node('roll').click();
  songClick(shared, 'addToSong');
  assert.deepEqual(key(shared.songs()[0].sections.at(-1)), [2, 'minor']);
  const again = openApp('', [], { songs: shared.songs(), settings: { songId: song.id, keyPc: 7, mode: 'major' } });
  assert.deepEqual([hashParam(again, 'k'), hashParam(again, 'm')], ['2', 'minor']);
});

test('📋 copies a chord sheet with chords before lyrics and a link that reopens each loop', async () => {
  const eight = '#m=major&k=2&c=I.maj_VIm.m_IV.maj_V.dom7_I.maj_VIm.m_IV.maj_V.dom7&t=88&b=8';
  const app = openApp(`${eight}&rhythm=funk&style=strum`, []);
  songClick(app, 'addToSong');
  songType(app, 'title', 'Morning');
  const chart = app.songs()[0].sections[0].chart.replace('[D]', '[D]Hello').replace('\n[D] [Bm]', '\n[D] [Bm]world');
  songType(app, 'chart', chart, { sec: 1 });
  let copied = null;
  app.window.navigator = { clipboard: { writeText: async (sheet) => { copied = sheet; } } };
  songClick(app, 'copy');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.node('toast').textContent, 'Chord sheet copied');
  const n = app.names();
  const lines = copied.split('\n');
  assert.deepEqual(lines.slice(0, 5), [
    'Morning', '', `Verse (${T.keyLabel(2, 'major')}, 88 BPM)`,
    `[${n[0]}]Hello [${n[1]}] [${n[2]}] [${n[3]}]`,
    `[${n[4]}] [${n[5]}]world [${n[6]}] [${n[7]}]`,
  ]);
  assert.equal(lines.length, 6);
  const reopened = openApp(lines[5], []);
  assert.deepEqual(reopened.names(), n);
  assert.equal(hashParam(reopened, 't'), '88');
  assert.deepEqual([hashParam(reopened, 'style'), hashParam(reopened, 'rhythm')], ['strum', 'funk']);

  // クリップボードが使えないときは、選んでコピーできる欄に出す
  app.window.navigator = { clipboard: { writeText: async () => { throw new Error('denied'); } } };
  songClick(app, 'copy');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(sheetHtml(app), /<textarea class="sheet-text"[^>]*>Morning\n/);
  app.window.navigator = {};
  songClick(app, 'back');
  songClick(app, 'open', { song: 1 });
  assert.doesNotMatch(sheetHtml(app), /sheet-text/);
  songClick(app, 'copy');
  assert.match(sheetHtml(app), /sheet-text/);
});

test('broken saved songs are skipped, and a missing open song falls back to the list', () => {
  assert.match(sheetHtml(openApp(SONG_LOOP, [], { songs: '{not json' })), /data-act="new"/);
  assert.doesNotMatch(sheetHtml(openApp(SONG_LOOP, [], { songs: [], settings: { songId: 5 } })), /data-sec/);
  const code = 'I.maj_VIm.m_IV.maj_V.dom7';
  const app = openApp(SONG_LOOP.replace('k=0', 'k=2') + '&mel=legacy', [], {
    settings: { songId: 1, settingsVersion: 2 },
    songs: [null, 'x', { id: 'a', sections: [] }, {
      id: 1, title: 5, at: 'soon', sections: [
        { id: 1, mode: 'major', keyPc: 0, code: 'nope' },
        { id: 2, name: 'Hook', mode: 'major', keyPc: 14, code, lyrics: ['la', 3], bpm: 999, mel: 'garbage' },
        { id: 2, mode: 'major', keyPc: 0, code },
        { id: 3, mode: 'dorian', keyPc: 0, code },
      ],
    }, { id: 1, sections: [] }],
  });
  const html = sheetHtml(app);
  assert.equal(html.match(/class="sheet" data-sec="/g).length, 1);
  assert.match(html, /value="Hook"/);
  assert.match(html, new RegExp(`${T.keyLabel(2, 'major')} · 90`));
  assert.doesNotMatch(html, /class="tune"/);
  assert.match(html, /\[D\]la \[Bm\] \[G\] \[A7\]/);
  songType(app, 'name', 'Hook', { sec: 2 });
  const [song, ...rest] = app.songs();
  assert.deepEqual(rest, []);
  assert.deepEqual([song.id, song.title], [1, '']);
  assert.deepEqual(song.sections, [{ id: 2, name: 'Hook', keyPc: 2, mode: 'major', chart: '[D]la [Bm] [G] [A7]', bpm: 90, style: 'whole', rhythm: 'eight' }]);
  assert.equal(hashParam(app, 'mel'), null);
  assert.equal(app.entries().length, 1);
});

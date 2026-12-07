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
const editorHtml = (app) => app.node('songs').html;
const scoreChords = (app) => Array.from(app.node('score').html.matchAll(/class="sheet-chord"[^>]*>([^<]+)</g), (m) => m[1]);
const text = (v) => (v === undefined ? undefined : String(v));
const withoutTime = ({ at, ...song }) => song;

function songClick(app, act, { label, song, part } = {}) {
  const btn = { dataset: { act, label, song: text(song), part: text(part) } };
  const target = { closest: (s) => (s === '[data-act]' || s === `[data-act="${act}"]` ? btn : null) };
  const box = act === 'addToSong' ? 'loopBuilder' : act === 'chord' || act === 'playPart' ? 'score' : 'songs';
  app.node(box).click({ target });
  return btn;
}

function songType(app, field, value) {
  app.node('songs').input({ target: { value, dataset: { field } } });
}

function pick(app, id, value) {
  app.node(id).value = value;
  app.node(id).change({ target: { value } });
}

function setTempo(app, bpm) {
  app.node('bpm').input({ target: { value: String(bpm) } });
  app.node('bpm').change();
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


test('the song is one text: # lines name sections, writing starts a song, and the score shows the loop until then', () => {
  const app = openApp(SONG_LOOP, []);
  const editor = editorHtml(app);
  assert.match(editor, /<textarea class="chart-source" data-field="chart"/);
  assert.match(editor, /data-act="new"/);
  assert.match(editor, /Saved in this browser only/);
  assert.doesNotMatch(editor, /data-sec|data-act="(back|blank|up|down|replace|remove|load)"/);
  assert.match(app.node('score').html, /Current loop/);
  assert.deepEqual(scoreChords(app), app.names());
  app.node('key').change({ target: { value: '2' } });
  assert.deepEqual(scoreChords(app), ['D', 'Bm', 'G', 'A7']);
  assert.match(app.node('songs').querySelector('.chord-palette').html, /^<button[^>]*data-label="D"/);
  songClick(app, 'chord', { label: 'D' });
  assert.equal(app.previews.at(-1).bass % 12, 2);

  songType(app, 'chart', '');
  assert.equal(app.settings().songId, 0, 'an empty editor does not create a song');
  songType(app, 'chart', 'まだ歌詞だけ');
  assert.deepEqual(app.songs().map(withoutTime), [{
    id: 1, title: '', keyPc: 2, mode: 'major', bpm: 96, style: 'whole', rhythm: 'eight', chart: 'まだ歌詞だけ',
  }]);
  assert.equal(app.settings().songId, 1);

  const chart = 'intro [C]words\n# Verse\nそっと[C]声を[Am]重ねて\n\n＃ サビ \n[F]Hello & goodbye [G7]<end>\n\n\n# [Em] Outro\n#\n[D/F#]';
  songType(app, 'chart', chart);
  songType(app, 'title', 'My <song> "1"');
  assert.equal(editorHtml(app), editor, 'typing does not redraw the editor');
  const score = app.node('score').html;
  assert.match(score, /class="score-title">My &#60;song&#62; &#34;1&#34;</);
  assert.ok(score.includes(`Key ${T.keyLabel(2, 'major')} · 96 BPM`));
  assert.deepEqual(Array.from(score.matchAll(/class="score-name"><span>([^<]*)</g), (m) => m[1]), ['Verse', 'サビ', '[Em] Outro', 'Section 4']);
  assert.deepEqual(scoreChords(app), ['C', 'C', 'Am', 'F', 'G7', 'D/F#'], 'brackets in a heading are not chords');
  assert.deepEqual(Array.from(score.matchAll(/data-act="playPart" data-part="(\d+)"/g), (m) => Number(m[1])), [1, 2, 4]);
  assert.match(score, />C<\/button><span class="chart-lyric">声を</);
  assert.match(score, /Hello &#38; goodbye /);
  assert.match(score, /&#60;end&#62;<\/span><\/span><\/div><\/div><\/section>/, 'blank lines at the end of a section are trimmed');
  assert.equal(app.songs()[0].chart, chart);

  const again = openApp(app.location.hash, [], { songs: app.songs(), settings: app.settings() });
  assert.equal(again.settings().songId, 1);
  assert.match(editorHtml(again), /value="My &#60;song&#62; &#34;1&#34;"/);
  assert.ok(editorHtml(again).includes('>\nintro [C]words\n# Verse\n'));
  assert.match(editorHtml(again), /Hello &#38; goodbye \[G7\]&#60;end&#62;/);
  assert.match(editorHtml(again), /aria-current="true">\s*<span class="song-name">My &#60;song&#62;/);
  assert.equal(again.node('score').html, score);

  const area = again.node('songs').querySelector('.chart-source');
  Object.assign(area, { value: 'la', selectionStart: 2, dataset: { field: 'chart' } });
  area.setRangeText = function (insert, start, end) { this.value = this.value.slice(0, start) + insert + this.value.slice(end); };
  songClick(again, 'insert', { label: 'G' });
  assert.equal(again.songs()[0].chart, 'la[G]');
  assert.equal(area.focused, true);

  songClick(again, 'new');
  assert.equal(again.settings().songId, 0);
  assert.match(editorHtml(again), /data-field="chart"[^>]*>\n<\/textarea>/);
  assert.equal(again.node('songs').querySelector('.chart-source').focused, true);
  assert.match(again.node('score').html, /Current loop/);
  songType(again, 'title', 'x');
  songType(again, 'title', '');
  assert.deepEqual(again.songs().map((s) => s.id), [1, 2]);
  songClick(again, 'open', { song: 1 });
  assert.deepEqual(again.songs().map((s) => s.id), [1], 'a song left empty is not kept');
  assert.match(editorHtml(again), /value="My &#60;song&#62;/);
});

test('Add to sheet writes the loop under the next section heading, always in the song key', () => {
  const app = openApp(SONG_LOOP, []);
  const bracketed = () => app.names().map((n) => `[${n}]`).join(' ');
  songClick(app, 'addToSong');
  assert.equal(app.node('toast').textContent, 'Added: Verse');
  assert.equal(app.songs()[0].chart, '# Verse\n[C] [Am] [F] [G7]');
  assert.match(editorHtml(app), />\n# Verse\n\[C\] \[Am\] \[F\] \[G7\]<\/textarea>/);
  songType(app, 'chart', '# Verse\n[C]そっと [Am] [F] [G7]\n\n\n');
  app.node('roll').click();
  assert.deepEqual([hashParam(app, 'k'), hashParam(app, 'm')], ['0', 'major']);
  songClick(app, 'addToSong');
  assert.equal(app.node('toast').textContent, 'Added: Pre-chorus');
  assert.equal(app.songs()[0].chart, `# Verse\n[C]そっと [Am] [F] [G7]\n\n# Pre-chorus\n${bracketed()}`);
  assert.equal(app.songs()[0].rhythm, hashParam(app, 'rhythm'), 'a shuffled rhythm becomes the song rhythm');

  const written = app.songs()[0].chart;
  app.node('key').change({ target: { value: '9' } });
  app.node('mode').click({ target: { closest: () => ({ dataset: { v: 'minor' } }) } });
  assert.deepEqual([app.songs()[0].keyPc, app.songs()[0].mode], [9, 'minor']);
  assert.equal(app.songs()[0].chart, written, 'written chords are not transposed');
  assert.match(app.node('songs').querySelector('.chord-palette').html, /^<button[^>]*data-label="Am"/);
  for (let n = 0; n < 3; n++) {
    app.node('roll').click();
    songClick(app, 'addToSong');
    assert.deepEqual([hashParam(app, 'k'), hashParam(app, 'm')], ['9', 'minor']);
    assert.ok(app.songs()[0].chart.endsWith(`\n${bracketed()}`));
  }
  assert.deepEqual(Array.from(app.songs()[0].chart.matchAll(/^# (.+)$/gm), (m) => m[1]), ['Verse', 'Pre-chorus', 'Chorus', 'Bridge', 'Section 5']);

  songClick(app, 'new');
  songType(app, 'chart', '# chorus\n[Am]la\n# Verse\n[F]la');
  for (let n = 0; n < 3; n++) songClick(app, 'addToSong');
  assert.deepEqual(Array.from(app.songs().at(-1).chart.matchAll(/^# (.+)$/gm), (m) => m[1]), ['chorus', 'Verse', 'Pre-chorus', 'Bridge', 'Section 5'], 'names already written are not reused');
});

test('tempo, rhythm and style belong to the song: saved, heard live, and restored when a song is reopened', () => {
  const app = openApp(SONG_LOOP, []);
  const player = app.window.ChordAudio.Player;
  const song = () => app.songs().find((s) => s.id === app.settings().songId);
  songType(app, 'chart', '# Verse\n[C]la [G]la');
  setTempo(app, 120);
  pick(app, 'rhythm', 'bossa');
  pick(app, 'style', 'arp');
  assert.deepEqual([song().bpm, song().rhythm, song().style], [120, 'bossa', 'arp']);
  assert.match(app.node('score').html, /· 120 BPM/);
  assert.deepEqual([hashParam(app, 't'), hashParam(app, 'rhythm')], ['120', 'bossa']);

  songClick(app, 'playSong');
  assert.equal(player.playing, true);
  app.node('bpm').input({ target: { value: '140' } });
  pick(app, 'rhythm', 'funk');
  const live = player.getState();
  assert.deepEqual([live.bpm, live.rhythm, live.style], [140, 'funk', 'arp']);
  app.node('bpm').change();
  assert.equal(song().bpm, 140);

  app.node('lockDrums').click();
  app.node('roll').click();
  assert.equal(song().rhythm, 'funk', 'a kept rhythm survives Shuffle');
  app.node('newDrums').click();
  const drums = song().rhythm;
  assert.notEqual(drums, 'funk');
  assert.equal(drums, hashParam(app, 'rhythm'));

  songClick(app, 'new');
  assert.equal(player.playing, false, 'leaving a song stops it');
  app.node('key').change({ target: { value: '5' } });
  setTempo(app, 70);
  songType(app, 'title', 'Second');
  pick(app, 'rhythm', 'reggae');
  assert.deepEqual([song().id, song().keyPc, song().bpm, song().rhythm, song().style], [2, 5, 70, 'reggae', 'arp']);
  songClick(app, 'open', { song: 1 });
  assert.deepEqual([hashParam(app, 'k'), hashParam(app, 't'), hashParam(app, 'rhythm'), hashParam(app, 'style')], ['0', '140', drums, 'arp']);
  assert.equal(app.node('bpm').value, 140);
  assert.equal(app.entries()[0].keyPc, 0);
  songClick(app, 'open', { song: 2 });
  assert.deepEqual([hashParam(app, 'k'), hashParam(app, 't'), hashParam(app, 'rhythm')], ['5', '70', 'reggae']);

  const reopened = openApp(app.location.hash, [], { songs: app.songs(), settings: app.settings() });
  assert.deepEqual([reopened.settings().songId, hashParam(reopened, 't')], [2, '70']);
  const edited = app.songs().map((s) => (s.id === 2 ? { ...s, bpm: 100 } : s));
  const reload = openApp(app.location.hash, [], { songs: edited, settings: app.settings() });
  assert.deepEqual([reload.settings().songId, hashParam(reload, 't')], [2, '100'], 'a reload picks up the song saved by another tab');

  const shared = openApp(SONG_LOOP, [], { songs: app.songs(), settings: app.settings() });
  assert.equal(shared.settings().songId, 0, 'a shared loop with other settings does not overwrite the open song');
  assert.deepEqual(shared.songs(), app.songs());
  assert.deepEqual([hashParam(shared, 'k'), hashParam(shared, 't')], ['0', '96']);
  songClick(shared, 'open', { song: 2 });
  assert.deepEqual([hashParam(shared, 'k'), hashParam(shared, 't'), hashParam(shared, 'rhythm')], ['5', '70', 'reggae']);

  const noLink = openApp('', [], { songs: app.songs(), settings: { songId: 1, keyPc: 7, mode: 'major', bpm: 60 } });
  assert.deepEqual([hashParam(noLink, 'k'), hashParam(noLink, 't')], ['0', '140']);
});

test('Play song and each section ▶ play the written chords, slash chords included, without changing the loop', () => {
  const app = openApp(SONG_LOOP, []);
  const player = app.window.ChordAudio.Player;
  const bassOf = () => Array.from(player.getState().bass, (n) => n % 12);
  songClick(app, 'playSong');
  assert.equal(player.playing, false);
  assert.match(app.node('toast').textContent, /Add a chord in brackets to play this song/);
  songType(app, 'chart', '# A\n[D/F#]まだ[Am]歌詞\n# B\n[Cmaj7]だけ');
  const loop = app.location.hash;
  const names = app.names();
  songClick(app, 'playSong');
  assert.equal(player.playing, true);
  assert.deepEqual(bassOf(), [6, 9, 0]);
  assert.deepEqual(player.getState().voicings[0].map((n) => n % 12).sort((a, b) => a - b), [2, 6, 9]);
  assert.equal(app.node('play').textContent, 'Stop');
  assert.equal(app.location.hash, loop);
  assert.deepEqual(app.names(), names);
  songType(app, 'chart', '# A\n[D/F#]違う[Am]歌詞\n# B\n[Cmaj7]だけ');
  assert.equal(player.playing, true, 'writing lyrics does not interrupt the accompaniment');

  songClick(app, 'playPart', { part: 2 });
  assert.deepEqual([player.playing, bassOf()], [true, [0]]);
  songClick(app, 'playPart', { part: 2 });
  assert.equal(player.playing, false, '■ stops the section');
  songClick(app, 'playPart', { part: 1 });
  assert.deepEqual(bassOf(), [6, 9]);
  songType(app, 'chart', '# A\n[D/F#]違う[Am]歌詞\n# B\n[C]だけ');
  assert.equal(player.playing, true, 'editing another section keeps this one playing');
  songType(app, 'chart', '# A\n[D]違う[Am]歌詞\n# B\n[C]だけ');
  assert.equal(player.playing, false, 'changing a playing chord stops it');

  songType(app, 'chart', '# A\n[D]続き[unknown]');
  songClick(app, 'playSong');
  assert.equal(player.playing, false);
  assert.equal(app.node('toast').textContent, "Can't play [unknown]");
  songClick(app, 'playPart', { part: 1 });
  assert.equal(player.playing, false);
  songType(app, 'chart', '# A\n[D/F#]続き');
  songClick(app, 'playSong');
  app.node('play').click();
  assert.deepEqual([player.playing, app.node('play').textContent], [false, 'Play']);
  songClick(app, 'chord', { label: 'D/F#' });
  assert.equal(app.previews.at(-1).bass % 12, 6);
  app.node('play').click();
  assert.equal(player.getState().voicings.length, 4, 'the main Play button plays the loop');
});

test('Copy sheet gives the title, key, tempo and whole text; without a clipboard it shows the text to copy', async () => {
  const app = openApp('#m=major&k=2&c=I.maj_VIm.m_IV.maj_V.dom7&t=88&b=4', []);
  songClick(app, 'addToSong');
  songType(app, 'title', 'Morning');
  songType(app, 'chart', `${app.songs()[0].chart.replace('[D]', '[D]Hello')}\n\n`);
  let copied = null;
  app.window.navigator = { clipboard: { writeText: async (sheet) => { copied = sheet; } } };
  songClick(app, 'copy');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.node('toast').textContent, 'Chord sheet copied');
  assert.equal(copied, `Morning\nKey ${T.keyLabel(2, 'major')} · 88 BPM\n\n# Verse\n[D]Hello [Bm] [G] [A7]`);

  app.window.navigator = { clipboard: { writeText: async () => { throw new Error('denied'); } } };
  songClick(app, 'copy');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(editorHtml(app), /<textarea class="sheet-text"[^>]*>Morning\n/);
  songClick(app, 'open', { song: 1 });
  assert.doesNotMatch(editorHtml(app), /sheet-text/);
  app.window.navigator = {};
  songClick(app, 'copy');
  assert.match(editorHtml(app), /sheet-text/);
});

test('Suno: the backing WAV plays the whole song once with its settings; lyrics lose chords and get section tags', async () => {
  const app = openApp(SONG_LOOP, []);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const toast = () => app.node('toast').textContent;
  const renders = [];
  const links = [];
  let copied = null;
  app.window.ChordAudio.renderSong = async (sound) => { renders.push(sound); return 'wav'; };
  app.window.URL = { createObjectURL: (blob) => `blob:${blob}`, revokeObjectURL() {} };
  app.document.body = { appendChild() {} };
  app.document.createElement = () => ({ click() { links.push(this); }, remove() {} });
  app.window.navigator = { clipboard: { writeText: async (value) => { copied = value; } } };

  songClick(app, 'downloadWav');
  assert.match(toast(), /Add a chord in brackets/);
  songClick(app, 'copyLyrics');
  assert.equal(toast(), 'Write some lyrics first');

  songType(app, 'title', 'Night/Day');
  songType(app, 'chart', [
    'a line before any heading', '# イントロ', '[C] [G]', '# Aメロ', '[C]きみの[Am]こえが', '[F] [G]', '', '',
    'beau[G]tiful [C] [F]  day', '# Ｂメロ', '[Dm]まって', '# サビ2', '[F]ラララ [C]', '# Outro', '[C]',
  ].join('\n'));
  pick(app, 'rhythm', 'bossa');
  pick(app, 'style', 'strum');
  setTempo(app, 132);

  songClick(app, 'copyLyrics');
  await settle();
  assert.equal(toast(), 'Lyrics copied');
  assert.equal(copied, 'a line before any heading\n\n[Intro]\n\n[Verse]\nきみのこえが\n\nbeautiful day'
    + '\n\n[Pre-Chorus]\nまって\n\n[Chorus 2]\nラララ\n\n[Outro]');
  songClick(app, 'copyStyle');
  await settle();
  assert.equal(copied, `bossa nova, acoustic guitar, 132 BPM, ${T.keyLabel(0, 'major')}`);

  const button = songClick(app, 'downloadWav');
  assert.deepEqual([button.disabled, button.textContent], [true, 'Making WAV…']);
  await settle();
  assert.equal(button.disabled, false);
  assert.deepEqual([renders.length, renders[0].bpm, renders[0].rhythm, renders[0].style], [1, 132, 'bossa', 'strum']);
  assert.deepEqual([renders[0].voicings.length, renders[0].bass.length], [13, 13]);
  assert.deepEqual([links[0].download, links[0].href, toast()], ['Night_Day - backing.wav', 'blob:wav', 'Backing track saved']);

  pick(app, 'rhythm', 'none');
  pick(app, 'style', 'whole');
  songClick(app, 'copyStyle');
  await settle();
  assert.equal(copied, `piano, no drums, 132 BPM, ${T.keyLabel(0, 'major')}`);

  app.window.ChordAudio.renderSong = () => { throw new Error('no offline audio'); };
  songClick(app, 'downloadWav');
  await settle();
  assert.equal(toast(), "Couldn't make the backing track in this browser");
  songType(app, 'chart', '# A\n[C]ok [nope]');
  songClick(app, 'downloadWav');
  assert.equal(toast(), "Can't play [nope]");
  assert.equal(renders.length, 1);
});

test('broken saved songs are skipped and older section-by-section songs become one text', () => {
  assert.match(editorHtml(openApp(SONG_LOOP, [], { songs: '{not json' })), /data-act="new"/);
  const missing = openApp(SONG_LOOP, [], { songs: [], settings: { songId: 5 } });
  assert.match(missing.node('score').html, /Current loop/);
  assert.match(editorHtml(missing), /value=""/);
  const code = 'I.maj_VIm.m_IV.maj_V.dom7';
  const app = openApp('', [], {
    settings: { songId: 1, settingsVersion: 2, melody: 'busy' },
    songs: [null, 'x', { id: 'a', sections: [] }, { id: 3 }, {
      id: 1, title: 5, at: 'soon', sections: [
        { id: 1, mode: 'major', keyPc: 0, code: 'nope' },
        { id: 2, name: 'Hook', mode: 'major', keyPc: 14, code, lyrics: ['la', 3], bpm: 999, mel: 'garbage' },
        { id: 2, mode: 'major', keyPc: 0, code },
        { id: 3, mode: 'dorian', keyPc: 0, code },
        { id: 4, mode: 'minor', keyPc: 9, chart: 'free [Am]text', bpm: 120, rhythm: 'funk' },
      ],
    }, { id: 1, sections: [] }, {
      id: 2, title: 'Next', at: 5, keyPc: 19, mode: 'minor', bpm: 300, style: 'bogus', rhythm: 'funk', chart: '# A\n[Em]x',
    }],
  });
  const chart = '# Hook\n[D]la [Bm] [G] [A7]\n\n# Section 2\nfree [Am]text';
  assert.ok(editorHtml(app).includes(`>\n${chart}</textarea>`));
  assert.deepEqual(Array.from(app.node('score').html.matchAll(/class="score-name"><span>([^<]*)</g), (m) => m[1]), ['Hook', 'Section 2']);
  assert.deepEqual([hashParam(app, 'k'), hashParam(app, 'm'), hashParam(app, 't'), hashParam(app, 'mel')], ['2', 'major', '90', null]);
  songType(app, 'title', 'Hook song');
  assert.deepEqual(app.songs().map(withoutTime), [
    { id: 1, title: 'Hook song', keyPc: 2, mode: 'major', bpm: 90, style: 'whole', rhythm: 'eight', chart },
    { id: 2, title: 'Next', keyPc: 7, mode: 'minor', bpm: 90, style: 'whole', rhythm: 'funk', chart: '# A\n[Em]x' },
  ]);
  assert.equal(app.songs()[1].at, 5);
  assert.equal(app.entries().length, 1);
});

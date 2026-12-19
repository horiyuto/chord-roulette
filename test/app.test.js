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
  for (const [id, label, value] of [['key', 'G', '7'], ['style', 'Arp', 'arp'], ['rhythm', 'Bossa', 'bossa']]) {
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

test('shuffle suggests a drum pattern with chords unless drums are locked', () => {
  const app = openApp('#m=major&k=0&c=I.maj_VIm.m_IV.maj_V.dom7&t=96&b=4&mel=old-tune', [], { settings: { melody: 'busy' } });
  const hashParam = (name) => new URLSearchParams(app.location.hash.slice(1)).get(name);
  const initial = app.node('rhythm').value;
  app.node('roll').click();
  const rhythm = app.node('rhythm').value;
  assert.notEqual(rhythm, initial);
  assert.notEqual(rhythm, 'none');
  const lock = app.node('lockDrums');
  lock.click();
  assert.deepEqual([lock['aria-pressed'], lock['aria-label']], ['true', 'Unlock drums']);
  app.node('roll').click();
  assert.equal(hashParam('rhythm'), rhythm);
  app.node('play').click();
  const sound = app.window.ChordAudio.Player.getState();
  assert.equal(sound.rhythm, rhythm);
  assert.ok(!('melody' in sound));
  assert.equal(hashParam('mel'), null);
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

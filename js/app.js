/* コードルーレット: 画面の動き */
(function () {
  'use strict';

  const T = window.ChordTheory;
  const A = window.ChordAudio;
  // 古いページ（melody.js を読み込まない HTML）でも動くよう、メロディはあるときだけ使う
  const M = window.ChordMelody || null;
  const BAR_COUNTS = [2, 4, 8];
  const MELODY_STYLES = ['off', 'calm', 'lively', 'busy'];
  const STORE_SETTINGS = 'chord-roulette:settings';
  const STORE_HISTORY = 'chord-roulette:history';
  const STORE_SONGS = 'chord-roulette:songs';
  const SECTION_NAMES = ['Verse', 'Pre-chorus', 'Chorus', 'Bridge'];
  const HISTORY_MAX = 40;
  const UNDO_MAX = 20;

  const $ = (id) => document.getElementById(id);

  const defaults = {
    keyPc: 0,
    mode: 'major',
    bpm: 90,
    style: 'whole',
    bars: 4,
    rhythm: 'none',
    color: 'mix',
    outside: '0.2',
    feel: 'balanced',
    melody: 'calm',
    startTonic: false,
    randomKey: true,
    lockDrums: true,
    settingsVersion: 2,
    minorRef: 'tonic',
    historyFilter: 'all',
    songId: 0,
  };

  const storedSettings = loadJson(STORE_SETTINGS, {});
  const state = Object.assign({}, defaults, storedSettings);
  if ((storedSettings.settingsVersion || 1) < 2) state.randomKey = true;
  if (!Object.hasOwn(T.FEELS, state.feel)) state.feel = defaults.feel;
  if (!MELODY_STYLES.includes(state.melody)) state.melody = defaults.melody;
  state.chords = [];
  state.tune = [];
  let tuneStyle = null;
  state.bars = BAR_COUNTS.includes(Number(state.bars)) ? Number(state.bars) : 4;
  state.locks = Array.from({ length: state.bars }, () => false);
  // メロディ・コード・ドラムの固定（大きな 🎲 で変えない）と消音。ドラムの固定だけ保存する
  const PARTS = ['melody', 'chords', 'drums'];
  const partLocks = { melody: false, chords: false };
  const muted = { melody: false, chords: false, drums: false };
  let undo = [];
  let saved = loadJson(STORE_HISTORY, []);
  if (!Array.isArray(saved)) saved = [];
  let songs = loadSongs();

  function loadJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v == null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      /* プライベートモードなどでは保存しない */
      return false;
    }
  }

  function saveSettings() {
    const s = {};
    Object.keys(defaults).forEach((k) => { s[k] = state[k]; });
    saveJson(STORE_SETTINGS, s);
  }

  // ---- 表示用の値 ----
  function names(chords) {
    return chords.map((c) => T.chordName(state.keyPc, state.mode, c));
  }

  function romans(chords) {
    return chords.map((c) => T.romanName(c, state.mode, state.minorRef));
  }

  function voicings() {
    return T.voiceProgression(state.keyPc, state.chords, true);
  }

  function basses() {
    return state.chords.map((c) => T.bassNote(state.keyPc, c));
  }

  // ---- 生成 ----
  function options(extra) {
    return Object.assign({
      mode: state.mode,
      color: state.color,
      outside: Number(state.outside),
      feel: state.feel,
      startTonic: state.startTonic,
      bars: state.bars,
    }, extra);
  }

  // ---- メロディ ----
  const melodyOn = () => !!M && state.melody !== 'off';
  const melodyStyle = () => (melodyOn() ? state.melody : 'calm');
  const barCode = (notes) => (notes || []).map((n) => `${n.s}.${n.l}.${n.p}`).join(',');
  const tuneCode = (tune) => (M ? M.encode(tune) : '');

  // keep[i] の小節はそのまま、rhythms[i] があればそのリズムで作り直す
  function newTune(keep, rhythms) {
    if (!M) return state.chords.map(() => []);
    tuneStyle = melodyStyle();
    return M.generate({
      keyPc: state.keyPc,
      mode: state.mode,
      chords: state.chords,
      style: tuneStyle,
      current: state.tune,
      keep: keep || [],
      rhythms: rhythms || [],
    });
  }

  function savedTune(code) {
    const tune = M && code ? M.decode(code, state.chords.length) : null;
    if (!tune) return newTune([]);
    tuneStyle = melodyStyle();
    return tune;
  }

  // 小節ごとに、変わる前のコードとメロディを積んでおく（このページを開いている間だけ）
  function resetUndo() {
    undo = state.chords.map(() => []);
  }

  function snapshot() {
    return { keyPc: state.keyPc, chords: state.chords, tune: state.tune };
  }

  function pushUndo(before) {
    state.chords.forEach((c, i) => {
      const chord = before.chords[i];
      if (!chord) return;
      const tune = before.tune[i] || [];
      const sameChord = T.chordName(state.keyPc, state.mode, c) === T.chordName(before.keyPc, state.mode, chord);
      // メロディを隠しているときは、見えないメロディだけの変化を戻す対象にしない
      if (sameChord && (!melodyOn() || barCode(state.tune[i]) === barCode(tune))) return;
      undo[i] = (undo[i] || []).concat([{ keyPc: before.keyPc, chord, tune }]).slice(-UNDO_MAX);
    });
  }

  function undoOne(i) {
    if (!undo[i] || !undo[i].length) return;
    const previous = undo[i].pop();
    state.chords = state.chords.slice();
    state.chords[i] = T.rebaseChord(previous.chord, previous.keyPc, state.keyPc, state.mode);
    state.tune = state.tune.slice();
    state.tune[i] = previous.tune;
    render(false, i);
  }

  // 大きな 🎲: 固定していないパートだけを変える
  function roll() {
    const melodyFree = melodyOn() && !partLocks.melody;
    const chordsFree = !partLocks.chords;
    const drumsFree = !state.lockDrums;
    if (!melodyFree && !chordsFree && !drumsFree) {
      toast('All parts locked');
      return;
    }
    if (drumsFree) shuffleDrums();
    if (chordsFree && (melodyFree || !melodyOn())) rollAll();
    else if (chordsFree) newChords();
    else if (melodyFree) newMelody();
  }

  function rollAll() {
    const before = snapshot();
    randomizeKey();
    state.chords = T.generate(options(), state.chords, state.locks);
    state.tune = newTune(state.locks);
    pushUndo(before);
    render(true);
  }

  // メロディを残して、固定していない小節のコードだけを、そのメロディに合うものへ変える（キーはそのまま）
  function newChords() {
    const free = state.locks.map((locked, i) => (locked ? -1 : i)).filter((i) => i >= 0);
    if (!free.length) {
      toast('All bars locked');
      return;
    }
    const before = snapshot();
    if (!melodyOn()) {
      state.chords = T.generate(options(), state.chords, state.locks);
      state.tune = newTune(state.locks);
      pushUndo(before);
      render(false, 'chords');
      return;
    }
    const name = (c) => T.chordName(state.keyPc, state.mode, c);
    const avoid = {};
    free.forEach((i) => { if (i > 0 || !state.startTonic) avoid[i] = state.chords[i]; });
    let best = null;
    let changed = 0;
    for (let n = 0; n < 8 && changed < free.length; n++) {
      const chords = T.generate(options({ avoid, fit: M.fitLevel ? fitToTune : undefined }), state.chords, state.locks);
      const count = free.filter((i) => name(chords[i]) !== name(state.chords[i])).length;
      if (count > changed) {
        best = chords;
        changed = count;
      }
    }
    if (!best) {
      toast('No other chords fit');
      return;
    }
    state.chords = best;
    pushUndo(before);
    render(false, 'chords');
  }

  // i 小節目のメロディに chord がどれだけ合うか（0〜3）
  function fitToTune(i, chord) {
    const bars = state.chords.length;
    const end = i === bars - 1 || (bars === 8 && i === 3);
    const after = state.tune[(i + 1) % bars];
    return M.fitLevel(state.keyPc, state.mode, chord, state.tune[i], end, after && after.length ? after[0].p : null);
  }

  // ドラムのパターンだけを別のものへ（Style やコードは変えない）
  function shuffleDrums() {
    const select = $('rhythm');
    const values = Array.from(select.options).map((o) => o.value).filter((v) => v !== 'none' && v !== state.rhythm);
    if (!values.length) return;
    state.rhythm = values[Math.floor(Math.random() * values.length)];
    select.value = state.rhythm;
    renderTouchPicker('rhythm');
    saveSettings();
  }

  function newDrums() {
    shuffleDrums();
    const option = Array.from($('rhythm').options).find((o) => o.value === state.rhythm);
    if (option) toast(`🥁 ${option.textContent}`);
  }

  function togglePartLock(part) {
    if (part === 'drums') {
      state.lockDrums = !state.lockDrums;
      saveSettings();
    } else {
      partLocks[part] = !partLocks[part];
    }
    renderParts();
  }

  function toggleMute(part) {
    muted[part] = !muted[part];
    if (A.Player.setMute) A.Player.setMute(muted);
    renderParts();
  }

  function newProgression() {
    state.locks = Array.from({ length: state.bars }, () => false);
    randomizeKey();
    state.chords = T.generate(options(), [], []);
    state.tune = newTune([]);
    resetUndo();
    render(true);
  }

  // 固定していない小節のメロディだけを作り直す（コードはそのまま）
  function newMelody() {
    if (!melodyOn()) return;
    const before = snapshot();
    state.tune = newTune(state.locks);
    pushUndo(before);
    render(false, 'tune');
  }

  function randomizeKey() {
    if (state.randomKey) setKey(Math.floor(Math.random() * 12));
  }

  function setKey(keyPc) {
    state.chords = state.chords.map((chord, i) => state.locks[i]
      ? T.rebaseChord(chord, state.keyPc, keyPc, state.mode)
      : chord);
    if (M) state.tune = M.transpose(state.tune, keyPc - state.keyPc, state.locks);
    state.keyPc = keyPc;
  }

  function rerollOne(i) {
    const locks = state.locks.map((_, j) => j !== i);
    const before = snapshot();
    state.chords = T.generate(options({ startTonic: false, avoid: { [i]: state.chords[i] } }), state.chords, locks);
    state.tune = newTune(locks, { [i]: M && M.rhythmOf(state.tune[i]) });
    pushUndo(before);
    render(false, i);
  }

  // ---- 履歴 ----
  function currentEntry() {
    const entry = { keyPc: state.keyPc, mode: state.mode, bars: state.bars, code: T.encodeChords(state.chords) };
    if (M) entry.mel = tuneCode(state.tune);
    return entry;
  }

  function sameEntry(a, b) {
    return a.keyPc === b.keyPc && a.mode === b.mode && (a.bars || 4) === (b.bars || 4) && a.code === b.code;
  }

  // 同じコードの履歴は、メロディも同じものを優先する。★を付けていない履歴は今のメロディに置き換え、
  // ★付きでメロディが違うときは別の履歴として残す
  function rememberCurrent() {
    const cur = currentEntry();
    const same = (h) => sameEntry(h, cur);
    const found = saved.find((h) => same(h) && (!h.mel || h.mel === cur.mel))
      || saved.find((h) => same(h) && !h.fav);
    if (found && found === saved[0] && (!cur.mel || found.mel === cur.mel)) return;
    if (found) {
      if (cur.mel) found.mel = cur.mel;
      saved = [found].concat(saved.filter((h) => h !== found));
    } else {
      saved.unshift(Object.assign(cur, { fav: false, at: Date.now() }));
    }
    let plain = 0;
    saved = saved.filter((h) => h.fav || ++plain <= HISTORY_MAX);
    saveJson(STORE_HISTORY, saved);
  }

  function loadEntry(h) {
    const chords = T.decodeChords(h.mode, h.code);
    if (!chords || !BAR_COUNTS.includes(chords.length)) return;
    state.mode = h.mode;
    state.keyPc = h.keyPc;
    state.bars = chords.length;
    state.chords = chords;
    state.locks = Array.from({ length: state.bars }, () => false);
    state.tune = savedTune(h.mel);
    resetUndo();
    render(true);
  }

  // ---- 描画 ----
  function renderSeg(id, value) {
    $(id).querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.v === String(value)));
    });
  }

  function renderKeySelect() {
    // 選択中の欄を乱さないよう、選択肢は作り直さず表記だけ更新する
    const sel = $('key');
    for (let pc = 0; pc < 12; pc++) {
      let o = sel.children[pc];
      if (!o) {
        o = document.createElement('option');
        o.value = String(pc);
        sel.appendChild(o);
      }
      const label = T.tonicName(pc, state.mode);
      if (o.textContent !== label) o.textContent = label;
    }
    sel.value = String(state.keyPc);
  }

  function renderTouchPicker(id) {
    const select = $(id);
    const picker = $(`${id}Picker`);
    if (!picker) return; // A cached page from before the touch controls still uses the native select.
    const choices = picker.querySelector('.choices');
    const current = picker.querySelector('strong');
    Array.from(select.options).forEach((option, i) => {
      let button = choices.children[i];
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.v = option.value;
        choices.appendChild(button);
      }
      const selected = option.value === select.value;
      button.textContent = option.textContent;
      button.setAttribute('aria-pressed', String(selected));
      if (selected) current.textContent = option.textContent;
    });
    picker.hidden = false;
  }

  function renderControls() {
    renderKeySelect();
    renderSeg('mode', state.mode);
    $('style').value = state.style;
    if ($('style').value !== state.style) {
      state.style = 'whole';
      $('style').value = 'whole';
    }
    renderSeg('barCount', String(state.bars));
    $('rhythm').value = state.rhythm;
    if ($('rhythm').value !== state.rhythm) {
      state.rhythm = 'none';
      $('rhythm').value = 'none';
    }
    renderSeg('color', state.color);
    renderSeg('outside', state.outside);
    renderSeg('feel', state.feel);
    if ($('melody')) renderSeg('melody', state.melody);
    renderParts();
    renderSeg('minorRef', state.minorRef);
    renderSeg('historyFilter', state.historyFilter);
    $('bpm').value = state.bpm;
    $('bpmOut').textContent = state.bpm;
    $('startTonic').checked = state.startTonic;
    $('randomKey').checked = state.randomKey;
    $('minorRef').closest('.field').hidden = state.mode !== 'minor';
    ['key', 'style', 'rhythm'].forEach(renderTouchPicker);
  }

  const PART_NAMES = { melody: 'Melody', chords: 'Chords', drums: 'Drums' };
  const cap = (part) => part[0].toUpperCase() + part.slice(1);

  // 古いページ（パートの欄がない HTML）では何もしない
  function renderParts() {
    if ($('newMelody')) $('newMelody').hidden = !melodyOn();
    if ($('melodyPart')) $('melodyPart').hidden = !melodyOn();
    PARTS.forEach((part) => {
      const name = PART_NAMES[part];
      const lock = $(`lock${cap(part)}`);
      if (lock) {
        const locked = part === 'drums' ? state.lockDrums : partLocks[part];
        lock.setAttribute('aria-pressed', String(locked));
        lock.textContent = locked ? '🔒' : '🔓';
        lock.title = `${locked ? 'Unlock' : 'Lock'} ${name.toLowerCase()} (keep on shuffle)`;
      }
      const mute = $(`mute${cap(part)}`);
      if (mute) {
        mute.setAttribute('aria-pressed', String(muted[part]));
        mute.textContent = muted[part] ? '🔇' : '🔊';
        mute.title = `${muted[part] ? 'Unmute' : 'Mute'} ${name.toLowerCase()}`;
      }
    });
  }

  // 1小節のメロディを、8分音符の目盛りに音の高さと音名を並べた小さな譜面にする。
  // 16分音符が続いて音名が重なるときは、重なる音名だけ省く（読み上げ用の名前には全部残す）
  function tuneSvg(notes, labels, lo, hi) {
    const slot = 20;
    const top = 16;
    const bottom = 60;
    const y = (p) => top + ((hi - p) / (hi - lo)) * (bottom - top);
    const lines = [2, 4, 6].map((s) => `<line x1="${s * slot}" y1="2" x2="${s * slot}" y2="62"/>`).join('');
    const shown = [];
    const marks = notes.map((n, k) => {
      const x = n.s * slot;
      const ny = y(n.p);
      const box = { x: x + 2, y: ny - 3, w: labels[k].length * 6 + 2 };
      const clash = shown.some((b) => box.x < b.x + b.w && b.x < box.x + box.w && Math.abs(box.y - b.y) < 10);
      if (!clash) shown.push(box);
      return `<rect x="${x + 1}" y="${ny.toFixed(1)}" width="${n.l * slot - 2}" height="4" rx="2"/>`
        + (clash ? '' : `<text x="${box.x}" y="${box.y.toFixed(1)}">${labels[k]}</text>`);
    }).join('');
    return `<svg viewBox="0 0 160 64" aria-hidden="true" focusable="false">${lines}${marks}</svg>`;
  }

  function tuneRange(tune = state.tune) {
    const ps = [].concat(...tune).map((n) => n.p);
    let lo = ps.length ? Math.min(...ps) - 1 : 60;
    let hi = ps.length ? Math.max(...ps) + 1 : 72;
    const extra = 14 - (hi - lo);
    if (extra > 0) {
      lo -= Math.floor(extra / 2);
      hi += Math.ceil(extra / 2);
    }
    return [lo, hi];
  }

  function renderBars(changedIndex) {
    const box = $('bars');
    box.dataset.count = String(state.chords.length);
    const ns = names(state.chords);
    const rs = romans(state.chords);
    const showTune = melodyOn();
    const [lo, hi] = showTune ? tuneRange() : [0, 1];
    box.innerHTML = '';
    state.chords.forEach((c, i) => {
      const card = document.createElement('article');
      card.className = 'bar';
      if (state.locks[i]) card.classList.add('locked');
      if (changedIndex === 'all' || changedIndex === i) card.classList.add('fresh');
      if (changedIndex === 'tune' && !state.locks[i]) card.classList.add('fresh-tune');
      if (changedIndex === 'chords' && !state.locks[i]) card.classList.add('fresh-chord');
      card.dataset.i = i;
      const n = i + 1;
      const canUndo = !!(undo[i] && undo[i].length);
      const notes = state.tune[i] || [];
      const labels = showTune ? M.noteNames(state.keyPc, state.mode, c, notes) : [];
      const tune = showTune
        ? `<button type="button" class="tune" title="Play melody" aria-label="Play melody, bar ${n}: ${labels.join(' ') || 'rest'}">${tuneSvg(notes, labels, lo, hi)}</button>`
        : '';
      card.innerHTML = `
        <div class="bar-head">
          <span class="bar-no">${n}</span>
          <span class="tools">
            <button type="button" class="icon undo" title="Undo bar ${n}" aria-label="Undo bar ${n}"${canUndo ? '' : ' disabled'}>↶</button>
            <button type="button" class="icon reroll" title="Reroll bar ${n}" aria-label="Reroll bar ${n}">🎲</button>
            <button type="button" class="icon lock" aria-pressed="${state.locks[i]}" title="${state.locks[i] ? 'Unlock' : 'Lock'} bar (${n})" aria-label="Lock bar ${n}">${state.locks[i] ? '🔒' : '🔓'}</button>
          </span>
        </div>
        <button type="button" class="chord" title="Preview chord">
          <span class="name">${ns[i]}</span>
          <span class="roman">${rs[i]}</span>
        </button>
        <div class="tag tag-${c.tag}">${T.tagLabel(c, state.mode, state.minorRef)}</div>${tune}`;
      box.appendChild(card);
    });
  }

  function renderDiatonic() {
    const box = $('diatonic');
    box.innerHTML = '';
    T.diatonicChords(state.mode, state.color === 'triad' ? 'triad' : 'seventh').forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.innerHTML = `<span class="name">${T.chordName(state.keyPc, state.mode, c)}</span><span class="roman">${T.romanName(c, state.mode, state.minorRef)}</span>`;
      b.addEventListener('click', () => {
        const v = T.voiceChord(T.rootPc(state.keyPc, c), T.QUALITIES[c.q].iv, null, true);
        A.preview(v, T.bassNote(state.keyPc, c));
      });
      box.appendChild(b);
    });
  }

  function formatDate(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function renderHistory() {
    const box = $('history');
    box.innerHTML = '';
    const current = saved[0];
    const list = saved.filter((h) => state.historyFilter === 'all' || h.fav || h === current);
    list.forEach((h) => {
      const chords = T.decodeChords(h.mode, h.code);
      if (!chords) return;
      const li = document.createElement('li');
      const nm = chords.map((c) => T.chordName(h.keyPc, h.mode, c)).join(' → ');
      const rm = chords.map((c) => T.romanName(c, h.mode, state.minorRef)).join(' → ');
      li.innerHTML = `
        <button type="button" class="star" aria-pressed="${!!h.fav}" aria-label="Favorite: ${nm}" title="${h.fav ? 'Remove from favorites' : 'Add to favorites'}">${h.fav ? '★' : '☆'}</button>
        <button type="button" class="load" title="Load progression">
          <span class="h-key">${h === current ? 'Now · ' : ''}${T.keyLabel(h.keyPc, h.mode)}</span>
          <span class="h-names">${nm}</span>
          <span class="h-romans">${rm}</span>
        </button>
        <span class="h-date">${h.at ? formatDate(h.at) : ''}</span>`;
      li.querySelector('.star').addEventListener('click', () => {
        h.fav = !h.fav;
        saveJson(STORE_HISTORY, saved);
        renderHistory();
      });
      li.querySelector('.load').addEventListener('click', () => loadEntry(h));
      box.appendChild(li);
    });
  }

  function hashFor(e) {
    const p = new URLSearchParams({
      m: e.mode,
      k: String(e.keyPc),
      c: e.code,
      t: String(e.bpm),
      b: String(e.bars),
    });
    if (e.mel != null) p.set('mel', e.mel);
    return p.toString();
  }

  function updateHash() {
    window.history.replaceState(null, '', `#${hashFor(Object.assign(currentEntry(), { bpm: state.bpm }))}`);
  }

  // ---- 曲ノート: ループをセクションとして曲にまとめ、小節ごとに歌詞を付ける（このブラウザにだけ保存）----
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const nextId = (list) => list.reduce((max, x) => Math.max(max, x.id), 0) + 1;
  const openSong = () => songs.find((s) => s.id === state.songId) || null;
  const sectionName = (sec, k) => sec.name || `Section ${k + 1}`;
  const ask = (message) => typeof window.confirm !== 'function' || window.confirm(message);

  function cleanSection(x) {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.id) || !Number.isInteger(x.keyPc)) return null;
    if ((x.mode !== 'major' && x.mode !== 'minor') || typeof x.code !== 'string') return null;
    const chords = T.decodeChords(x.mode, x.code);
    if (!chords || !BAR_COUNTS.includes(chords.length)) return null;
    const lyrics = Array.isArray(x.lyrics) ? x.lyrics : [];
    const sec = {
      id: x.id,
      name: typeof x.name === 'string' ? x.name : '',
      keyPc: T.mod(x.keyPc, 12),
      mode: x.mode,
      code: x.code,
      bpm: Number(x.bpm) >= 50 && Number(x.bpm) <= 180 ? Math.round(Number(x.bpm)) : defaults.bpm,
      lyrics: chords.map((_, i) => (typeof lyrics[i] === 'string' ? lyrics[i] : '')),
    };
    if (typeof x.mel === 'string' && (!M || M.decode(x.mel, chords.length))) sec.mel = x.mel;
    return sec;
  }

  function cleanSong(x) {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.id) || !Array.isArray(x.sections)) return null;
    const ids = new Set();
    return {
      id: x.id,
      title: typeof x.title === 'string' ? x.title : '',
      at: Number(x.at) || 0,
      sections: x.sections.map(cleanSection).filter((s) => s && !ids.has(s.id) && ids.add(s.id)),
    };
  }

  function loadSongs() {
    const list = loadJson(STORE_SONGS, []);
    const ids = new Set();
    return Array.isArray(list) ? list.map(cleanSong).filter((s) => s && !ids.has(s.id) && ids.add(s.id)) : [];
  }

  function saveSongs(song) {
    if (song) song.at = Date.now();
    if (!saveJson(STORE_SONGS, songs)) toast("Couldn't save in this browser");
  }

  // 今のループ（メロディを出しているときはメロディも）をセクションの中身にする。歌詞は小節数に合わせて残す
  function loopForSection(lyrics) {
    const e = currentEntry();
    const sec = { keyPc: e.keyPc, mode: e.mode, code: e.code, bpm: state.bpm };
    sec.lyrics = state.chords.map((_, i) => (lyrics && lyrics[i]) || '');
    if (melodyOn()) sec.mel = e.mel;
    return sec;
  }

  function addSection(song) {
    const n = song.sections.length;
    const sec = Object.assign({ id: nextId(song.sections), name: SECTION_NAMES[n] || `Section ${n + 1}` }, loopForSection());
    song.sections.push(sec);
    return sec;
  }

  function sectionVoices(sec, i) {
    const chords = T.decodeChords(sec.mode, sec.code);
    return [T.voiceProgression(sec.keyPc, chords, true)[i], T.bassNote(sec.keyPc, chords[i])];
  }

  function sheetText(song) {
    const base = String(location.href || '').split('#')[0];
    const lines = [song.title || 'Untitled'];
    song.sections.forEach((sec, k) => {
      const chords = T.decodeChords(sec.mode, sec.code);
      const cells = chords.map((c, i) => `[${T.chordName(sec.keyPc, sec.mode, c)}]${sec.lyrics[i]}`);
      lines.push('', `${sectionName(sec, k)} (${T.keyLabel(sec.keyPc, sec.mode)}, ${sec.bpm} BPM)`);
      for (let i = 0; i < cells.length; i += 4) lines.push(cells.slice(i, i + 4).join(' '));
      lines.push(`${base}#${hashFor(Object.assign({ bars: chords.length }, sec))}`);
    });
    return lines.join('\n');
  }

  function copySheet(song) {
    const text = sheetText(song);
    const clip = window.navigator && window.navigator.clipboard;
    const showText = () => {
      renderSongs(text);
      const area = $('songs').querySelector('.sheet-text');
      if (area && area.select) area.select();
    };
    if (!clip || typeof clip.writeText !== 'function') {
      showText();
      return;
    }
    Promise.resolve().then(() => clip.writeText(text)).then(() => toast('Chord sheet copied'), showText);
  }

  function songListHtml() {
    const items = songs.slice().sort((a, b) => b.at - a.at).map((s) => {
      const n = s.sections.length;
      return `<li><button type="button" class="song-open" data-act="open" data-song="${s.id}">
          <span class="song-name">${esc(s.title) || 'Untitled'}</span>
          <span class="song-meta">${n} ${n === 1 ? 'section' : 'sections'}${s.at ? ` · ${formatDate(s.at)}` : ''}</span>
        </button></li>`;
    }).join('');
    return `<button type="button" class="btn primary" data-act="new" title="Start a songwriting note">＋ New song</button>
      ${items ? `<ol class="song-list">${items}</ol>` : ''}
      ${items ? '' : '<p class="song-empty">Start a song, add chord loops, and write lyrics under each bar.</p>'}
      <p class="note">Saved in this browser only.</p>`;
  }

  function sectionHtml(sec, k, count) {
    const chords = T.decodeChords(sec.mode, sec.code);
    const tune = M && sec.mel ? M.decode(sec.mel, chords.length) : null;
    const [lo, hi] = tune ? tuneRange(tune) : [0, 1];
    const name = esc(sectionName(sec, k));
    const tool = (act, symbol, title, off) => `<button type="button" class="icon" data-act="${act}" title="${title}" aria-label="${title}: ${name}"${off ? ' disabled' : ''}>${symbol}</button>`;
    const bars = chords.map((c, i) => {
      const labels = tune ? M.noteNames(sec.keyPc, sec.mode, c, tune[i]) : [];
      const staff = tune
        ? `<button type="button" class="tune" data-act="tune" data-bar="${i}" title="Play melody" aria-label="Play melody, bar ${i + 1}: ${labels.join(' ') || 'rest'}">${tuneSvg(tune[i], labels, lo, hi)}</button>`
        : '';
      return `<div class="sheet-bar">
          <button type="button" class="sheet-chord" data-act="chord" data-bar="${i}" title="Preview chord">${T.chordName(sec.keyPc, sec.mode, c)}</button>
          <input type="text" class="lyric" data-field="lyric" data-bar="${i}" value="${esc(sec.lyrics[i])}"${i ? '' : ' placeholder="Lyrics"'} aria-label="Lyrics, bar ${i + 1}" maxlength="200" autocomplete="off">
          ${staff}
        </div>`;
    }).join('');
    return `<section class="sheet" data-sec="${sec.id}">
        <div class="sheet-head">
          <input type="text" class="sec-name" data-field="name" value="${esc(sec.name)}" placeholder="Section ${k + 1}" aria-label="Section name" maxlength="40" autocomplete="off">
          <span class="sec-key">${T.keyLabel(sec.keyPc, sec.mode)} · ${sec.bpm}</span>
          <span class="tools">${tool('load', '▶', 'Open and play')}${tool('replace', '📥', 'Replace with current loop')}${tool('up', '↑', 'Move up', k === 0)}${tool('down', '↓', 'Move down', k === count - 1)}${tool('remove', '✕', 'Remove section')}</span>
        </div>
        <div class="sheet-bars" data-count="${chords.length}">${bars}</div>
      </section>`;
  }

  function songHtml(song, text) {
    const sections = song.sections.map((sec, k) => sectionHtml(sec, k, song.sections.length)).join('');
    return `<div class="song-head">
        <button type="button" class="icon" data-act="back" title="All songs" aria-label="All songs">←</button>
        <input type="text" class="song-title" data-field="title" value="${esc(song.title)}" placeholder="Untitled" aria-label="Song title" maxlength="80" autocomplete="off">
        <button type="button" class="icon" data-act="copy" title="Copy chord sheet" aria-label="Copy chord sheet">📋</button>
        <button type="button" class="icon" data-act="deleteSong" title="Delete song" aria-label="Delete song">🗑</button>
      </div>
      ${text ? `<textarea class="sheet-text" readonly rows="8" aria-label="Chord sheet">${esc(text)}</textarea>` : ''}
      ${sections}
      ${sections ? '' : '<p class="song-empty">Add a loop to create your first section. Lyrics can go under each chord.</p>'}
      <button type="button" class="btn primary" data-act="build" title="Create a loop for this song">＋ Add loop</button>`;
  }

  function renderSongs(text) {
    const box = $('songs');
    if (!box) return;
    const song = openSong();
    box.innerHTML = song ? songHtml(song, text) : songListHtml();
  }

  function openSongView(id) {
    state.songId = id;
    saveSettings();
    renderSongs();
  }

  function showLoopBuilder() {
    const builder = $('loopBuilder');
    if (!builder) return;
    builder.open = true;
    if (builder.scrollIntoView) builder.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function addLoopToSong(song) {
    let target = song;
    if (!target) {
      target = { id: nextId(songs), title: '', at: 0, sections: [] };
      songs.push(target);
    }
    const sec = addSection(target);
    saveSongs(target);
    openSongView(target.id);
    const builder = $('loopBuilder');
    if (builder) builder.open = false;
    const workspace = $('songs');
    if (workspace && workspace.scrollIntoView) workspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`Added: ${sec.name}`);
  }

  function songAction(act, btn, song, sec) {
    if (act === 'new') {
      const fresh = { id: nextId(songs), title: '', at: 0, sections: [] };
      songs.push(fresh);
      saveSongs(fresh);
      openSongView(fresh.id);
    } else if (act === 'open') {
      openSongView(Number(btn.dataset.song));
    } else if (act === 'back') {
      openSongView(0);
    } else if (!song) {
      /* 曲を開いていないときは、以下の操作はしない */
    } else if (act === 'build') {
      showLoopBuilder();
    } else if (act === 'copy') {
      copySheet(song);
    } else if (act === 'deleteSong') {
      if (!ask(`Delete "${song.title || 'Untitled'}"?`)) return;
      songs = songs.filter((s) => s !== song);
      saveSongs();
      openSongView(0);
    } else if (sec) {
      sectionAction(act, btn, song, sec);
    }
  }

  function sectionAction(act, btn, song, sec) {
    const k = song.sections.indexOf(sec);
    const bar = Number(btn.dataset.bar);
    if (act === 'chord') {
      A.preview(...sectionVoices(sec, bar));
      return;
    }
    if (act === 'tune') {
      if (A.previewBar && sec.mel) A.previewBar(...sectionVoices(sec, bar), M.decode(sec.mel, sec.lyrics.length)[bar], sec.bpm);
      return;
    }
    if (act === 'load') {
      state.bpm = sec.bpm;
      loadEntry(sec);
      if (!A.Player.playing) togglePlay();
      toast(sectionName(sec, k));
      return;
    }
    if (act === 'replace') {
      const lost = sec.lyrics.slice(state.bars).some((l) => l.trim());
      if (!ask(`Replace ${sectionName(sec, k)} with the current loop?${lost ? ` Lyrics after bar ${state.bars} will be removed.` : ''}`)) return;
      const next = loopForSection(sec.lyrics);
      delete sec.mel;
      Object.assign(sec, next);
    } else if (act === 'up' || act === 'down') {
      const to = act === 'up' ? k - 1 : k + 1;
      if (to < 0 || to >= song.sections.length) return;
      song.sections.splice(k, 1);
      song.sections.splice(to, 0, sec);
    } else if (act === 'remove') {
      if (!ask(`Remove ${sectionName(sec, k)}?`)) return;
      song.sections.splice(k, 1);
    } else {
      return;
    }
    saveSongs(song);
    renderSongs();
  }

  function bindSongs() {
    const box = $('songs');
    if (!box) return;
    box.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-act]');
      if (!btn || btn.disabled) return;
      const song = openSong();
      const el = e.target.closest('[data-sec]');
      const sec = song && el ? song.sections.find((s) => s.id === Number(el.dataset.sec)) : null;
      songAction(btn.dataset.act, btn, song, sec);
    });
    // 入力中は描き直さず、そのまま保存する（フォーカスやカーソル位置を保つ）
    box.addEventListener('input', (e) => {
      const el = e.target;
      const field = el && el.dataset && el.dataset.field;
      const song = openSong();
      if (!field || !song) return;
      const value = String(el.value);
      if (field === 'title') {
        song.title = value;
      } else {
        const holder = el.closest('[data-sec]');
        const sec = holder && song.sections.find((s) => s.id === Number(holder.dataset.sec));
        const bar = Number(el.dataset.bar);
        if (!sec) return;
        if (field === 'name') sec.name = value;
        else if (field === 'lyric' && Number.isInteger(bar) && bar >= 0 && bar < sec.lyrics.length) sec.lyrics[bar] = value;
        else return;
      }
      saveSongs(song);
    });
    const builder = $('loopBuilder');
    if (builder) {
      builder.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('[data-act="addToSong"]');
        if (btn) addLoopToSong(openSong());
      });
    }
    // 別のタブで曲を編集したら読み直す
    window.addEventListener('storage', (e) => {
      if (e.key !== STORE_SONGS) return;
      songs = loadSongs();
      renderSongs();
    });
  }

  function render(all, changedIndex) {
    rememberCurrent();
    renderControls();
    renderBars(all ? 'all' : changedIndex);
    renderDiatonic();
    renderHistory();
    updateHash();
    saveSettings();
  }

  // ---- 再生 ----
  function playState() {
    return {
      bpm: state.bpm, style: state.style, rhythm: state.rhythm, voicings: voicings(), bass: basses(),
      melody: melodyOn() ? state.tune : null,
    };
  }

  function highlight(i) {
    document.querySelectorAll('.bar').forEach((el) => {
      el.classList.toggle('now', Number(el.dataset.i) === i);
    });
  }

  function togglePlay() {
    if (A.Player.playing) {
      A.Player.stop();
      highlight(-1);
    } else {
      A.Player.start(playState, highlight);
    }
    const play = $('play');
    const action = A.Player.playing ? 'Stop' : 'Play';
    play.textContent = A.Player.playing ? '■' : '▶';
    play.setAttribute('aria-label', action);
    play.title = `${action} (Space)`;
    play.classList.toggle('playing', A.Player.playing);
  }

  let toastTimer = null;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ---- 操作 ----
  function bindSeg(id, onChange) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (b) onChange(b.dataset.v);
    });
  }

  function bindPicker(id, onChange) {
    const select = $(id);
    const picker = $(`${id}Picker`);
    select.addEventListener('change', (e) => onChange(e.target.value));
    if (!picker) return;
    bindSeg(picker.id, (value) => {
      if (value !== select.value) {
        select.value = value;
        onChange(value);
      }
      picker.open = false;
      picker.querySelector('summary').focus();
    });
  }

  function toggleLock(i) {
    state.locks[i] = !state.locks[i];
    renderBars(null);
  }

  function bind() {
    $('roll').addEventListener('click', roll);
    $('play').addEventListener('click', togglePlay);
    if ($('newMelody')) $('newMelody').addEventListener('click', newMelody);
    if ($('newChords')) $('newChords').addEventListener('click', newChords);
    if ($('newDrums')) $('newDrums').addEventListener('click', newDrums);
    PARTS.forEach((part) => {
      const lock = $(`lock${cap(part)}`);
      const mute = $(`mute${cap(part)}`);
      if (lock) lock.addEventListener('click', () => togglePartLock(part));
      if (mute) mute.addEventListener('click', () => toggleMute(part));
    });

    bindPicker('key', (value) => {
      const before = snapshot();
      setKey(Number(value));
      pushUndo(before);
      render(false, null);
    });
    bindSeg('mode', (v) => {
      if (v === state.mode) return;
      state.mode = v;
      newProgression();
      toast(`New loop: ${T.keyLabel(state.keyPc, state.mode)}`);
    });
    bindSeg('barCount', (v) => {
      const bars = Number(v);
      if (!BAR_COUNTS.includes(bars) || bars === state.bars) return;
      state.bars = bars;
      newProgression();
    });
    $('bpm').addEventListener('input', (e) => {
      state.bpm = Number(e.target.value);
      $('bpmOut').textContent = state.bpm;
    });
    $('bpm').addEventListener('change', () => {
      updateHash();
      saveSettings();
    });
    for (const id of ['style', 'rhythm']) {
      bindPicker(id, (value) => {
        state[id] = value;
        renderTouchPicker(id);
        saveSettings();
      });
    }
    bindSeg('color', (v) => { state.color = v; renderSeg('color', v); renderDiatonic(); saveSettings(); });
    bindSeg('outside', (v) => { state.outside = v; renderSeg('outside', v); saveSettings(); });
    bindSeg('feel', (v) => { state.feel = v; renderSeg('feel', v); saveSettings(); });
    // Off にしてもメロディは残し、表示と再生だけ止める。Calm / Lively / Busy を切り替えたときは作り直す
    if ($('melody')) {
      bindSeg('melody', (v) => {
        if (!MELODY_STYLES.includes(v) || v === state.melody) return;
        state.melody = v;
        if (v !== 'off' && M && tuneStyle !== v) {
          const before = snapshot();
          state.tune = newTune(state.locks);
          pushUndo(before);
        }
        render(false, v === 'off' ? null : 'tune');
      });
    }
    bindSeg('minorRef', (v) => { state.minorRef = v; render(false, null); });
    bindSeg('historyFilter', (v) => { state.historyFilter = v; renderSeg('historyFilter', v); renderHistory(); saveSettings(); });

    ['startTonic', 'randomKey'].forEach((id) => {
      $(id).addEventListener('change', (e) => { state[id] = e.target.checked; saveSettings(); });
    });

    $('bars').addEventListener('click', (e) => {
      const card = e.target.closest('.bar');
      if (!card) return;
      const i = Number(card.dataset.i);
      if (e.target.closest('.lock')) toggleLock(i);
      else if (e.target.closest('.undo')) undoOne(i);
      else if (e.target.closest('.reroll')) rerollOne(i);
      else if (e.target.closest('.tune')) { if (A.previewBar) A.previewBar(voicings()[i], basses()[i], state.tune[i], state.bpm); }
      else if (e.target.closest('.chord')) A.preview(voicings()[i], basses()[i]);
    });

    $('clearHistory').addEventListener('click', () => {
      saved = saved.filter((h, i) => i === 0 || h.fav);
      saveJson(STORE_HISTORY, saved);
      renderHistory();
    });
    bindSongs();

    // マウス・タッチで押したボタンからフォーカスを外し、ショートカットが効くようにする。
    // 選択欄は click で外すと開いたばかりのピッカーが閉じるため、マウスで選び終えた change のときだけ外す。
    let pointer = '';
    document.addEventListener('pointerdown', (e) => { pointer = e.pointerType || ''; }, true);
    document.addEventListener('keydown', () => { pointer = ''; }, true);
    document.addEventListener('click', (e) => {
      const el = pointer && e.target.closest && e.target.closest('button, input[type=checkbox]');
      if (el) el.blur();
    });
    document.addEventListener('change', (e) => {
      const el = pointer === 'mouse' && e.target.closest && e.target.closest('select');
      if (el) el.blur();
    });

    document.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest && e.target.closest('input, select, textarea, button, summary, a, [contenteditable]')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'Enter' || e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        roll();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        newMelody();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        newChords();
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        newDrums();
      } else if (/^[1-8]$/.test(e.key) && Number(e.key) <= state.bars) {
        toggleLock(Number(e.key) - 1);
      }
    });

    window.addEventListener('hashchange', () => {
      if (readHash()) {
        resetUndo();
        render(true);
      }
    });
  }

  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const mode = p.get('m');
    if (mode !== 'major' && mode !== 'minor') return false;
    const chords = T.decodeChords(mode, p.get('c'));
    const bars = p.has('b') ? Number(p.get('b')) : 4;
    if (!chords || !BAR_COUNTS.includes(bars) || chords.length !== bars) return false;
    const k = Number(p.get('k'));
    const t = Number(p.get('t'));
    const tune = M && p.get('mel') ? M.decode(p.get('mel'), bars) : null;
    if (T.encodeChords(chords) === T.encodeChords(state.chords)
      && mode === state.mode && k === state.keyPc && bars === state.bars
      && (!tune || tuneCode(tune) === tuneCode(state.tune))) return false;
    state.mode = mode;
    state.keyPc = Number.isInteger(k) ? T.mod(k, 12) : state.keyPc;
    state.bars = bars;
    if (t >= 50 && t <= 180) state.bpm = Math.round(t);
    state.chords = chords;
    state.locks = Array.from({ length: state.bars }, () => false);
    state.tune = savedTune(tune && p.get('mel'));
    return true;
  }

  function init() {
    if (!['major', 'minor'].includes(state.mode)) state.mode = 'major';
    state.keyPc = T.mod(Number(state.keyPc) || 0, 12);
    if (!readHash()) {
      randomizeKey();
      state.chords = T.generate(options(), [], []);
      state.tune = newTune([]);
    }
    resetUndo();
    bind();
    render(true);
    renderSongs();
  }

  init();
})();

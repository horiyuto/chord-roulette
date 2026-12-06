/* コードルーレット: 画面の動き */
(function () {
  'use strict';

  const T = window.ChordTheory;
  const A = window.ChordAudio;
  const BAR_COUNTS = [2, 4, 8];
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
    rhythm: 'eight',
    color: 'mix',
    outside: '0',
    feel: 'balanced',
    startTonic: false,
    lockDrums: false,
    minorRef: 'tonic',
    historyFilter: 'all',
    songId: 0,
  };

  const storedSettings = loadJson(STORE_SETTINGS, {});
  const state = Object.assign({}, defaults, storedSettings);
  if (!Object.hasOwn(T.FEELS, state.feel)) state.feel = defaults.feel;
  state.chords = [];
  state.bars = BAR_COUNTS.includes(Number(state.bars)) ? Number(state.bars) : 4;
  state.locks = Array.from({ length: state.bars }, () => false);
  const PARTS = ['chords', 'drums'];
  let chordsLocked = false;
  const muted = { chords: false, drums: false };
  let undo = [];
  let saved = loadJson(STORE_HISTORY, []);
  if (!Array.isArray(saved)) saved = [];
  let songs;
  let playingSection = null;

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

  // 小節ごとに、変わる前のコードを積んでおく（このページを開いている間だけ）
  function resetUndo() {
    undo = state.chords.map(() => []);
  }

  function snapshot() {
    return { keyPc: state.keyPc, chords: state.chords };
  }

  function pushUndo(before) {
    state.chords.forEach((c, i) => {
      const chord = before.chords[i];
      if (!chord || T.chordName(state.keyPc, state.mode, c) === T.chordName(before.keyPc, state.mode, chord)) return;
      undo[i] = (undo[i] || []).concat([{ keyPc: before.keyPc, chord }]).slice(-UNDO_MAX);
    });
  }

  function undoOne(i) {
    if (!undo[i] || !undo[i].length) return;
    const previous = undo[i].pop();
    state.chords = state.chords.slice();
    state.chords[i] = T.rebaseChord(previous.chord, previous.keyPc, state.keyPc, state.mode);
    render(false, i);
  }

  function roll() {
    if (chordsLocked && state.lockDrums) {
      toast('All parts locked');
      return;
    }
    const before = snapshot();
    if (!chordsLocked) {
      state.chords = T.generate(options(), state.chords, state.locks);
    }
    if (!state.lockDrums) shuffleDrums();
    pushUndo(before);
    render(true);
  }

  function newChords() {
    if (state.locks.every(Boolean)) {
      toast('All bars locked');
      return;
    }
    const before = snapshot();
    state.chords = T.generate(options(), state.chords, state.locks);
    pushUndo(before);
    render(true);
  }

  // ドラムのパターンだけを別のものへ（Style やコードは変えない）
  function shuffleDrums() {
    const select = $('rhythm');
    const values = Array.from(select.options).map((o) => o.value).filter((v) => v !== 'none' && v !== state.rhythm);
    if (!values.length) return;
    state.rhythm = values[Math.floor(Math.random() * values.length)];
    select.value = state.rhythm;
    renderTouchPicker('rhythm');
  }

  function newDrums() {
    shuffleDrums();
    renderLoopMeta();
    updateHash();
    saveSettings();
    const option = Array.from($('rhythm').options).find((o) => o.value === state.rhythm);
    if (option) toast(`🥁 ${option.textContent}`);
  }

  function togglePartLock(part) {
    if (part === 'drums') {
      state.lockDrums = !state.lockDrums;
      saveSettings();
    } else {
      chordsLocked = !chordsLocked;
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
    state.chords = T.generate(options(), [], []);
    resetUndo();
    render(true);
  }

  function setKey(keyPc) {
    state.chords = state.chords.map((chord, i) => state.locks[i]
      ? T.rebaseChord(chord, state.keyPc, keyPc, state.mode)
      : chord);
    state.keyPc = keyPc;
  }

  function rerollOne(i) {
    const locks = state.locks.map((_, j) => j !== i);
    const before = snapshot();
    state.chords = T.generate(options({ startTonic: false, avoid: { [i]: state.chords[i] } }), state.chords, locks);
    pushUndo(before);
    render(false, i);
  }

  // ---- 履歴 ----
  function currentEntry() {
    return { keyPc: state.keyPc, mode: state.mode, bars: state.bars, code: T.encodeChords(state.chords) };
  }

  function sameEntry(a, b) {
    return a.keyPc === b.keyPc && a.mode === b.mode && (a.bars || 4) === (b.bars || 4) && a.code === b.code;
  }

  function rememberCurrent() {
    const cur = currentEntry();
    if (saved.length && sameEntry(saved[0], cur)) return;
    const found = saved.find((h) => sameEntry(h, cur));
    if (found) {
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
    renderParts();
    renderSeg('minorRef', state.minorRef);
    renderSeg('historyFilter', state.historyFilter);
    $('bpm').value = state.bpm;
    $('bpmOut').textContent = state.bpm;
    $('startTonic').checked = state.startTonic;
    $('minorRef').closest('.field').hidden = state.mode !== 'minor';
    ['key', 'style', 'rhythm'].forEach(renderTouchPicker);
    renderLoopMeta();
  }

  function renderLoopMeta() {
    const rhythm = Array.from($('rhythm').options).find((o) => o.value === state.rhythm);
    $('loopMeta').textContent = `${state.bpm} BPM · ${state.rhythm === 'none' ? 'Drums off' : rhythm.textContent}`;
  }

  const cap = (part) => part[0].toUpperCase() + part.slice(1);

  // 古いページ（パートの欄がない HTML）では何もしない
  function renderParts() {
    PARTS.forEach((part) => {
      const lock = $(`lock${cap(part)}`);
      if (lock) {
        const locked = part === 'drums' ? state.lockDrums : chordsLocked;
        lock.setAttribute('aria-pressed', String(locked));
        lock.textContent = locked ? '🔒' : '🔓';
        lock.title = `${locked ? 'Unlock' : 'Lock'} ${part} (keep on shuffle)`;
      }
      const mute = $(`mute${cap(part)}`);
      if (mute) {
        mute.setAttribute('aria-pressed', String(muted[part]));
        mute.textContent = muted[part] ? '🔇' : '🔊';
        mute.title = `${muted[part] ? 'Unmute' : 'Mute'} ${part}`;
      }
    });
  }

  function renderBars(changedIndex) {
    const box = $('bars');
    box.dataset.count = String(state.chords.length);
    const ns = names(state.chords);
    $('loopChords').textContent = ns.join(' · ');
    const rs = romans(state.chords);
    box.innerHTML = '';
    state.chords.forEach((c, i) => {
      const card = document.createElement('article');
      card.className = 'bar';
      if (state.locks[i]) card.classList.add('locked');
      if (changedIndex === 'all' || changedIndex === i) card.classList.add('fresh');
      card.dataset.i = i;
      const n = i + 1;
      const canUndo = !!(undo[i] && undo[i].length);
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
        <div class="tag tag-${c.tag}">${T.tagLabel(c, state.mode, state.minorRef)}</div>`;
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
      li.querySelector('.load').addEventListener('click', () => {
        loadEntry(h);
        rememberSongKey();
      });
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
      style: e.style,
      rhythm: e.rhythm,
    });
    return p.toString();
  }

  function updateHash() {
    window.history.replaceState(null, '', `#${hashFor({ ...currentEntry(), ...backingSettings() })}`);
  }

  // ---- 歌詞とコード譜 ----
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const nextId = (list) => list.reduce((max, x) => Math.max(max, x.id), 0) + 1;
  const openSong = () => songs.find((s) => s.id === state.songId) || null;
  const sectionName = (sec, k) => sec.name || `Section ${k + 1}`;
  const ask = (message) => typeof window.confirm !== 'function' || window.confirm(message);
  const chordMark = /\[([^\[\]\r\n]+)\]/g;

  function optionOr(id, value, fallback) {
    return Array.from($(id).options).some((o) => o.value === value) ? value : fallback;
  }

  function chartFromLoop(chordNames, lyrics = []) {
    return chordNames.map((name, i) => (i ? (i % 4 ? ' ' : '\n') : '')
      + `[${name}]` + (typeof lyrics[i] === 'string' ? lyrics[i] : '')).join('');
  }

  function chartChords(sec) {
    return Array.from(sec.chart.matchAll(chordMark), ([, label]) => T.parseChordName(sec.keyPc, sec.mode, label));
  }

  function builderEntry(sec, chords) {
    if (!BAR_COUNTS.includes(chords.length) || !chords.every((c) => c && c.bassPc == null)) return null;
    return { ...sec, code: T.encodeChords(chords), bars: chords.length };
  }

  function cleanSection(x) {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.id) || !Number.isInteger(x.keyPc)) return null;
    if (x.mode !== 'major' && x.mode !== 'minor') return null;
    const keyPc = T.mod(x.keyPc, 12);
    let chart = x.chart;
    if (typeof chart !== 'string') {
      const chords = typeof x.code === 'string' && T.decodeChords(x.mode, x.code);
      if (!chords || !BAR_COUNTS.includes(chords.length)) return null;
      chart = chartFromLoop(chords.map((c) => T.chordName(keyPc, x.mode, c)), Array.isArray(x.lyrics) ? x.lyrics : []);
    }
    return {
      id: x.id,
      name: typeof x.name === 'string' ? x.name : '',
      keyPc,
      mode: x.mode,
      chart,
      bpm: Number(x.bpm) >= 50 && Number(x.bpm) <= 180 ? Math.round(Number(x.bpm)) : defaults.bpm,
      style: optionOr('style', x.style, optionOr('style', state.style, defaults.style)),
      rhythm: optionOr('rhythm', x.rhythm, optionOr('rhythm', state.rhythm, defaults.rhythm)),
    };
  }

  function cleanSong(x) {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.id) || !Array.isArray(x.sections)) return null;
    const ids = new Set();
    const sections = x.sections.map(cleanSection).filter((s) => s && !ids.has(s.id) && ids.add(s.id));
    const key = Number.isInteger(x.keyPc) && ['major', 'minor'].includes(x.mode) ? x : sections[0] || state;
    return {
      id: x.id,
      title: typeof x.title === 'string' ? x.title : '',
      at: Number(x.at) || 0,
      keyPc: T.mod(key.keyPc, 12), mode: key.mode, sections,
    };
  }

  function loadSongs() {
    const list = loadJson(STORE_SONGS, []);
    const ids = new Set();
    return Array.isArray(list) ? list.map(cleanSong).filter((s) => s && !ids.has(s.id) && ids.add(s.id)) : [];
  }

  function saveSongs(song) {
    if (song) song.at = Date.now();
    const saved = saveJson(STORE_SONGS, songs);
    if (!saved) toast("Couldn't save in this browser");
    return saved;
  }

  function createSong() {
    const song = { id: nextId(songs), title: '', at: 0, keyPc: state.keyPc, mode: state.mode, sections: [] };
    songs.push(song);
    return song;
  }

  function sameKey(source) {
    return source.keyPc === state.keyPc && source.mode === state.mode;
  }

  function rememberSongKey() {
    const song = openSong();
    if (!song || sameKey(song)) return;
    if (playingSection) togglePlay();
    song.keyPc = state.keyPc;
    song.mode = state.mode;
    for (const sec of song.sections) {
      if (sec.chart.match(chordMark)) continue;
      sec.keyPc = song.keyPc;
      sec.mode = song.mode;
      const editor = $('songs').querySelector(`.sheet[data-sec="${sec.id}"]`);
      if (editor) {
        editor.querySelector('.chord-palette').innerHTML = chordPaletteHtml(sec);
        editor.querySelector('.section-meta').textContent = sectionMeta(sec);
      }
    }
    saveSongs(song);
  }

  function restoreSongKey(song) {
    if (!song || sameKey(song)) return;
    state.keyPc = song.keyPc;
    state.mode = song.mode;
    newProgression();
  }

  function backingSettings() {
    const { keyPc, mode, bpm, style, rhythm } = state;
    return { keyPc, mode, bpm, style, rhythm };
  }

  function addSection(song, chart) {
    const n = song.sections.length;
    const sec = { id: nextId(song.sections), name: SECTION_NAMES[n] || `Section ${n + 1}`, ...backingSettings(), chart };
    song.sections.push(sec);
    return sec;
  }

  function sheetText(song) {
    const base = String(location.href || '').split('#')[0];
    const lines = [song.title || 'Untitled'];
    song.sections.forEach((sec, k) => {
      lines.push('', `${sectionName(sec, k)} (${T.keyLabel(sec.keyPc, sec.mode)}, ${sec.bpm} BPM)`, sec.chart);
      const entry = builderEntry(sec, chartChords(sec));
      if (entry) lines.push(`${base}#${hashFor(entry)}`);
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
    return `<button type="button" class="btn" data-act="new">New song</button>
      ${items ? `<details class="library"><summary>Saved songs (${songs.length})</summary><ol class="song-list">${items}</ol></details>` : ''}
      <p class="note">Saved in this browser only.</p>`;
  }

  function chartHtml(chart) {
    if (!chart) return '<p class="chart-empty">Your chord sheet will appear here.</p>';
    return chart.split('\n').map((line) => {
      const parts = line.split(chordMark);
      const cell = (label, lyric) => `<span class="chart-cell">${label
        ? `<button type="button" class="sheet-chord" data-act="chord" data-label="${esc(label)}" title="Preview ${esc(label)}">${esc(label)}</button>`
        : ''}<span class="chart-lyric">${esc(lyric)}</span></span>`;
      let row = parts[0] ? cell('', parts[0]) : '';
      for (let i = 1; i < parts.length; i += 2) row += cell(parts[i], parts[i + 1]);
      return `<div class="chart-line">${row}</div>`;
    }).join('');
  }

  function chordPaletteHtml(sec) {
    const common = T.diatonicChords(sec.mode, 'triad').map((c) => T.chordName(sec.keyPc, sec.mode, c));
    return common.map((label) => `<button type="button" class="btn small" data-act="insert" data-label="${label}" aria-label="Insert ${label}">${label}</button>`).join('');
  }

  const sectionMeta = (sec) => `${T.keyLabel(sec.keyPc, sec.mode)} · ${sec.bpm} BPM`;

  function sectionHtml(sec, k, count, editing) {
    const name = esc(sectionName(sec, k));
    const tool = (act, label, off) => `<button type="button" class="btn small" data-act="${act}"${off ? ' disabled' : ''}>${label}</button>`;
    const active = playingSection === sec;
    return `<section class="sheet" data-sec="${sec.id}">
        <details class="chart-editor"${editing ? ' open' : ''}><summary><span class="section-label">${name}</span></summary>
          <textarea class="chart-source" data-field="chart" aria-label="Lyrics and chords: ${name}" rows="3" placeholder="[C]Lyrics [Am]go here">
${esc(sec.chart)}</textarea>
          ${tool('load', active ? 'Stop section' : 'Play section')}
          <details class="editor-tools"><summary>Insert chord</summary>
            <div class="chord-palette" role="group" aria-label="Insert a chord">${chordPaletteHtml(sec)}</div>
            <p class="note">Or type a chord in brackets, like [C].</p>
          </details>
          <details class="editor-tools"><summary>Section options</summary>
            <label class="field">Name <input type="text" class="sec-name" data-field="name" value="${esc(sec.name)}" placeholder="Section ${k + 1}" maxlength="40" autocomplete="off"></label>
            <p class="note section-meta">${sectionMeta(sec)}</p>
            <div class="song-actions">${tool('replace', 'Replace chords with loop')}${tool('up', 'Move up', k === 0)}${tool('down', 'Move down', k === count - 1)}${tool('remove', 'Remove section')}</div>
          </details>
        </details>
      </section>`;
  }

  function scoreHtml(song) {
    if (!song) {
      return `<h3 class="score-title">Current loop</h3>
        <div class="loop-score">${chartHtml(chartFromLoop(names(state.chords)))}</div>`;
    }
    const sections = song.sections.map((sec, k) => `<section class="score-section" data-sec="${sec.id}">
        <h4 class="score-name">${esc(sectionName(sec, k))}</h4>
        <div class="chart-lines">${chartHtml(sec.chart)}</div>
      </section>`).join('');
    return `<h3 class="score-title">${esc(song.title) || 'Untitled'}</h3>
      ${sections || '<p class="chart-empty">Add a section to start your chord sheet.</p>'}`;
  }

  function songHtml(song, text, editId = song.sections[0]?.id) {
    const sections = song.sections.map((sec, k) => sectionHtml(sec, k, song.sections.length, editId === sec.id)).join('');
    return `<div class="song-editor">
      <div class="song-head">
        <button type="button" class="icon" data-act="back" title="All songs" aria-label="All songs">←</button>
        <input type="text" class="song-title" data-field="title" value="${esc(song.title)}" placeholder="Untitled" aria-label="Song title" maxlength="80" autocomplete="off">
        <details class="song-options"><summary>Song options</summary>
          <div class="song-actions"><button type="button" class="btn small" data-act="copy">Copy sheet</button>
          <button type="button" class="btn small" data-act="deleteSong">Delete song</button></div>
        </details>
      </div>
      ${text ? `<textarea class="sheet-text" readonly rows="8" aria-label="Chord sheet">${esc(text)}</textarea>` : ''}
      ${sections}
      <div class="song-actions"><button type="button" class="btn" data-act="blank">＋ Blank section</button>
        <button type="button" class="btn" data-act="build">Find a backing loop</button></div>
      </div>`;
  }

  function renderSongs(text, editId) {
    const box = $('songs');
    if (!box) return;
    const song = openSong();
    const view = song ? 'editor' : 'list';
    if (box.dataset.view !== view) {
      $('loopBuilder').open = !song;
      box.dataset.view = view;
    }
    box.innerHTML = song ? songHtml(song, text, editId) : songListHtml();
    $('score').innerHTML = scoreHtml(song);
  }

  function openSongView(id, editId) {
    if (playingSection && id !== state.songId) togglePlay();
    if (id !== state.songId) $('scorePane').scrollTop = 0;
    state.songId = id;
    restoreSongKey(openSong());
    saveSettings();
    renderSongs(null, editId);
  }

  function showLoopBuilder() {
    const builder = $('loopBuilder');
    if (!builder) return;
    builder.open = true;
    if (builder.scrollIntoView) builder.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function addLoopToSong(song) {
    const target = song || createSong();
    const sec = addSection(target, chartFromLoop(names(state.chords)));
    const stored = saveSongs(target);
    openSongView(target.id, sec.id);
    $('loopBuilder').open = false;
    const workspace = $('songs');
    if (workspace && workspace.scrollIntoView) workspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (stored) toast(`Added: ${sec.name}`);
  }

  function songAction(act, btn, song, sec) {
    if (act === 'new') {
      const fresh = createSong();
      const verse = addSection(fresh, '');
      saveSongs(fresh);
      openSongView(fresh.id, verse.id);
    } else if (act === 'open') {
      openSongView(Number(btn.dataset.song));
    } else if (act === 'back') {
      openSongView(0);
    } else if (!song) {
      /* 曲を開いていないときは、以下の操作はしない */
    } else if (act === 'blank') {
      const section = addSection(song, '');
      saveSongs(song);
      renderSongs(null, section.id);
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
    if (act === 'insert') {
      const area = btn.closest('[data-sec]').querySelector('.chart-source');
      area.setRangeText(`[${btn.dataset.label}]`, area.selectionStart, area.selectionStart, 'end');
      area.focus();
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (act === 'load') {
      if (playingSection === sec) return togglePlay();
      const chords = chartChords(sec);
      if (!chords.length) return toast('Add a chord in brackets to play this section');
      if (!chords.every(Boolean)) return toast('This sheet contains a chord that cannot be played');
      if (A.Player.playing) togglePlay();
      // 別のキーで書いたセクションの試聴は、次の提案に使うキーを変えない。
      const entry = sameKey(sec) && builderEntry(sec, chords);
      if (entry) {
        state.bpm = sec.bpm;
        state.rhythm = sec.rhythm;
        state.style = sec.style;
        loadEntry(entry);
      }
      const backing = entry ? null : {
        bpm: sec.bpm, style: sec.style, rhythm: sec.rhythm,
        voicings: T.voiceProgression(sec.keyPc, chords, true), bass: chords.map((c) => T.bassNote(sec.keyPc, c)),
      };
      playingSection = sec;
      A.Player.start(entry ? playState : () => backing, (i) => {
        if (entry) highlight(i);
        if (playingSection) highlightSection(playingSection, i);
      });
      renderPlayback();
      return;
    }
    if (act === 'replace') {
      if (!ask(`Replace the chords in ${sectionName(sec, k)} with the current loop? Your lyrics will stay.`)) return;
      if (playingSection === sec) togglePlay();
      const labels = names(state.chords);
      let i = 0;
      sec.chart = sec.chart.replace(chordMark, () => i < labels.length ? `[${labels[i++]}]` : '');
      if (i < labels.length) {
        const rest = chartFromLoop(labels.slice(i));
        sec.chart = i ? `${sec.chart}\n${rest}` : rest + sec.chart;
      }
      Object.assign(sec, backingSettings());
    } else if (act === 'up' || act === 'down') {
      const to = act === 'up' ? k - 1 : k + 1;
      if (to < 0 || to >= song.sections.length) return;
      song.sections.splice(k, 1);
      song.sections.splice(to, 0, sec);
    } else if (act === 'remove') {
      if (!ask(`Remove ${sectionName(sec, k)}?`)) return;
      if (playingSection === sec) togglePlay();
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
    const output = $('score');
    output.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act="chord"]');
      if (!btn) return;
      const holder = btn.closest('[data-sec]');
      const source = holder ? openSong()?.sections.find((s) => s.id === Number(holder.dataset.sec)) : state;
      if (!source) return;
      const c = T.parseChordName(source.keyPc, source.mode, btn.dataset.label);
      if (!c) return toast(`No preview for ${btn.dataset.label}`);
      A.preview(T.voiceChord(T.rootPc(source.keyPc, c), T.QUALITIES[c.q].iv, null, true), T.bassNote(source.keyPc, c));
    });
    for (const [button, target] of [['viewScore', 'scorePane'], ['backToEditor', 'songsHeading']]) {
      $(button).addEventListener('click', () => {
        $(target).focus({ preventScroll: true });
        $(target).scrollIntoView({ block: 'start' });
      });
    }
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
        output.querySelector('.score-title').textContent = value || 'Untitled';
      } else {
        const holder = el.closest('[data-sec]');
        const sec = holder && song.sections.find((s) => s.id === Number(holder.dataset.sec));
        if (!sec) return;
        const score = output.querySelector(`.score-section[data-sec="${sec.id}"]`);
        if (field === 'name') {
          sec.name = value;
          const name = sectionName(sec, song.sections.indexOf(sec));
          score.querySelector('.score-name').textContent = name;
          holder.querySelector('.section-label').textContent = name;
          holder.querySelector('.chart-source').setAttribute('aria-label', `Lyrics and chords: ${name}`);
        } else if (field === 'chart') {
          if (playingSection === sec && String(sec.chart.match(chordMark)) !== String(value.match(chordMark))) togglePlay();
          sec.chart = value;
          score.querySelector('.chart-lines').innerHTML = chartHtml(value);
        } else return;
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
      if (playingSection) togglePlay();
      songs = loadSongs();
      restoreSongKey(openSong());
      renderSongs();
    });
  }

  function render(all, changedIndex) {
    rememberCurrent();
    renderControls();
    renderBars(all ? 'all' : changedIndex);
    renderDiatonic();
    renderHistory();
    if ($('songs').dataset.view === 'list') $('score').innerHTML = scoreHtml(null);
    updateHash();
    saveSettings();
  }

  // ---- 再生 ----
  function playState() {
    return {
      bpm: state.bpm, style: state.style, rhythm: state.rhythm, voicings: voicings(), bass: basses(),
    };
  }

  function highlight(i) {
    document.querySelectorAll('.bar').forEach((el) => {
      el.classList.toggle('now', Number(el.dataset.i) === i);
    });
    document.querySelectorAll('.loop-score .sheet-chord').forEach((el, bar) => el.classList.toggle('now', bar === i));
  }

  function highlightSection(sec, bar) {
    document.querySelectorAll(`[data-sec="${sec.id}"] .sheet-chord`).forEach((el, i) => {
      el.classList.toggle('now', i === bar);
    });
  }

  function togglePlay() {
    if (A.Player.playing) {
      A.Player.stop();
      if (playingSection) highlightSection(playingSection, -1);
      playingSection = null;
      highlight(-1);
    } else {
      A.Player.start(playState, highlight);
    }
    renderPlayback();
  }

  function renderPlayback() {
    const play = $('play');
    const action = A.Player.playing ? 'Stop' : 'Play';
    play.textContent = action;
    play.title = `${action} (Space)`;
    play.classList.toggle('playing', A.Player.playing);
    document.querySelectorAll('#songs [data-act="load"]').forEach((btn) => {
      const active = playingSection && Number(btn.closest('[data-sec]').dataset.sec) === playingSection.id;
      btn.textContent = active ? 'Stop section' : 'Play section';
    });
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
      rememberSongKey();
      pushUndo(before);
      render(false, null);
    });
    bindSeg('mode', (v) => {
      if (v === state.mode) return;
      state.mode = v;
      rememberSongKey();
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
      renderLoopMeta();
    });
    $('bpm').addEventListener('change', () => {
      updateHash();
      saveSettings();
    });
    for (const id of ['style', 'rhythm']) {
      bindPicker(id, (value) => {
        state[id] = value;
        renderTouchPicker(id);
        renderLoopMeta();
        updateHash();
        saveSettings();
      });
    }
    bindSeg('color', (v) => { state.color = v; renderSeg('color', v); renderDiatonic(); saveSettings(); });
    bindSeg('outside', (v) => { state.outside = v; renderSeg('outside', v); saveSettings(); });
    bindSeg('feel', (v) => { state.feel = v; renderSeg('feel', v); saveSettings(); });
    bindSeg('minorRef', (v) => { state.minorRef = v; render(false, null); });
    bindSeg('historyFilter', (v) => { state.historyFilter = v; renderSeg('historyFilter', v); renderHistory(); saveSettings(); });

    $('startTonic').addEventListener('change', (e) => {
      state.startTonic = e.target.checked;
      saveSettings();
    });

    $('bars').addEventListener('click', (e) => {
      const card = e.target.closest('.bar');
      if (!card) return;
      const i = Number(card.dataset.i);
      if (e.target.closest('.lock')) toggleLock(i);
      else if (e.target.closest('.undo')) undoOne(i);
      else if (e.target.closest('.reroll')) rerollOne(i);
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
        rememberSongKey();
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
    const style = optionOr('style', p.get('style'), state.style);
    const rhythm = optionOr('rhythm', p.get('rhythm'), state.rhythm);
    const bpm = t >= 50 && t <= 180 ? Math.round(t) : state.bpm;
    if (T.encodeChords(chords) === T.encodeChords(state.chords)
      && mode === state.mode && k === state.keyPc && bars === state.bars
      && bpm === state.bpm && style === state.style && rhythm === state.rhythm) return false;
    state.mode = mode;
    state.keyPc = Number.isInteger(k) ? T.mod(k, 12) : state.keyPc;
    state.bars = bars;
    Object.assign(state, { bpm, style, rhythm });
    state.chords = chords;
    state.locks = Array.from({ length: state.bars }, () => false);
    return true;
  }

  function init() {
    if (!['major', 'minor'].includes(state.mode)) state.mode = 'major';
    state.keyPc = T.mod(Number(state.keyPc) || 0, 12);
    songs = loadSongs();
    const song = openSong();
    if (!readHash()) {
      if (song) {
        state.keyPc = song.keyPc;
        state.mode = song.mode;
      } else if (!Number.isInteger(storedSettings.keyPc)) {
        state.keyPc = Math.floor(Math.random() * 12);
      }
      state.chords = T.generate(options(), [], []);
    } else if (song && !sameKey(song)) {
      // 別キーの共有リンクを開いても、編集中だった曲のキーは上書きしない。
      state.songId = 0;
    }
    resetUndo();
    bind();
    render(true);
    renderSongs();
  }

  init();
})();

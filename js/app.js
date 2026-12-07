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
  let playing = null; // 曲の再生中: { part: null（曲全体）| 見出しの番号, labels }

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
    rememberSongSettings();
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
    window.history.replaceState(null, '', `#${hashFor({ ...currentEntry(), ...settingsOf(state) })}`);
  }

  // ---- 歌詞とコード譜 ----
  // 曲は 1 つのテキスト。`# サビ` の行で区切り、キー・テンポ・リズムは曲全体で共有する。
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const nextId = (list) => list.reduce((max, x) => Math.max(max, x.id), 0) + 1;
  const openSong = () => songs.find((s) => s.id === state.songId) || null;
  const ask = (message) => typeof window.confirm !== 'function' || window.confirm(message);
  const chordMark = /\[([^\[\]\r\n]+)\]/g;
  const headingMark = /^\s*[#＃]+\s*(.*?)\s*$/;
  const SONG_SETTINGS = ['keyPc', 'mode', 'bpm', 'style', 'rhythm'];
  const settingsOf = (x) => Object.fromEntries(SONG_SETTINGS.map((k) => [k, x[k]]));
  const sameSettings = (x) => SONG_SETTINGS.every((k) => x[k] === state[k]);
  const sameKey = (a, b) => a.keyPc === b.keyPc && a.mode === b.mode;

  function optionOr(id, value, fallback) {
    return Array.from($(id).options).some((o) => o.value === value) ? value : fallback;
  }

  function cleanBpm(value, fallback) {
    const n = Number(value);
    return n >= 50 && n <= 180 ? Math.round(n) : fallback;
  }

  function chartFromLoop(chordNames, lyrics = []) {
    return chordNames.map((name, i) => (i ? (i % 4 ? ' ' : '\n') : '')
      + `[${name}]` + (typeof lyrics[i] === 'string' ? lyrics[i] : '')).join('');
  }

  // 以前のセクション別の保存形式（コード番号と歌詞の配列も含む）を読む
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
      bpm: cleanBpm(x.bpm, defaults.bpm),
      style: x.style,
      rhythm: x.rhythm,
    };
  }

  function cleanSong(x) {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.id)) return null;
    let chart = x.chart;
    let first = null;
    if (typeof chart !== 'string') {
      if (!Array.isArray(x.sections)) return null;
      const ids = new Set();
      const sections = x.sections.map(cleanSection).filter((s) => s && !ids.has(s.id) && ids.add(s.id));
      first = sections[0] || null;
      chart = sections.map((sec, k) => `# ${sec.name || `Section ${k + 1}`}\n${sec.chart}`).join('\n\n');
    }
    const from = (k) => (x[k] != null ? x[k] : first ? first[k] : state[k]);
    const key = Number.isInteger(x.keyPc) && ['major', 'minor'].includes(x.mode) ? x : first || state;
    return {
      id: x.id,
      title: typeof x.title === 'string' ? x.title : '',
      at: Number(x.at) || 0,
      keyPc: T.mod(key.keyPc, 12),
      mode: key.mode,
      bpm: cleanBpm(from('bpm'), cleanBpm(state.bpm, defaults.bpm)),
      style: optionOr('style', from('style'), optionOr('style', state.style, defaults.style)),
      rhythm: optionOr('rhythm', from('rhythm'), optionOr('rhythm', state.rhythm, defaults.rhythm)),
      chart,
    };
  }

  function loadSongs() {
    const list = loadJson(STORE_SONGS, []);
    const ids = new Set();
    return Array.isArray(list) ? list.map(cleanSong).filter((s) => s && !ids.has(s.id) && ids.add(s.id)) : [];
  }

  function saveSongs(song) {
    if (song) song.at = Date.now();
    const stored = saveJson(STORE_SONGS, songs);
    if (!stored) toast("Couldn't save in this browser");
    return stored;
  }

  // 何も開いていないときは、書き始めた時点で曲を作る
  function ensureSong() {
    let song = openSong();
    if (!song) {
      song = { id: nextId(songs), title: '', at: 0, ...settingsOf(state), chart: '' };
      songs.push(song);
      state.songId = song.id;
      saveSettings();
    }
    return song;
  }

  // キー・テンポ・リズムを変えたら、開いている曲にも反映する
  function rememberSongSettings() {
    const song = openSong();
    if (!song || sameSettings(song)) return;
    Object.assign(song, settingsOf(state));
    saveSongs(song);
    $('score').innerHTML = scoreHtml(song);
  }

  function restoreSongSettings(song) {
    if (!song || sameSettings(song)) return;
    const keyChanged = !sameKey(song, state);
    Object.assign(state, settingsOf(song));
    if (keyChanged) newProgression();
    else render(false, null);
  }

  // 見出しの前の部分（番号 0）と、見出しごとの部分に分ける
  function songParts(chart) {
    const parts = [{ name: '', lines: [] }];
    String(chart).split('\n').forEach((line) => {
      const heading = line.match(headingMark);
      if (heading) parts.push({ name: heading[1] || `Section ${parts.length}`, lines: [] });
      else parts[parts.length - 1].lines.push(line);
    });
    return parts.map((part) => {
      const text = part.lines.join('\n').replace(/\s+$/, '');
      return { name: part.name, text, labels: Array.from(text.matchAll(chordMark), (m) => m[1]) };
    });
  }

  function playLabels(song, part) {
    const parts = songParts(song.chart);
    return part == null ? parts.flatMap((p) => p.labels) : (parts[part] ? parts[part].labels : []);
  }

  const songMeta = (song) => `Key ${T.keyLabel(song.keyPc, song.mode)} · ${song.bpm} BPM`;

  function sheetText(song) {
    return [song.title || 'Untitled', songMeta(song), '', song.chart.replace(/\s+$/, '')].join('\n');
  }

  // クリップボードが使えないときは、コピー用のテキストを表示して選択しておく
  function copyText(text, done) {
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
    Promise.resolve().then(() => clip.writeText(text)).then(() => toast(done), showText);
  }

  // ---- Suno へ渡す ----
  // Suno は [ ] をセクション名として読むので、歌詞からはコードを消し、見出しを [Verse] などにする
  const SUNO_SECTIONS = [
    ['ラスサビ', 'Final Chorus'], ['大サビ', 'Final Chorus'], ['サビ', 'Chorus'],
    ['Aメロ', 'Verse'], ['Bメロ', 'Pre-Chorus'], ['Cメロ', 'Bridge'],
    ['イントロ', 'Intro'], ['間奏', 'Interlude'], ['アウトロ', 'Outro'],
  ];
  const SUNO_RHYTHM = {
    eight: 'pop rock', sixteen: 'pop, 16th-note groove', four: 'dance pop, four-on-the-floor', half: 'half-time groove',
    shuffle: 'shuffle', ballad: 'ballad', triplet: 'triplet-feel ballad', disco: 'disco', funk: 'funk',
    hiphop: 'hip-hop', trap: 'trap', reggaeton: 'reggaeton', jazz: 'jazz swing', bossa: 'bossa nova', reggae: 'reggae',
  };
  const SUNO_SOUND = { pad: 'synth pad', strum: 'acoustic guitar', alberti: 'classical piano' };

  function sunoTag(name) {
    const plain = name.normalize('NFKC').replace(/[\[\]]/g, '').trim();
    const hit = SUNO_SECTIONS.find(([ja]) => plain.toLowerCase().startsWith(ja.toLowerCase()));
    if (!hit) return plain;
    const rest = plain.slice(hit[0].length).trim();
    return rest ? `${hit[1]} ${rest}` : hit[1];
  }

  function sunoLyrics(song) {
    let sung = false;
    const blocks = songParts(song.chart).map((part, k) => {
      const lines = [];
      part.text.split('\n').forEach((line) => {
        const words = line.replace(chordMark, '').replace(/[\[\]]/g, '').replace(/[ \t]+/g, ' ').trim();
        if (words) lines.push(words);
        else if (!line.trim() && lines.length && lines[lines.length - 1]) lines.push('');
      });
      while (lines.length && !lines[lines.length - 1]) lines.pop();
      if (lines.length) sung = true;
      return (k ? [`[${sunoTag(part.name)}]`] : []).concat(lines).join('\n');
    }).filter(Boolean);
    return sung ? blocks.join('\n\n') : '';
  }

  function sunoStyle(song) {
    return [
      SUNO_RHYTHM[song.rhythm], SUNO_SOUND[song.style] || 'piano', song.rhythm === 'none' && 'no drums',
      `${song.bpm} BPM`, T.keyLabel(song.keyPc, song.mode),
    ].filter(Boolean).join(', ');
  }

  // 曲（または 1 つの見出しの部分）のコードを伴奏の音に直す。読めないコードがあれば知らせて null を返す
  function songBacking(song, part) {
    const labels = song ? playLabels(song, part) : [];
    if (!labels.length) {
      toast(`Add a chord in brackets to play this ${part == null ? 'song' : 'section'}`);
      return null;
    }
    const chords = labels.map((label) => T.parseChordName(song.keyPc, song.mode, label));
    const bad = labels.find((_, i) => !chords[i]);
    if (bad) {
      toast(`Can't play [${bad}]`);
      return null;
    }
    return {
      labels, voicings: T.voiceProgression(song.keyPc, chords, true), bass: chords.map((c) => T.bassNote(song.keyPc, c)),
    };
  }

  // 書き出し中はボタンを押せなくして「Making WAV…」と出す（長い曲だと数秒〜数十秒かかる）
  function downloadBacking(song, btn) {
    const backing = songBacking(song, null);
    if (!backing) return;
    const label = btn.textContent;
    const finish = (message) => {
      btn.disabled = false;
      btn.textContent = label;
      toast(message);
    };
    btn.disabled = true;
    btn.textContent = 'Making WAV…';
    const sound = { bpm: song.bpm, style: song.style, rhythm: song.rhythm, voicings: backing.voicings, bass: backing.bass };
    Promise.resolve().then(() => A.renderSong(sound)).then((blob) => {
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(song.title.trim() || 'Untitled').replace(/[\\/:*?"<>|]+/g, '_')} - backing.wav`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      finish('Backing track saved');
    }, () => finish("Couldn't make the backing track in this browser"));
  }

  function chartHtml(chart) {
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

  function chordPaletteHtml() {
    const common = T.diatonicChords(state.mode, 'triad').map((c) => T.chordName(state.keyPc, state.mode, c));
    return common.map((label) => `<button type="button" class="btn small" data-act="insert" data-label="${label}" aria-label="Insert ${label}">${label}</button>`).join('');
  }

  function partButton(part, name) {
    const on = !!playing && playing.part === part;
    return `<button type="button" class="part-play" data-act="playPart" data-part="${part}" data-name="${esc(name)}" aria-label="${on ? 'Stop' : 'Play'} ${esc(name)}">${on ? '■' : '▶'}</button>`;
  }

  function scoreHtml(song) {
    if (!song) {
      return `<h3 class="score-title">Current loop</h3>
        <div class="loop-score">${chartHtml(chartFromLoop(names(state.chords)))}</div>`;
    }
    const sections = songParts(song.chart).map((part, k) => {
      if (!k && !part.text) return '';
      const head = k ? `<h4 class="score-name"><span>${esc(part.name)}</span>${part.labels.length ? partButton(k, part.name) : ''}</h4>` : '';
      return `<section class="score-section" data-part="${k}">${head}${part.text ? `<div class="chart-lines">${chartHtml(part.text)}</div>` : ''}</section>`;
    }).join('');
    return `<h3 class="score-title">${esc(song.title) || 'Untitled'}</h3>
      <p class="score-meta">${songMeta(song)}</p>
      ${sections || '<p class="chart-empty">Your chord sheet will appear here.</p>'}`;
  }

  function songMenuHtml(song) {
    const items = songs.slice().sort((a, b) => b.at - a.at).map((s) => `<li><button type="button" class="song-open" data-act="open" data-song="${s.id}"${s === song ? ' aria-current="true"' : ''}>
          <span class="song-name">${esc(s.title) || 'Untitled'}</span>
          <span class="song-meta">${T.keyLabel(s.keyPc, s.mode)}${s.at ? ` · ${formatDate(s.at)}` : ''}</span>
        </button></li>`).join('');
    const tool = (act, label) => `<button type="button" class="btn small" data-act="${act}">${label}</button>`;
    return `<div class="song-actions">${tool('new', 'New song')}${song ? tool('copy', 'Copy sheet') + tool('deleteSong', 'Delete song') : ''}</div>
      ${items ? `<ol class="song-list">${items}</ol>` : ''}
      <p class="note">Saved in this browser only.</p>`;
  }

  function sunoHtml() {
    const tool = (act, label) => `<button type="button" class="btn small" data-act="${act}">${label}</button>`;
    return `<details class="song-menu"><summary>Make it a song with Suno</summary><div class="suno-body">
        <div class="song-actions">${tool('downloadWav', 'Download backing (WAV)')}${tool('copyLyrics', 'Copy lyrics')}${tool('copyStyle', 'Copy style')}</div>
        <p class="note">In <a href="https://suno.com/create" target="_blank" rel="noopener">Suno</a>, upload the WAV, choose Remix → Add Vocals, then paste the lyrics and style. Add Vocals needs a paid Suno plan.</p>
      </div></details>`;
  }

  function songHtml(song, text) {
    const playingSong = !!playing && playing.part === null;
    return `<input type="text" class="song-title" data-field="title" value="${esc(song ? song.title : '')}" placeholder="Song title" aria-label="Song title" maxlength="80" autocomplete="off">
      <div class="chord-palette" role="group" aria-label="Insert a chord">${chordPaletteHtml()}</div>
      <textarea class="chart-source" data-field="chart" rows="12" aria-label="Lyrics and chords" placeholder="# Verse&#10;[C]Write your [Am]lyrics here&#10;&#10;# Chorus&#10;[F]...">
${esc(song ? song.chart : '')}</textarea>
      <p class="note">Chords go in brackets like [C]. Start a line with # to name a section.</p>
      <div class="song-actions"><button type="button" class="btn" data-act="playSong">${playingSong ? 'Stop song' : 'Play song'}</button></div>
      ${text ? `<textarea class="sheet-text" readonly rows="8" aria-label="Text to copy">${esc(text)}</textarea>` : ''}
      ${sunoHtml()}
      <details class="song-menu"><summary>Songs</summary><div class="song-menu-body">${songMenuHtml(song)}</div></details>`;
  }

  function renderSongs(text) {
    const box = $('songs');
    if (!box) return;
    const song = openSong();
    box.innerHTML = songHtml(song, text);
    $('score').innerHTML = scoreHtml(song);
  }

  function openSongView(id) {
    const current = openSong();
    if (id !== state.songId) {
      if (playing) togglePlay();
      // 何も書かなかった曲は残さない
      if (current && !current.title.trim() && !current.chart.trim()) {
        songs = songs.filter((s) => s !== current);
        saveSongs();
      }
      $('scorePane').scrollTop = 0;
      state.songId = id;
      restoreSongSettings(openSong());
      saveSettings();
    }
    renderSongs();
  }

  function addLoopToSong() {
    const song = ensureSong();
    const parts = songParts(song.chart);
    const used = new Set(parts.map((p) => p.name.toLowerCase()));
    let name = SECTION_NAMES.find((s) => !used.has(s.toLowerCase()));
    for (let n = parts.length; !name; n++) {
      if (!used.has(`section ${n}`)) name = `Section ${n}`;
    }
    const body = song.chart.replace(/\s+$/, '');
    song.chart = `${body}${body ? '\n\n' : ''}# ${name}\n${chartFromLoop(names(state.chords))}`;
    const stored = saveSongs(song);
    renderSongs();
    const area = $('songs').querySelector('.chart-source');
    if (area) area.scrollTop = area.scrollHeight;
    if (stored) toast(`Added: ${name}`);
  }

  function playSong(part) {
    if (playing && playing.part === part) return togglePlay();
    const backing = songBacking(openSong(), part);
    if (!backing) return;
    if (A.Player.playing) togglePlay();
    playing = { part, labels: String(backing.labels) };
    // テンポ・リズムは再生中に変えてもすぐ反映する
    A.Player.start(() => ({
      bpm: state.bpm, style: state.style, rhythm: state.rhythm, voicings: backing.voicings, bass: backing.bass,
    }), highlightSong);
    renderPlayback();
  }

  // 入力中はエディタを描き直さず、右の譜面と曲の一覧だけ更新する（フォーカスやカーソル位置を保つ）
  function editField(el) {
    const field = el && el.dataset && el.dataset.field;
    if (field !== 'title' && field !== 'chart') return;
    const value = String(el.value);
    if (!value && !openSong()) return;
    const song = ensureSong();
    song[field] = value;
    if (playing && String(playLabels(song, playing.part)) !== playing.labels) togglePlay();
    saveSongs(song);
    $('score').innerHTML = scoreHtml(song);
    const menu = $('songs').querySelector('.song-menu-body');
    if (menu) menu.innerHTML = songMenuHtml(song);
  }

  function songAction(act, btn) {
    const song = openSong();
    const box = $('songs');
    if (act === 'new') {
      openSongView(0);
      const area = box.querySelector('.chart-source');
      if (area) area.focus();
    } else if (act === 'open') {
      openSongView(Number(btn.dataset.song));
    } else if (act === 'insert') {
      const area = box.querySelector('.chart-source');
      area.setRangeText(`[${btn.dataset.label}]`, area.selectionStart, area.selectionStart, 'end');
      area.focus();
      editField(area);
    } else if (act === 'playSong') {
      playSong(null);
    } else if (act === 'downloadWav') {
      downloadBacking(song, btn);
    } else if (act === 'copyLyrics') {
      const lyrics = song ? sunoLyrics(song) : '';
      if (lyrics) copyText(lyrics, 'Lyrics copied');
      else toast('Write some lyrics first');
    } else if (act === 'copyStyle') {
      copyText(sunoStyle(song || state), 'Style copied');
    } else if (!song) {
      /* 曲を開いていないときは、以下の操作はしない */
    } else if (act === 'copy') {
      copyText(sheetText(song), 'Chord sheet copied');
    } else if (act === 'deleteSong') {
      if (!ask(`Delete "${song.title || 'Untitled'}"?`)) return;
      songs = songs.filter((s) => s !== song);
      saveSongs();
      openSongView(0);
    }
  }

  function bindSongs() {
    const box = $('songs');
    if (!box) return;
    const output = $('score');
    output.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-act]');
      if (!btn) return;
      if (btn.dataset.act === 'playPart') return playSong(Number(btn.dataset.part));
      if (btn.dataset.act !== 'chord') return;
      const source = openSong() || state;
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
      if (btn && !btn.disabled) songAction(btn.dataset.act, btn);
    });
    box.addEventListener('input', (e) => editField(e.target));
    $('loopBuilder').addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-act="addToSong"]')) addLoopToSong();
    });
    // 別のタブで曲を編集したら読み直す
    window.addEventListener('storage', (e) => {
      if (e.key !== STORE_SONGS) return;
      if (playing) togglePlay();
      songs = loadSongs();
      restoreSongSettings(openSong());
      renderSongs();
    });
  }

  function render(all, changedIndex) {
    rememberCurrent();
    renderControls();
    renderBars(all ? 'all' : changedIndex);
    renderDiatonic();
    renderHistory();
    rememberSongSettings();
    const palette = $('songs').querySelector('.chord-palette');
    if (palette) palette.innerHTML = chordPaletteHtml();
    if (!openSong()) $('score').innerHTML = scoreHtml(null);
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

  function highlightSong(bar) {
    const scope = playing && playing.part != null ? `.score-section[data-part="${playing.part}"] ` : '';
    document.querySelectorAll('#score .sheet-chord').forEach((el) => el.classList.toggle('now', false));
    document.querySelectorAll(`#score ${scope}.sheet-chord`).forEach((el, i) => el.classList.toggle('now', i === bar));
  }

  function togglePlay() {
    if (A.Player.playing) {
      A.Player.stop();
      playing = null;
      highlight(-1);
      highlightSong(-1);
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
    document.querySelectorAll('#songs [data-act="playSong"]').forEach((btn) => {
      btn.textContent = playing && playing.part === null ? 'Stop song' : 'Play song';
    });
    document.querySelectorAll('#score [data-act="playPart"]').forEach((btn) => {
      const on = !!playing && playing.part === Number(btn.dataset.part);
      btn.textContent = on ? '■' : '▶';
      btn.setAttribute('aria-label', `${on ? 'Stop' : 'Play'} ${btn.dataset.name}`);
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
      rememberSongSettings();
      updateHash();
      saveSettings();
    });
    for (const id of ['style', 'rhythm']) {
      bindPicker(id, (value) => {
        state[id] = value;
        renderTouchPicker(id);
        rememberSongSettings();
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
    const last = settingsOf(state);
    if (!readHash()) {
      if (song) {
        Object.assign(state, settingsOf(song));
      } else if (!Number.isInteger(storedSettings.keyPc)) {
        state.keyPc = Math.floor(Math.random() * 12);
      }
      state.chords = T.generate(options(), [], []);
    } else if (song && !sameSettings(song)) {
      if (SONG_SETTINGS.every((k) => last[k] === state[k])) {
        // 再読み込み: 別のタブで変えた曲の設定に合わせる
        const keyChanged = !sameKey(song, state);
        Object.assign(state, settingsOf(song));
        if (keyChanged) state.chords = T.generate(options(), [], []);
      } else {
        // 別の設定の共有リンクを開いても、編集中だった曲の設定は上書きしない
        state.songId = 0;
      }
    }
    resetUndo();
    bind();
    render(true);
    renderSongs();
  }

  init();
})();

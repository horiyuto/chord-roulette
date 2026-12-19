/* コードルーレット: 画面の動き */
(function () {
  'use strict';

  const T = window.ChordTheory;
  const R = window.RhythmBox;
  const A = window.ChordAudio;
  const BAR_COUNTS = [2, 4, 8];
  const TABS = ['chords', 'drums'];
  const KITS = ['synth', 'tr808', 'acoustic'];
  const STORE_SETTINGS = 'chord-roulette:settings';
  const STORE_HISTORY = 'chord-roulette:history';
  const STORE_BEATS = 'chord-roulette:beats';
  // 'chord-roulette:songs'（以前の歌詞エディタの曲）は読み書きせず、そのまま残す
  const HISTORY_MAX = 40;
  const BACK_MAX = 50;
  const DOMINANTS = ['dom7', 'dom9', 'dom7b9', 'sus47'];
  const CELL_NAMES = { '.': 'off', x: 'hit', X: 'accent', o: 'ghost', r: 'roll' };
  const CELL_CLASS = { x: 'hit', X: 'accent', o: 'ghost', r: 'roll' };

  const $ = (id) => document.getElementById(id);

  const defaults = {
    keyPc: 0,
    mode: 'major',
    bpm: 90,
    style: 'whole',
    bars: 4,
    rhythm: 'eight',
    color: 'mix',
    outside: '0.2',
    feel: 'balanced',
    startTonic: false,
    minorRef: 'tonic',
    historyFilter: 'all',
    tab: 'chords',
    genre: 'auto',
    kit: 'synth',
    beat: '',
  };

  const storedSettings = loadJson(STORE_SETTINGS, {});
  const state = Object.assign({}, defaults, storedSettings);
  if (!Object.hasOwn(T.FEELS, state.feel)) state.feel = defaults.feel;
  if (!TABS.includes(state.tab)) state.tab = defaults.tab;
  if (!KITS.includes(state.kit)) state.kit = defaults.kit;
  if (state.genre !== 'auto' && !Object.hasOwn(R.GENRES, state.genre)) state.genre = defaults.genre;
  state.chords = [];
  state.bars = BAR_COUNTS.includes(Number(state.bars)) ? Number(state.bars) : 4;
  state.locks = Array.from({ length: state.bars }, () => false);
  let saved = loadJson(STORE_HISTORY, []);
  if (!Array.isArray(saved)) saved = [];
  // ドラム画面で作ったパターン（コード画面の 🥁 では My beat）
  let custom = R.decode(state.beat);
  if (!custom) state.beat = '';
  let likes = loadJson(STORE_BEATS, []);
  if (!Array.isArray(likes)) likes = [];
  likes = likes.filter((e) => e && typeof e.code === 'string' && R.decode(e.code));
  const back = [];
  const classics = {};
  // 新しく選んだドラムで最初にコードの 🎲 を押したときだけ、弾き方もドラムに合わせる
  let fitPending = false;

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
    } catch (_) {
      /* プライベートモードなどでは保存しない */
    }
  }

  function saveSettings() {
    // 以前の版の項目（songId など）も消さずに残す
    const s = Object.assign({}, loadJson(STORE_SETTINGS, {}));
    Object.keys(defaults).forEach((k) => { s[k] = state[k]; });
    saveJson(STORE_SETTINGS, s);
  }

  // ---- 表示用の値 ----
  function names(chords) {
    return chords.map((c) => T.chordName(state.keyPc, state.mode, c));
  }

  function voicings() {
    return T.voiceProgression(state.keyPc, state.chords, true);
  }

  function basses() {
    return state.chords.map((c) => T.bassNote(state.keyPc, c));
  }

  // 今鳴らすドラム。定番のリズムも表に置き換えて、ドラム画面で同じように見せる
  function currentBeat() {
    if (state.rhythm === 'none') return null;
    if (state.rhythm === 'box') return custom;
    if (!classics[state.rhythm]) classics[state.rhythm] = R.classic(state.rhythm);
    return classics[state.rhythm];
  }

  function blankBeat() {
    return R.normalize({ name: R.randomName(Math.random), steps: 16, bars: 1, swing: 50, tracks: {} });
  }

  function beatLabel(beat) {
    const genre = beat && R.GENRES[beat.genre];
    return genre && genre.name !== beat.name ? `${beat.name} · ${genre.name}` : beat.name;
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

  // ドラムに合うコードの響き。⚙ の Chords を標準（3+7）のままにしているときだけ合わせる
  function beatColor() {
    const fit = R.hintsFromBeat(currentBeat());
    return fit && state.color === defaults.color ? { color: fit.color } : {};
  }

  // ドラムが変わってから最初のコードの 🎲 では、弾き方もドラムに合わせる
  function fitStyle() {
    if (!fitPending) return;
    fitPending = false;
    const fit = R.hintsFromBeat(currentBeat());
    if (!fit || fit.style === state.style) return;
    state.style = fit.style;
    const option = Array.from($('style').options).find((o) => o.value === fit.style);
    toast(`🎹 ${option ? option.textContent : fit.style}`);
  }

  // コードの 🎲: ドラムはそのまま、固定していない小節を選び直す
  function roll() {
    if (state.locks.every(Boolean)) {
      toast('🔒');
      return;
    }
    fitStyle();
    state.chords = T.generate(options(beatColor()), state.chords, state.locks);
    render(true);
  }

  // コードの様子（テンポ・弾き方・響き・ベースの位置）をドラムの手がかりにする
  function drumHints() {
    const v = voicings();
    let onsets = [0];
    if (A.styleEvents && v.length) {
      onsets = Array.from(new Set(A.styleEvents(state.style, v[0], 36)
        .filter((e) => e.inst === 'bass').map((e) => e.beat)));
    }
    return R.hintsFromChords({
      bpm: state.bpm,
      style: state.style,
      mode: state.mode,
      tones: state.chords.map((c) => (T.QUALITIES[c.q] ? T.QUALITIES[c.q].iv.length : 3)),
      dominants: state.chords.filter((c) => DOMINANTS.includes(c.q)).length,
      bassOnsets: onsets,
    });
  }

  // D（コード画面）: 定番のリズムから、コードに合いやすいものへ
  function shuffleDrums() {
    const values = Array.from($('rhythm').options).map((o) => o.value);
    const id = R.pickClassic(drumHints(), Math.random, [state.rhythm].concat(
      Object.keys(R.CLASSICS).filter((k) => !values.includes(k)),
    ));
    if (id) useClassic(id);
  }

  function newProgression() {
    state.locks = Array.from({ length: state.bars }, () => false);
    state.chords = T.generate(options(beatColor()), [], []);
    render(true);
  }

  // 固定した小節はコード名と音を保ち、それ以外は同じ度数のまま移調する
  function setKey(keyPc) {
    state.chords = state.chords.map((chord, i) => state.locks[i]
      ? T.rebaseChord(chord, state.keyPc, keyPc, state.mode)
      : chord);
    state.keyPc = keyPc;
  }

  function rerollOne(i) {
    const locks = state.locks.map((_, j) => j !== i);
    state.chords = T.generate(options(Object.assign({ startTonic: false, avoid: { [i]: state.chords[i] } }, beatColor())), state.chords, locks);
    render(false, i);
  }

  // ---- ドラム ----
  function snapshot() {
    return { rhythm: state.rhythm, beat: state.rhythm === 'box' && custom ? R.encode(custom) : null };
  }

  function pushBack() {
    const s = snapshot();
    const top = back[back.length - 1];
    if (top && top.rhythm === s.rhythm && top.beat === s.beat) return;
    back.push(s);
    if (back.length > BACK_MAX) back.shift();
  }

  // fresh: 別のドラムに替えた（🎲・👍・定番・↶・保存から読む）。マスの編集やスイングは fresh ではない
  function useCustom(p, fresh) {
    pushBack();
    custom = p;
    state.beat = R.encode(p);
    state.rhythm = 'box';
    if (fresh !== false) fitPending = true;
    beatChanged();
  }

  function useClassic(id) {
    pushBack();
    state.rhythm = id;
    fitPending = true;
    beatChanged();
  }

  function goBack() {
    const s = back.pop();
    if (!s) {
      toast('↶');
      return;
    }
    if (s.beat) {
      custom = R.decode(s.beat);
      state.beat = s.beat;
    }
    state.rhythm = s.beat || s.rhythm !== 'box' ? s.rhythm : 'none';
    fitPending = true;
    beatChanged();
  }

  function beatChanged() {
    if (A.prepareBeat) A.prepareBeat(currentBeat(), state.kit);
    renderBeat();
    updateHash();
    saveSettings();
  }

  function likedPatterns() {
    return likes.map((e) => ({ likes: e.likes, pattern: R.decode(e.code) })).filter((e) => e.pattern);
  }

  // ドラムの 🎲: コードはそのまま、コードに合う新しいドラムを作る（👍 した親がいれば、その子孫も混ぜる）
  function newBeat() {
    useCustom(R.suggest({ genre: state.genre, hints: drumHints(), pool: likedPatterns(), random: Math.random }));
  }

  // 👍: 今のドラムを親として残し、その子へ進む
  function likeBeat() {
    const beat = currentBeat();
    if (!beat || R.isEmpty(beat)) {
      newBeat();
      return;
    }
    likes = R.addLike(likes, beat).map(({ code, likes: n, at }) => ({ code, likes: n, at }));
    saveJson(STORE_BEATS, likes);
    const child = R.evolve(beat, { pool: likedPatterns(), genre: state.genre, hints: drumHints(), random: Math.random });
    useCustom(child);
    toast('👍 → 🧬');
  }

  function editCell(ch, i) {
    const beat = currentBeat() || blankBeat();
    useCustom(R.cycleCell(beat, ch, i), false);
  }

  function setSwing(value) {
    const beat = currentBeat();
    if (!beat || beat.steps !== 16) return;
    if (state.rhythm === 'box' && custom) {
      custom.swing = value;
      state.beat = R.encode(custom);
    } else {
      useCustom(R.normalize(Object.assign(JSON.parse(JSON.stringify(beat)), { swing: value, classic: undefined })), false);
    }
    $('swingOut').textContent = `${value}%`;
  }

  function setKit(kit) {
    state.kit = KITS.includes(kit) ? kit : 'synth';
    saveSettings();
    renderTouchPicker('kit');
    const label = $('kit').options[KITS.indexOf(state.kit)].textContent;
    if (state.kit === 'synth' || !A.loadKit) {
      if (A.prepareBeat) A.prepareBeat(currentBeat(), state.kit);
      toast(`🔊 ${label}`);
      return;
    }
    toast('…');
    A.loadKit(state.kit).then(() => toast(`🔊 ${label}`)).catch(() => {
      toast('⚠');
      state.kit = 'synth';
      $('kit').value = 'synth';
      renderTouchPicker('kit');
      saveSettings();
    });
  }

  function previewChannel(ch) {
    if (A.previewDrum) A.previewDrum(ch, currentBeat(), state.kit);
  }

  function slug(text) {
    return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'beat';
  }

  function download(name, bytes, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportMidi() {
    const beat = currentBeat();
    if (!beat || R.isEmpty(beat)) {
      toast('🥁 Off');
      return;
    }
    download(`${slug(beat.name)}-${state.bpm}bpm.mid`, R.toMidi(beat, { bpm: state.bpm, bars: state.bars }), 'audio/midi');
    toast('⬇ MIDI');
  }

  function copyFallback(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  function copySteps() {
    const beat = currentBeat();
    if (!beat || R.isEmpty(beat)) {
      toast('🥁 Off');
      return;
    }
    const text = R.toText(beat, { bpm: state.bpm });
    const done = () => toast('⧉ Copied');
    const clip = typeof navigator !== 'undefined' && navigator.clipboard;
    if (clip && clip.writeText) {
      clip.writeText(text).then(done, () => (copyFallback(text) ? done() : toast('⚠')));
    } else if (copyFallback(text)) {
      done();
    } else {
      toast('⚠');
    }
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
    if (!picker) return;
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

  function renderTab() {
    $('app').dataset.tab = state.tab;
    [['tabChords', 'chords'], ['tabDrums', 'drums']].forEach(([id, tab]) => {
      const button = $(id);
      button.setAttribute('aria-selected', String(state.tab === tab));
      button.tabIndex = state.tab === tab ? 0 : -1;
    });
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
    $('genre').value = state.genre;
    $('kit').value = state.kit;
    renderSeg('color', state.color);
    renderSeg('outside', state.outside);
    renderSeg('feel', state.feel);
    renderSeg('minorRef', state.minorRef);
    renderSeg('historyFilter', state.historyFilter);
    $('bpm').value = state.bpm;
    $('bpmOut').textContent = state.bpm;
    $('startTonic').checked = state.startTonic;
    $('minorRef').closest('.field').hidden = state.mode !== 'minor';
    ['key', 'style', 'genre', 'kit'].forEach(renderTouchPicker);
    renderTab();
  }

  function renderBars(changedIndex) {
    const box = $('bars');
    box.dataset.count = String(state.chords.length);
    const ns = names(state.chords);
    box.innerHTML = '';
    state.chords.forEach((c, i) => {
      const card = document.createElement('article');
      card.className = 'bar';
      if (state.locks[i]) card.classList.add('locked');
      if (changedIndex === 'all' || changedIndex === i) card.classList.add('fresh');
      card.dataset.i = i;
      const n = i + 1;
      const tag = T.tagLabel(c, state.mode, state.minorRef);
      card.innerHTML = `
        <button type="button" class="chord" aria-label="Preview ${ns[i]}" title="${tag || 'Preview'}">
          <span class="name">${ns[i]}</span>
          <span class="roman tag-${c.tag}">${T.romanName(c, state.mode, state.minorRef)}</span>
        </button>
        <span class="tools">
          <button type="button" class="icon reroll" title="Reroll bar ${n}" aria-label="Reroll bar ${n}">🎲</button>
          <button type="button" class="icon lock" aria-pressed="${state.locks[i]}" title="${state.locks[i] ? 'Unlock' : 'Lock'} bar ${n} (${n})" aria-label="Lock bar ${n}">${state.locks[i] ? '🔒' : '🔓'}</button>
        </span>`;
      box.appendChild(card);
    });
  }

  function renderGrid() {
    const beat = currentBeat() || blankBeat();
    const box = $('grid');
    box.dataset.steps = String(beat.steps);
    box.dataset.bars = String(beat.bars);
    box.classList.toggle('off', state.rhythm === 'none');
    const per = beat.steps / 4;
    let html = '';
    for (let b = 0; b < beat.bars; b++) {
      html += `<div class="grid-bar" style="--steps:${beat.steps}">`;
      R.CHANNELS.forEach((c, n) => {
        html += `<div class="row"><button type="button" class="ch" data-ch="${c.id}" title="${c.name} (${n + 1})" aria-label="Play ${c.name}">${c.label}</button>`;
        for (let k = 0; k < beat.steps; k++) {
          const i = b * beat.steps + k;
          const v = beat.tracks[c.id][i];
          const cls = `cell${k % per === 0 ? ' beat' : ''}${CELL_CLASS[v] ? ` ${CELL_CLASS[v]}` : ''}`;
          html += `<button type="button" class="${cls}" data-ch="${c.id}" data-i="${i}" aria-label="${c.name} ${i + 1}: ${CELL_NAMES[v]}"></button>`;
        }
        html += '</div>';
      });
      html += '</div>';
    }
    box.innerHTML = html;
  }

  function renderPartners() {
    const beat = currentBeat();
    $('beatPartner').textContent = `🔒 🥁 ${beat ? beatLabel(beat) : 'Off'}`;
    $('chordPartner').innerHTML = `🔒 🎹 ${names(state.chords).map((n, i) => `<span data-i="${i}">${n}</span>`).join(' ')}`;
  }

  function renderLikes() {
    const box = $('likes');
    box.innerHTML = '';
    likes.forEach((e) => {
      const p = R.decode(e.code);
      if (!p) return;
      const li = document.createElement('li');
      li.innerHTML = `
        <button type="button" class="load" title="Load">
          <span class="h-key">👍${e.likes}</span>
          <span class="h-names">${beatLabel(p)}</span>
        </button>
        <button type="button" class="star remove" aria-label="Remove ${p.name}" title="Remove">×</button>`;
      li.querySelector('.load').addEventListener('click', () => useCustom(p));
      li.querySelector('.remove').addEventListener('click', () => {
        likes = likes.filter((x) => x !== e);
        saveJson(STORE_BEATS, likes);
        renderLikes();
        renderBeatHead();
      });
      box.appendChild(li);
    });
  }

  function renderBeatHead() {
    const beat = currentBeat();
    $('beatName').textContent = beat ? beat.name : '🥁 Off';
    $('beatGenre').textContent = beat && R.GENRES[beat.genre] && R.GENRES[beat.genre].name !== beat.name ? R.GENRES[beat.genre].name : '';
    const liked = beat && likes.find((e) => e.code === R.encode(beat));
    $('beatLikes').textContent = liked ? `👍${liked.likes}` : '';
    $('swingField').hidden = !beat || beat.steps !== 16;
    $('swing').value = beat ? beat.swing : 50;
    $('swingOut').textContent = `${beat ? beat.swing : 50}%`;
  }

  function renderBeat() {
    const box = Array.from($('rhythm').options).find((o) => o.value === 'box');
    if (box) box.textContent = custom ? custom.name : 'My beat';
    $('rhythm').value = state.rhythm;
    renderTouchPicker('rhythm');
    renderBeatHead();
    renderGrid();
    renderPartners();
    renderLikes();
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
      const nm = chords.map((c) => T.chordName(h.keyPc, h.mode, c)).join(' · ');
      li.innerHTML = `
        <button type="button" class="star" aria-pressed="${!!h.fav}" aria-label="Favorite: ${nm}" title="${h.fav ? 'Unfavorite' : 'Favorite'}">${h.fav ? '★' : '☆'}</button>
        <button type="button" class="load" title="Load">
          <span class="h-key">${h === current ? '▸ ' : ''}${T.keyLabel(h.keyPc, h.mode)}</span>
          <span class="h-names">${nm}</span>
        </button>`;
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
      style: e.style,
      rhythm: e.rhythm,
    });
    if (e.rhythm === 'box' && e.beat) p.set('d', e.beat);
    return p.toString();
  }

  function updateHash() {
    const { bpm, style, rhythm, beat } = state;
    window.history.replaceState(null, '', `#${hashFor({ ...currentEntry(), bpm, style, rhythm, beat })}`);
  }

  function optionOr(id, value, fallback) {
    return Array.from($(id).options).some((o) => o.value === value) ? value : fallback;
  }

  function render(all, changedIndex) {
    rememberCurrent();
    renderControls();
    renderBars(all ? 'all' : changedIndex);
    renderBeat();
    renderHistory();
    updateHash();
    saveSettings();
  }

  // ---- 再生 ----
  function playState() {
    return {
      bpm: state.bpm, style: state.style, rhythm: state.rhythm, voicings: voicings(), bass: basses(),
      beat: currentBeat(), kit: state.kit,
    };
  }

  function highlight(i) {
    document.querySelectorAll('.bar').forEach((el) => {
      el.classList.toggle('now', Number(el.dataset.i) === i);
    });
    $('chordPartner').querySelectorAll('span').forEach((el) => {
      el.classList.toggle('now', Number(el.dataset.i) === i);
    });
  }

  function highlightStep(step) {
    const grid = $('grid');
    grid.querySelectorAll('.cell.now').forEach((el) => el.classList.remove('now'));
    if (step >= 0 && state.tab === 'drums') {
      grid.querySelectorAll(`.cell[data-i="${step}"]`).forEach((el) => el.classList.add('now'));
    }
  }

  function togglePlay() {
    if (A.Player.playing) {
      A.Player.stop();
      highlight(-1);
      highlightStep(-1);
    } else {
      if (state.kit !== 'synth' && A.loadKit) A.loadKit(state.kit).catch(() => {});
      if (A.prepareBeat) A.prepareBeat(currentBeat(), state.kit);
      A.Player.start(playState, highlight, highlightStep, () => ({ beat: currentBeat(), kit: state.kit }));
    }
    renderPlayback();
  }

  function renderPlayback() {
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
    toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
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

  function setTab(tab) {
    if (!TABS.includes(tab) || tab === state.tab) return;
    state.tab = tab;
    // 隠れていたカードが表示し直されても、選び直したように見えるアニメーションを繰り返さない
    document.querySelectorAll('#bars .bar.fresh').forEach((card) => card.classList.remove('fresh'));
    renderTab();
    saveSettings();
  }

  function bind() {
    $('roll').addEventListener('click', roll);
    $('beatRoll').addEventListener('click', newBeat);
    $('beatLike').addEventListener('click', likeBeat);
    $('beatBack').addEventListener('click', goBack);
    $('play').addEventListener('click', togglePlay);
    $('exportMidi').addEventListener('click', exportMidi);
    $('copySteps').addEventListener('click', copySteps);
    $('beatPartner').addEventListener('click', () => setTab('drums'));
    $('chordPartner').addEventListener('click', () => setTab('chords'));
    bindSeg('tabs', setTab);

    bindPicker('key', (value) => {
      setKey(Number(value));
      render(false, null);
    });
    bindSeg('mode', (v) => {
      if (v === state.mode) return;
      state.mode = v;
      newProgression();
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
    bindPicker('style', (value) => {
      state.style = value;
      fitPending = false;
      renderTouchPicker('style');
      updateHash();
      saveSettings();
    });
    bindPicker('rhythm', (value) => {
      if (value === 'box' && !custom) {
        newBeat();
        return;
      }
      if (value === 'box' || value === 'none') {
        pushBack();
        state.rhythm = value;
        fitPending = value === 'box';
        beatChanged();
      } else {
        useClassic(value);
      }
    });
    bindPicker('genre', (value) => {
      state.genre = value;
      renderTouchPicker('genre');
      saveSettings();
      newBeat();
    });
    bindPicker('kit', setKit);
    $('swing').addEventListener('input', (e) => setSwing(Number(e.target.value)));
    $('swing').addEventListener('change', () => {
      updateHash();
      saveSettings();
      renderBeatHead();
    });
    bindSeg('color', (v) => { state.color = v; renderSeg('color', v); saveSettings(); });
    bindSeg('outside', (v) => { state.outside = v; renderSeg('outside', v); saveSettings(); });
    bindSeg('feel', (v) => { state.feel = v; renderSeg('feel', v); saveSettings(); });
    bindSeg('minorRef', (v) => { state.minorRef = v; render(false, null); });
    bindSeg('historyFilter', (v) => { state.historyFilter = v; renderSeg('historyFilter', v); renderHistory(); saveSettings(); });
    $('startTonic').addEventListener('change', (e) => { state.startTonic = e.target.checked; saveSettings(); });

    $('bars').addEventListener('click', (e) => {
      const card = e.target.closest('.bar');
      if (!card) return;
      const i = Number(card.dataset.i);
      if (e.target.closest('.lock')) toggleLock(i);
      else if (e.target.closest('.reroll')) rerollOne(i);
      else if (e.target.closest('.chord')) A.preview(voicings()[i], basses()[i]);
    });

    $('grid').addEventListener('click', (e) => {
      const cell = e.target.closest('.cell');
      if (cell) {
        editCell(cell.dataset.ch, Number(cell.dataset.i));
        return;
      }
      const label = e.target.closest('.ch');
      if (label) previewChannel(label.dataset.ch);
    });

    $('clearHistory').addEventListener('click', () => {
      saved = saved.filter((h, i) => i === 0 || h.fav);
      saveJson(STORE_HISTORY, saved);
      renderHistory();
    });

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
      const drums = state.tab === 'drums';
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'Enter' || e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        if (drums) newBeat();
        else roll();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        setTab(drums ? 'chords' : 'drums');
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        roll();
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        if (drums) newBeat();
        else shuffleDrums();
      } else if (drums && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        likeBeat();
      } else if (drums && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        goBack();
      } else if (/^[1-8]$/.test(e.key)) {
        if (drums) previewChannel(R.IDS[Number(e.key) - 1]);
        else if (Number(e.key) <= state.bars) toggleLock(Number(e.key) - 1);
      }
    });

    window.addEventListener('hashchange', () => {
      if (readHash()) render(true);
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
    let rhythm = optionOr('rhythm', p.get('rhythm'), state.rhythm);
    let beat = state.beat;
    if (rhythm === 'box') {
      const shared = R.decode(p.get('d'));
      if (shared) beat = R.encode(shared);
      else if (!custom) rhythm = state.rhythm === 'box' ? defaults.rhythm : state.rhythm;
    }
    const bpm = t >= 50 && t <= 180 ? Math.round(t) : state.bpm;
    if (T.encodeChords(chords) === T.encodeChords(state.chords)
      && mode === state.mode && k === state.keyPc && bars === state.bars
      && bpm === state.bpm && style === state.style && rhythm === state.rhythm && beat === state.beat) return false;
    state.mode = mode;
    state.keyPc = Number.isInteger(k) ? T.mod(k, 12) : state.keyPc;
    state.bars = bars;
    Object.assign(state, { bpm, style, rhythm });
    if (beat !== state.beat) {
      state.beat = beat;
      custom = R.decode(beat);
    }
    state.chords = chords;
    state.locks = Array.from({ length: state.bars }, () => false);
    return true;
  }

  function init() {
    if (!['major', 'minor'].includes(state.mode)) state.mode = 'major';
    state.keyPc = T.mod(Number(state.keyPc) || 0, 12);
    if (!readHash()) {
      // 共有URLなしで開いたときだけキーをランダムにし、その後は選んだキーの中で提案する
      state.keyPc = Math.floor(Math.random() * 12);
      state.chords = T.generate(options(), [], []);
    }
    if (state.rhythm === 'box' && !custom) state.rhythm = defaults.rhythm;
    bind();
    render(true);
    renderPlayback();
  }

  init();
})();

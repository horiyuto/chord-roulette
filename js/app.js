/* コードルーレット: 画面の動き */
(function () {
  'use strict';

  const T = window.ChordTheory;
  const R = window.RhythmBox;
  const A = window.ChordAudio;
  const L = window.LiveLink;
  const BAR_COUNTS = [2, 4, 8];
  const TABS = ['chords', 'drums'];
  const PARTS = ['chords', 'drums'];
  const TARGETS = ['chords', 'both', 'drums'];
  const KITS = ['synth', 'tr808', 'acoustic'];
  const STORE_SETTINGS = 'chord-roulette:settings';
  const STORE_HISTORY = 'chord-roulette:history';
  const STORE_BEATS = 'chord-roulette:beats';
  const STORE_TASTE = 'chord-roulette:taste';
  // 'chord-roulette:songs'（以前の歌詞エディタの曲）は読み書きせず、そのまま残す
  const HISTORY_MAX = 40;
  const BACK_MAX = 50;
  const TASTE_MAX = 5;
  const DOMINANTS = ['dom7', 'dom9', 'dom7b9', 'sus47'];
  const CELL_NAMES = { '.': 'off', x: 'hit', X: 'accent', o: 'ghost', r: 'roll' };
  const CELL_CLASS = { x: 'hit', X: 'accent', o: 'ghost', r: 'roll' };
  const DOT_SIZE = { X: 1, x: 0.74, o: 0.42, r: 0.74 };
  const DOT_COLORS = { bd: '#f2b64c', sd: '#ff8fb1', cp: '#b59bff', ch: '#5fd3a0', oh: '#43c6c6', lt: '#6cb2ff', rs: '#ff9f5a', cy: '#d7dde8' };

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const defaults = {
    keyPc: 0,
    mode: 'major',
    bpm: 90,
    style: 'whole',
    keyboard: 'rhodes',
    bars: 4,
    rhythm: 'eight',
    color: 'mix',
    outside: '0.2',
    feel: 'balanced',
    startTonic: false,
    minorRef: 'tonic',
    historyFilter: 'all',
    tab: 'chords',
    target: 'both',
    muted: { chords: false, drums: false },
    showGrid: false,
    genre: 'auto',
    kit: 'synth',
    beat: '',
    // ⚙ の Ableton Live は標準でオン。⚙ でオフにしたときだけ true を覚える
    // （以前の版が設定を触らなくても保存していた live: false は、オフにした印にしない）
    liveOff: false,
  };

  const validRhythm = (v) => v === 'box' || (typeof v === 'string' && Object.hasOwn(R.CLASSICS, v));

  const storedSettings = loadJson(STORE_SETTINGS, {});
  const state = Object.assign({}, defaults, storedSettings);
  if (!Object.hasOwn(T.FEELS, state.feel)) state.feel = defaults.feel;
  if (!TABS.includes(state.tab)) state.tab = defaults.tab;
  if (!TARGETS.includes(state.target)) state.target = defaults.target;
  if (!KITS.includes(state.kit)) state.kit = defaults.kit;
  state.keyboard = optionOr('keyboard', state.keyboard, defaults.keyboard);
  if (state.genre !== 'auto' && !Object.hasOwn(R.GENRES, state.genre)) state.genre = defaults.genre;
  const mutedIn = state.muted && typeof state.muted === 'object' ? state.muted : {};
  state.muted = { chords: mutedIn.chords === true, drums: mutedIn.drums === true };
  state.showGrid = state.showGrid === true;
  state.liveOff = state.liveOff === true;
  // 以前の「🥁 Off」は、ドラムのミュートとして引き継ぐ
  if (state.rhythm === 'none') state.muted.drums = true;
  if (!validRhythm(state.rhythm)) state.rhythm = defaults.rhythm;
  state.chords = [];
  state.bars = BAR_COUNTS.includes(Number(state.bars)) ? Number(state.bars) : 4;
  state.locks = Array.from({ length: state.bars }, () => false);
  let saved = loadJson(STORE_HISTORY, []);
  if (!Array.isArray(saved)) saved = [];
  // ドラム画面で作ったパターン
  let custom = R.decode(state.beat);
  if (!custom) state.beat = '';
  let likes = loadJson(STORE_BEATS, []);
  if (!Array.isArray(likes)) likes = [];
  likes = likes.filter((e) => e && typeof e.code === 'string' && R.decode(e.code));
  // 👍・👎 の積み重ね。コードは「度数.響き」と「度数>度数」ごと、ドラムはジャンルごとの点数（-5〜5）
  const storedTaste = loadJson(STORE_TASTE, {});
  const taste = { chords: scores(storedTaste && storedTaste.chords), genres: scores(storedTaste && storedTaste.genres) };
  const back = [];
  const classics = {};
  // 新しく選んだドラムで最初にコードを選び直したときだけ、弾き方もドラムに合わせる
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

  function scores(o) {
    const out = Object.create(null);
    if (o && typeof o === 'object') {
      Object.keys(o).forEach((k) => {
        const v = Number(o[k]);
        if (Number.isFinite(v) && v) out[k] = clamp(v, -TASTE_MAX, TASTE_MAX);
      });
    }
    return out;
  }

  function addTaste(kind, keys, delta) {
    const table = taste[kind];
    keys.forEach((k) => {
      const v = clamp((table[k] || 0) + delta, -TASTE_MAX, TASTE_MAX);
      if (v) table[k] = v;
      else delete table[k];
    });
    saveJson(STORE_TASTE, taste);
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

  // ---- コードの生成 ----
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

  // ドラムが変わってから最初にコードを選び直すときは、弾き方もドラムに合わせる
  function fitStyle() {
    if (!fitPending) return;
    fitPending = false;
    const fit = R.hintsFromBeat(currentBeat());
    if (!fit || fit.style === state.style) return;
    state.style = fit.style;
    const option = Array.from($('style').options).find((o) => o.value === fit.style);
    toast(`🎹 ${option ? option.textContent : fit.style}`);
  }

  const allLocked = () => state.locks.every(Boolean);
  const freeBars = () => state.locks.map((l, i) => (l ? -1 : i)).filter((i) => i >= 0);

  function shuffled(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function bestOf(n, make, value) {
    let best = null;
    let bestValue = -Infinity;
    for (let i = 0; i < n; i++) {
      const c = make();
      const v = value(c);
      if (best === null || v > bestValue) {
        best = c;
        bestValue = v;
      }
    }
    return best;
  }

  // 好みの手がかり: 各コード（度数.響き）と、次のコードへの動き（度数>度数）
  function tasteKeys(chords, only) {
    const keys = [];
    const n = chords.length;
    chords.forEach((c, i) => {
      const j = (i + 1) % n;
      if (!only || only(i)) keys.push(`${c.id}.${c.q}`);
      if (n > 1 && (!only || only(i) || only(j))) keys.push(`${c.id}>${chords[j].id}`);
    });
    return keys;
  }

  function tasteOf(chords) {
    const keys = tasteKeys(chords);
    return keys.reduce((sum, k) => sum + (taste.chords[k] || 0), 0) / Math.max(1, keys.length);
  }

  const hasChordTaste = () => Object.keys(taste.chords).length > 0;

  function tones(c) {
    const q = c && T.QUALITIES[c.q];
    return q ? q.iv.map((x) => T.mod(c.semi + x, 12)) : [];
  }

  // 2つのコードの響きの近さ（共通の音の割合）
  function sharedTones(a, b) {
    const x = tones(a);
    const y = tones(b);
    if (!x.length || !y.length) return 0;
    return x.filter((n) => y.includes(n)).length / Math.max(x.length, y.length);
  }

  function chordDistance(a, b) {
    let d = 0;
    b.forEach((c, i) => {
      const o = a[i];
      if (!o || o.id !== c.id) d += 1 - sharedTones(o, c) * 0.5;
      else if (o.q !== c.q) d += 0.3;
    });
    return d / Math.max(1, b.length);
  }

  function changedBars(before) {
    return state.chords.map((c, i) => (before[i] && T.encodeChords([before[i]]) === T.encodeChords([c]) ? -1 : i))
      .filter((i) => i >= 0);
  }

  // コードの 🎲: 固定していない小節を選び直す（👍・👎 の記録があれば、好みに近いものを選ぶ）
  function rollChords() {
    fitStyle();
    const before = state.chords;
    state.chords = bestOf(hasChordTaste() ? 3 : 1, () => T.generate(options(beatColor()), before, state.locks),
      (c) => tasteOf(c) + Math.random() * 0.6);
  }

  // コードの 👍: 残りの流れはそのまま、固定していない小節の4割ほど（4小節なら2つ、8小節なら3つ）を、響きの近いコードに替える。
  // 少し前に出た進行へは戻らない
  function nearChords() {
    const free = freeBars();
    if (!free.length) return;
    const n = Math.max(1, Math.round(free.length * 0.4));
    const before = state.chords;
    const key = T.encodeChords(before);
    const recent = back.slice(-6).map((s) => s.code);
    state.chords = bestOf(8, () => {
      const picked = shuffled(free).slice(0, n);
      const avoid = {};
      picked.forEach((i) => { avoid[i] = before[i]; });
      const locks = before.map((_, i) => !picked.includes(i));
      return { picked, chords: T.generate(options(Object.assign({ startTonic: false, avoid }, beatColor())), before, locks) };
    }, (c) => {
      const code = T.encodeChords(c.chords);
      if (code === key) return -Infinity;
      return (recent.includes(code) ? -100 : 0)
        + c.picked.reduce((s, i) => s + sharedTones(before[i], c.chords[i]), 0) / c.picked.length
        + 0.5 * tasteOf(c.chords) + Math.random() * 0.5;
    }).chords;
  }

  // コードの 👎: 固定していない小節をまとめて、今と離れた流れへ跳ぶ
  function jumpChords() {
    if (allLocked()) return;
    fitStyle();
    const before = state.chords;
    state.chords = bestOf(10, () => T.generate(options(beatColor()), before, state.locks),
      (c) => chordDistance(before, c) + 0.3 * tasteOf(c) + Math.random() * 0.3);
  }

  function likeChords() {
    rememberCurrent();
    saved[0].fav = true;
    saveJson(STORE_HISTORY, saved);
    addTaste('chords', tasteKeys(state.chords), 1);
  }

  function dislikeChords() {
    addTaste('chords', tasteKeys(state.chords, (i) => !state.locks[i]), -1);
  }

  // コードの様子（テンポ・弾き方・響き・ベースの位置）をドラムの手がかりにする
  function drumHints() {
    const v = voicings();
    let onsets = [0];
    if (A.styleEvents && v.length) {
      onsets = Array.from(new Set(A.styleEvents(state.style, v[0], 36)
        .filter((e) => e.inst === 'bass').map((e) => e.beat)));
    }
    return R.withTaste(R.hintsFromChords({
      bpm: state.bpm,
      keyPc: state.keyPc,
      style: state.style,
      mode: state.mode,
      tones: state.chords.map((c) => (T.QUALITIES[c.q] ? T.QUALITIES[c.q].iv.length : 3)),
      dominants: state.chords.filter((c) => DOMINANTS.includes(c.q)).length,
      bassOnsets: onsets,
    }), taste.genres);
  }

  // 固定した小節はコード名と音を保ち、それ以外は同じ度数のまま移調する
  function setKey(keyPc) {
    state.chords = state.chords.map((chord, i) => state.locks[i]
      ? T.rebaseChord(chord, state.keyPc, keyPc, state.mode)
      : chord);
    state.keyPc = keyPc;
  }

  // change: 小節数・maj／min の切り替え。↶ で戻せるよう、切り替えも記録の中で行う
  function newProgression(change) {
    withUndo(() => {
      change();
      state.locks = Array.from({ length: state.bars }, () => false);
      state.chords = T.generate(options(beatColor()), [], []);
      render('all');
    });
  }

  function rerollOne(i) {
    withUndo(() => {
      const locks = state.locks.map((_, j) => j !== i);
      state.chords = T.generate(options(Object.assign({ startTonic: false, avoid: { [i]: state.chords[i] } }, beatColor())), state.chords, locks);
      render([i]);
    });
  }

  // ---- ドラムの生成 ----
  function likedPatterns() {
    return likes.map((e) => ({ likes: e.likes, pattern: R.decode(e.code) })).filter((e) => e.pattern);
  }

  // fresh: 別の系統のドラムに替えた（🎲・👎・保存から読む）。👍 の子やマスの編集、スイングは fresh ではない
  function setBeat(p, fresh) {
    custom = p;
    state.beat = R.encode(p);
    state.rhythm = 'box';
    if (fresh) fitPending = true;
    if (A.prepareBeat) A.prepareBeat(p, state.kit);
  }

  function beatChanged() {
    renderBeat();
    updateHash();
    saveSettings();
  }

  // ドラムの 🎲: コードに合う新しいドラム（👍 した親がいれば、その子孫も混ぜる）
  function rollDrums() {
    setBeat(R.suggest({ genre: state.genre, hints: drumHints(), pool: likedPatterns(), random: Math.random }), true);
  }

  // ドラムの 👍: 今のドラムを親として残し、今に近い子へ進む
  function nearDrums() {
    const beat = currentBeat();
    if (!beat || R.isEmpty(beat)) {
      rollDrums();
      return;
    }
    likes = R.addLike(likes, beat).map(({ code, likes: n, at }) => ({ code, likes: n, at }));
    saveJson(STORE_BEATS, likes);
    if (R.GENRES[beat.genre]) addTaste('genres', [beat.genre], 1);
    setBeat(R.near(beat, { pool: likedPatterns(), genre: state.genre, hints: drumHints(), random: Math.random }), false);
  }

  // ドラムの 👎: 別の系統のジャンルへ跳ぶ（⚙ でジャンルを決めていれば、その中で今と一番違う形へ）
  function jumpDrums() {
    const beat = currentBeat();
    if (beat && R.GENRES[beat.genre]) addTaste('genres', [beat.genre], -1);
    setBeat(R.jump(beat, { genre: state.genre, hints: drumHints(), random: Math.random }), true);
  }

  // ---- 🎲 👍 👎（変える対象 🎹・🎹🥁・🥁 に従う） ----
  const wants = (part, target) => (target || state.target) === 'both' || (target || state.target) === part;

  // 両方を変えるときは先にドラムを選び、その特徴にコードを合わせる
  function act(target, drums, chords) {
    withUndo(() => {
      const before = state.chords;
      if (wants('drums', target)) drums();
      if (wants('chords', target)) {
        chords();
        render(changedBars(before));
      } else {
        beatChanged();
      }
    });
  }

  function roll(target) {
    const shuffle = () => {
      if (!wants('drums', target) && allLocked()) return toast('🔒');
      act(target, rollDrums, () => { if (!allLocked()) rollChords(); });
    };
    if (!A.Player.playing) return shuffle();
    previewId++;
    A.Player.restart(shuffle);
  }

  // 通知は先に出し、ドラムに合わせて弾き方が変わったときはその知らせで上書きする
  function like() {
    toast(!wants('drums') && allLocked() ? '👍 🔒' : '👍');
    act(null, nearDrums, () => {
      likeChords();
      nearChords();
    });
  }

  function dislike() {
    toast(!wants('drums') && allLocked() ? '👎 🔒' : '👎 ↝');
    act(null, jumpDrums, () => {
      dislikeChords();
      jumpChords();
    });
  }

  // ---- ↶（コードもドラムもまとめて戻す） ----
  function snapshot() {
    return {
      mode: state.mode,
      keyPc: state.keyPc,
      code: T.encodeChords(state.chords),
      locks: state.locks.slice(),
      style: state.style,
      rhythm: state.rhythm,
      beat: state.rhythm === 'box' && custom ? R.encode(custom) : null,
    };
  }

  // ↶ は 👍・👎 で覚えた好みも元に戻す
  function withUndo(change) {
    const before = snapshot();
    const learned = JSON.stringify(taste);
    change();
    if (JSON.stringify(before) === JSON.stringify(snapshot())) return;
    back.push(Object.assign(before, { taste: learned }));
    if (back.length > BACK_MAX) back.shift();
  }

  function restoreTaste(text) {
    const t = JSON.parse(text);
    taste.chords = scores(t.chords);
    taste.genres = scores(t.genres);
    saveJson(STORE_TASTE, taste);
  }

  function goBack() {
    const s = back.pop();
    if (!s) {
      toast('↶');
      return;
    }
    if (s.taste) restoreTaste(s.taste);
    const before = state.chords;
    const chords = T.decodeChords(s.mode, s.code);
    if (chords && BAR_COUNTS.includes(chords.length)) {
      state.mode = s.mode;
      state.keyPc = s.keyPc;
      state.bars = chords.length;
      state.chords = chords;
      state.locks = s.locks.length === chords.length ? s.locks : chords.map(() => false);
    }
    state.style = s.style;
    if (s.beat) {
      custom = R.decode(s.beat);
      state.beat = s.beat;
    }
    state.rhythm = s.rhythm === 'box' && !custom ? defaults.rhythm : s.rhythm;
    fitPending = false;
    if (A.prepareBeat) A.prepareBeat(currentBeat(), state.kit);
    render(before.length === state.chords.length ? changedBars(before) : 'all');
    toast('↶');
  }

  // 鍵盤を切り替えてもループは止めず、実録ピアノの準備ができるまでは直前の音で弾く。
  let readyKeyboard = state.keyboard === 'piano' ? defaults.keyboard : state.keyboard;
  let pianoLoading = null;
  let previewId = 0;

  function selectKeyboard(id) {
    state.keyboard = id;
    $('keyboard').value = id;
    renderTouchPicker('keyboard');
    saveSettings();
  }

  function prepareKeyboard() {
    if (state.keyboard === readyKeyboard) return null;
    if (pianoLoading) return pianoLoading;
    toast('…');
    pianoLoading = A.loadKit('piano').then(() => {
      pianoLoading = null;
      if (state.keyboard !== 'piano') return;
      readyKeyboard = 'piano';
      toast('🎹 Piano');
    }, () => {
      pianoLoading = null;
      if (state.keyboard !== 'piano') return;
      selectKeyboard(readyKeyboard);
      toast(`⚠ 🎹 ${$('keyboardPicker').querySelector('strong').textContent}`, 4000);
    });
    return pianoLoading;
  }

  function previewChord(i) {
    const id = ++previewId;
    const play = () => {
      if (id === previewId) A.preview(voicings()[i], basses()[i], readyKeyboard);
    };
    const loading = prepareKeyboard();
    if (loading) loading.then(play);
    else play();
  }

  // ---- ドラムの細かい操作（⚙） ----
  function editCell(ch, i) {
    withUndo(() => {
      setBeat(R.cycleCell(currentBeat() || blankBeat(), ch, i), false);
      beatChanged();
    });
  }

  function setSwing(value) {
    const beat = currentBeat();
    if (!beat || beat.steps !== 16) return;
    if (state.rhythm === 'box' && custom) {
      custom.swing = value;
      state.beat = R.encode(custom);
    } else {
      setBeat(R.normalize(Object.assign(JSON.parse(JSON.stringify(beat)), { swing: value, classic: undefined })), false);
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
      toast(`🔈 ${label}`);
      return;
    }
    toast('…');
    A.loadKit(state.kit).then(() => toast(`🔈 ${label}`)).catch(kitUnavailable);
  }

  // サンプルキットを読み込めなかったら、選んだままにせず合成（Synth）に戻して知らせる
  function kitUnavailable() {
    toast('⚠');
    state.kit = 'synth';
    $('kit').value = 'synth';
    renderTouchPicker('kit');
    saveSettings();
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
      toast('∅');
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
      toast('∅');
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

  // ---- Ableton Live へ送る（標準でオン。⚙ でオフにできる。押すか S を押すまで 127.0.0.1 へは問い合わせない） ----
  const LIVE_ERRORS = { bridge: '⚠ No bridge', live: '⚠ No Live' };
  let sendingLive = false;

  function sendToLive() {
    if (!L || state.liveOff || sendingLive) return;
    const payload = L.scene({
      names: names(state.chords), bpm: state.bpm, style: state.style, voicings: voicings(), basses: basses(),
      beat: currentBeat(), keyboard: state.keyboard, kit: state.kit, muted: state.muted, styleEvents: A.styleEvents, rhythm: R,
    });
    if (!Object.keys(payload.parts).length) {
      toast('∅');
      return;
    }
    sendingLive = true;
    $('sendLive').disabled = true;
    toast('→ Live …');
    const done = () => {
      sendingLive = false;
      $('sendLive').disabled = false;
    };
    L.send(payload, fetch).then((r) => {
      done();
      // 音が出ないトラックがあるときは、成功の知らせで隠さずに長めに出す
      const warn = Array.isArray(r.warnings) && r.warnings.length;
      toast(warn ? `⚠ Live · Scene ${r.scene} · ${r.warnings.join(' · ')}` : `✓ Live · Scene ${r.scene}`, warn ? 5000 : 0);
    }, (err) => {
      done();
      toast(LIVE_ERRORS[err && err.code] || `⚠ Live: ${err && err.message}`, 4000);
    });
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
    withUndo(() => {
      state.mode = h.mode;
      state.keyPc = h.keyPc;
      state.bars = chords.length;
      state.chords = chords;
      state.locks = Array.from({ length: state.bars }, () => false);
      render('all');
    });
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
      button.setAttribute('aria-pressed', String(state.tab === tab));
    });
  }

  function renderMute() {
    [['muteChords', 'chords'], ['muteDrums', 'drums']].forEach(([id, part]) => {
      const button = $(id);
      const off = state.muted[part];
      button.textContent = off ? '🔇' : '🔊';
      button.setAttribute('aria-pressed', String(off));
      button.title = `${off ? 'Unmute' : 'Mute'} ${part} (M)`;
    });
    $('app').dataset.muted = PARTS.filter((p) => state.muted[p]).join(' ');
  }

  function renderView() {
    $('pattern').hidden = state.showGrid;
    $('grid').hidden = !state.showGrid;
    $('showGrid').setAttribute('aria-pressed', String(state.showGrid));
    $('liveOn').checked = !state.liveOff;
    $('sendLive').hidden = state.liveOff;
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
    $('genre').value = state.genre;
    $('kit').value = state.kit;
    $('keyboard').value = state.keyboard;
    renderSeg('target', state.target);
    renderSeg('color', state.color);
    renderSeg('outside', state.outside);
    renderSeg('feel', state.feel);
    renderSeg('minorRef', state.minorRef);
    renderSeg('historyFilter', state.historyFilter);
    $('bpm').value = state.bpm;
    $('bpmOut').textContent = state.bpm;
    $('startTonic').checked = state.startTonic;
    $('minorRef').closest('.field').hidden = state.mode !== 'minor';
    ['key', 'style', 'keyboard', 'genre', 'kit'].forEach(renderTouchPicker);
    renderTab();
    renderMute();
    renderView();
  }

  // changed: 'all' か、選び直した小節の番号の配列
  function renderBars(changed) {
    previewId++;
    const box = $('bars');
    box.dataset.count = String(state.chords.length);
    const ns = names(state.chords);
    box.innerHTML = '';
    state.chords.forEach((c, i) => {
      const card = document.createElement('article');
      card.className = 'bar';
      if (state.locks[i]) card.classList.add('locked');
      if (changed === 'all' || (Array.isArray(changed) && changed.includes(i))) card.classList.add('fresh');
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

  // リズムの模様: 外へ向かって 8 つの音の輪、時計回りにマスが並ぶ。点の大きさは強さ
  function renderPattern() {
    const beat = currentBeat() || blankBeat();
    const total = beat.steps * beat.bars;
    const per = beat.steps / 4;
    const xy = (r, a) => `cx="${(100 + r * Math.cos(a)).toFixed(1)}" cy="${(100 + r * Math.sin(a)).toFixed(1)}"`;
    let html = '<svg viewBox="0 0 200 200" aria-hidden="true">';
    for (let k = 0; k < total; k++) {
      const a = (k / total) * Math.PI * 2 - Math.PI / 2;
      const hand = `x1="${(100 + 20 * Math.cos(a)).toFixed(1)}" y1="${(100 + 20 * Math.sin(a)).toFixed(1)}" x2="${(100 + 97 * Math.cos(a)).toFixed(1)}" y2="${(100 + 97 * Math.sin(a)).toFixed(1)}"`;
      html += `<g data-k="${k}"${k % per === 0 ? ' class="on"' : ''}><line class="hand" ${hand}/>`;
      R.CHANNELS.forEach((c, n) => {
        const r = 30 + n * 8.5;
        const room = Math.min(4.2, ((Math.PI * r) / total) * 0.9);
        const v = beat.tracks[c.id][k];
        if (v === '.') {
          html += `<circle class="e" ${xy(r, a)} r="0.9"/>`;
        } else {
          html += `<circle class="d ${CELL_CLASS[v]}" ${xy(r, a)} r="${(room * DOT_SIZE[v]).toFixed(2)}" style="--c:${DOT_COLORS[c.id]}"/>`;
        }
      });
      html += '</g>';
    }
    $('pattern').innerHTML = `${html}</svg>`;
    $('pattern').setAttribute('aria-label', `${beat.name}: ${R.hitCount(beat)} hits, ${total} steps`);
  }

  function renderGrid() {
    const beat = currentBeat() || blankBeat();
    const box = $('grid');
    box.dataset.steps = String(beat.steps);
    box.dataset.bars = String(beat.bars);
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
      li.querySelector('.load').addEventListener('click', () => withUndo(() => {
        setBeat(p, true);
        beatChanged();
      }));
      li.querySelector('.remove').addEventListener('click', () => {
        likes = likes.filter((x) => x !== e);
        saveJson(STORE_BEATS, likes);
        renderLikes();
      });
      box.appendChild(li);
    });
  }

  function renderBeatHead() {
    const beat = currentBeat();
    $('beatName').textContent = beat ? beat.name : '';
    $('beatGenre').textContent = beat && R.GENRES[beat.genre] && R.GENRES[beat.genre].name !== beat.name ? R.GENRES[beat.genre].name : '';
    $('swingField').hidden = !beat || beat.steps !== 16;
    $('swing').value = beat ? beat.swing : 50;
    $('swingOut').textContent = `${beat ? beat.swing : 50}%`;
  }

  function renderBeat() {
    renderBeatHead();
    renderPattern();
    renderGrid();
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

  function render(changed) {
    rememberCurrent();
    renderControls();
    renderBars(changed);
    renderBeat();
    renderHistory();
    updateHash();
    saveSettings();
  }

  // ---- 再生 ----
  function playState() {
    return {
      bpm: state.bpm, style: state.style, keyboard: readyKeyboard, rhythm: state.rhythm, voicings: voicings(), bass: basses(),
      beat: currentBeat(), kit: state.kit,
    };
  }

  function highlight(i) {
    document.querySelectorAll('.bar').forEach((el) => {
      el.classList.toggle('now', Number(el.dataset.i) === i);
    });
  }

  function highlightStep(step) {
    const pattern = $('pattern');
    const grid = $('grid');
    pattern.querySelectorAll('.now').forEach((el) => el.classList.remove('now'));
    grid.querySelectorAll('.cell.now').forEach((el) => el.classList.remove('now'));
    if (step < 0 || state.tab !== 'drums') return;
    if (state.showGrid) grid.querySelectorAll(`.cell[data-i="${step}"]`).forEach((el) => el.classList.add('now'));
    else pattern.querySelectorAll(`g[data-k="${step}"]`).forEach((el) => el.classList.add('now'));
  }

  function togglePlay() {
    previewId++;
    if (A.Player.playing) {
      A.Player.stop();
      highlight(-1);
      highlightStep(-1);
    } else {
      prepareKeyboard();
      if (state.kit !== 'synth' && A.loadKit) {
        // 読み込み中は1小節目を待つ（Player が待つ）。読み込めなければ Synth に戻して知らせる
        if (A.kitReady && !A.kitReady(state.kit)) toast('…');
        A.loadKit(state.kit).catch(kitUnavailable);
      }
      if (A.prepareBeat) A.prepareBeat(currentBeat(), state.kit);
      A.Player.setMute(state.muted);
      A.Player.start(playState, highlight, highlightStep, () => ({
        beat: currentBeat(), kit: state.kit, keyboardPending: state.keyboard !== readyKeyboard,
      }));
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
  function toast(message, ms) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 1600);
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

  function toggleMute(part) {
    state.muted[part] = !state.muted[part];
    A.Player.setMute(state.muted);
    renderMute();
    saveSettings();
  }

  function setTarget(target) {
    if (!TARGETS.includes(target)) return;
    state.target = target;
    renderSeg('target', target);
    saveSettings();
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
    $('roll').addEventListener('click', () => roll());
    $('like').addEventListener('click', like);
    $('dislike').addEventListener('click', dislike);
    $('back').addEventListener('click', goBack);
    $('play').addEventListener('click', togglePlay);
    $('muteChords').addEventListener('click', () => toggleMute('chords'));
    $('muteDrums').addEventListener('click', () => toggleMute('drums'));
    bindSeg('target', setTarget);
    $('showGrid').addEventListener('click', () => {
      state.showGrid = !state.showGrid;
      renderView();
      saveSettings();
    });
    $('exportMidi').addEventListener('click', exportMidi);
    $('copySteps').addEventListener('click', copySteps);
    $('liveOn').addEventListener('change', (e) => {
      state.liveOff = !e.target.checked;
      renderView();
      saveSettings();
    });
    $('sendLive').addEventListener('click', sendToLive);
    bindSeg('tabs', setTab);

    bindPicker('key', (value) => {
      withUndo(() => {
        setKey(Number(value));
        render(null);
      });
    });
    bindSeg('mode', (v) => {
      if (v === state.mode) return;
      newProgression(() => { state.mode = v; });
    });
    bindSeg('barCount', (v) => {
      const bars = Number(v);
      if (!BAR_COUNTS.includes(bars) || bars === state.bars) return;
      newProgression(() => { state.bars = bars; });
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
    bindPicker('keyboard', (value) => {
      previewId++;
      selectKeyboard(optionOr('keyboard', value, defaults.keyboard));
      if (state.keyboard !== 'piano') readyKeyboard = state.keyboard;
      else prepareKeyboard();
    });
    bindPicker('genre', (value) => {
      state.genre = value;
      renderTouchPicker('genre');
      saveSettings();
      act('drums', rollDrums);
    });
    bindPicker('kit', setKit);
    $('swing').addEventListener('input', (e) => setSwing(Number(e.target.value)));
    $('swing').addEventListener('change', () => {
      updateHash();
      saveSettings();
      renderBeat();
    });
    bindSeg('color', (v) => { state.color = v; renderSeg('color', v); saveSettings(); });
    bindSeg('outside', (v) => { state.outside = v; renderSeg('outside', v); saveSettings(); });
    bindSeg('feel', (v) => { state.feel = v; renderSeg('feel', v); saveSettings(); });
    bindSeg('minorRef', (v) => { state.minorRef = v; render(null); });
    bindSeg('historyFilter', (v) => { state.historyFilter = v; renderSeg('historyFilter', v); renderHistory(); saveSettings(); });
    $('startTonic').addEventListener('change', (e) => { state.startTonic = e.target.checked; saveSettings(); });

    $('bars').addEventListener('click', (e) => {
      const card = e.target.closest('.bar');
      if (!card) return;
      const i = Number(card.dataset.i);
      if (e.target.closest('.lock')) toggleLock(i);
      else if (e.target.closest('.reroll')) rerollOne(i);
      else if (e.target.closest('.chord')) previewChord(i);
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

    const keys = {
      Enter: () => roll(), r: () => roll(), l: like, x: dislike, z: goBack,
      t: () => setTab(state.tab === 'drums' ? 'chords' : 'drums'),
      c: () => roll('chords'), d: () => roll('drums'), m: () => toggleMute(state.tab), s: sendToLive,
    };
    document.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest && e.target.closest('input, select, textarea, button, summary, a, [contenteditable]')) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (Object.hasOwn(keys, key)) {
        e.preventDefault();
        keys[key]();
      } else if (/^[1-8]$/.test(e.key)) {
        if (state.tab === 'drums') previewChannel(R.IDS[Number(e.key) - 1]);
        else if (Number(e.key) <= state.bars) toggleLock(Number(e.key) - 1);
      }
    });

    window.addEventListener('hashchange', () => {
      if (readHash()) render('all');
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
    const asked = p.get('rhythm');
    // 以前の共有URLの rhythm=none は、ドラムのミュートとして開く
    const muteDrums = asked === 'none' && !state.muted.drums;
    let rhythm = validRhythm(asked) ? asked : state.rhythm;
    let beat = state.beat;
    if (rhythm === 'box') {
      const shared = R.decode(p.get('d'));
      if (shared) beat = R.encode(shared);
      else if (!custom) rhythm = state.rhythm === 'box' ? defaults.rhythm : state.rhythm;
    }
    const bpm = t >= 50 && t <= 180 ? Math.round(t) : state.bpm;
    if (T.encodeChords(chords) === T.encodeChords(state.chords)
      && mode === state.mode && k === state.keyPc && bars === state.bars && !muteDrums
      && bpm === state.bpm && style === state.style && rhythm === state.rhythm && beat === state.beat) return false;
    state.mode = mode;
    state.keyPc = Number.isInteger(k) ? T.mod(k, 12) : state.keyPc;
    state.bars = bars;
    Object.assign(state, { bpm, style, rhythm });
    if (beat !== state.beat) {
      state.beat = beat;
      custom = R.decode(beat);
    }
    if (muteDrums) {
      state.muted.drums = true;
      A.Player.setMute(state.muted);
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
    // 前回選んだサンプルキット（808 など）のファイルを先に読んでおき、最初の ▶ からその音で鳴らす
    if (state.kit !== 'synth' && A.preloadKit) A.preloadKit(state.kit).catch(() => {});
    A.Player.setMute(state.muted);
    bind();
    render('all');
    renderPlayback();
  }

  init();
})();

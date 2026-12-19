/* コードルーレット: 今のループを Ableton Live のシーンとして送る（中継は tools/live_bridge.py。ブラウザ / Node 共通） */
(function (global) {
  'use strict';

  const BRIDGE = 'http://127.0.0.1:9878';

  // 1小節ぶんの音を、そのパートでいちばん強い音を 100 とした MIDI の強さにする（和音の音数で音量を割る試聴用の値は使わない）
  function barNotes(events, offset, length) {
    const top = Math.max(...events.map((e) => e.vel));
    return events.map((e) => {
      const start = offset + e.beat;
      return {
        pitch: e.note,
        start,
        dur: Math.min(e.dur, length - start),
        vel: Math.min(127, Math.max(1, Math.round((100 * e.vel) / top))),
      };
    });
  }

  // s: { names, bpm, style, voicings, basses, beat, keyboard, kit, muted, styleEvents, rhythm }
  // 試聴と同じ音（ボイシング・弾き方・ドラムのパターン・スイング・アクセント・ロール）を、小節数ぶんのクリップにする。ミュート中のパートは送らない
  function scene(s) {
    const bars = s.voicings.length;
    const length = bars * 4;
    const keys = [];
    const bass = [];
    s.voicings.forEach((voicing, i) => {
      const events = s.styleEvents(s.style, voicing, s.basses[i]);
      const upper = events.filter((e) => e.inst !== 'bass');
      const low = events.filter((e) => e.inst === 'bass');
      if (upper.length) keys.push(...barNotes(upper, i * 4, length));
      if (low.length) bass.push(...barNotes(low, i * 4, length));
    });
    const beat = s.beat && !s.rhythm.isEmpty(s.beat) ? s.beat : null;
    const drums = beat ? s.rhythm.toNotes(beat, { bars }) : [];
    const title = s.names.join(' ');
    const muted = s.muted || {};
    const parts = {};
    if (!muted.chords) {
      if (keys.length) parts.keys = { clip: title, notes: keys };
      if (bass.length) parts.bass = { clip: title, notes: bass };
    }
    if (!muted.drums && drums.length) parts.drums = { clip: beat.name, notes: drums };
    return { name: `${title} · ${s.bpm}`, bpm: s.bpm, bars, keyboard: s.keyboard, kit: s.kit, parts };
  }

  // 成功すれば中継の返事（scene: 何番目のシーンか など）。失敗は code 付きのエラー:
  // bridge 中継が動いていない / live Live（AbletonMCP）につながらない / それ以外は中継が返した理由
  function send(payload, fetchImpl) {
    return fetchImpl(`${BRIDGE}/scene`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {
      throw Object.assign(new Error('bridge'), { code: 'bridge' });
    }).then((res) => res.json().catch(() => ({})).then((body) => {
      if (!res.ok || !body || !body.ok) {
        throw Object.assign(new Error((body && body.error) || 'failed'), { code: (body && body.code) || 'failed' });
      }
      return body;
    }));
  }

  const api = { BRIDGE, scene, send };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.LiveLink = api;
})(typeof window !== 'undefined' ? window : globalThis);

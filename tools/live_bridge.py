#!/usr/bin/env python3
"""Chord Roulette → Ableton Live の中継（Python の標準ライブラリだけで動きます）。

ブラウザの「→ Live」ボタンから今のループ（コード・ベース・ドラムの音とテンポ）を受け取り、
Live に入れた AbletonMCP の Remote Script（127.0.0.1:9877）に渡して、Session ビューに
シーンを1つ足します。

    python tools/live_bridge.py

- 127.0.0.1 だけで待ち受け、許可したオリジン（公開サイトと localhost）からの要求だけを受け付けます
- Keys・Bass・Drums の MIDI トラックは名前で探して使い回し、無ければ作って楽器を入れます
- 送るたびに、Session ビューの一番下へシーンを1つ足します（空いている行は使いません）
- テンポはセット全体のテンポを書き換えます（AbletonMCP にシーンごとのテンポを決める命令がないため）
"""

import argparse
import json
import math
import re
import socket
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

PORT = 9878
LIVE_PORT = 9877
DEFAULT_ORIGINS = ("https://horiyuto.github.io",)
LOCAL_ORIGIN = re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$")
MAX_BODY = 1024 * 1024
MAX_NOTES = 4096
MAX_BARS = 32

# パート → トラック名（この名前の MIDI トラックを使い回す）
TRACKS = (("keys", "Keys"), ("bass", "Bass"), ("drums", "Drums"))

# トラックを作ったときに入れる音（Live 12 Suite の Core Library。見つかった最初のもの）
INSTRUMENTS = {
    "keys": (("sounds/Piano & Keys", "E-Piano Classic.adg"), ("sounds/Piano & Keys", "E-Piano Basic.adg"),
             ("instruments", "Electric")),
    "bass": (("sounds/Bass", "Basic Mello Bass.adg"), ("sounds/Bass", "Basic Analog Bass.adg"),
             ("instruments", "Analog")),
}
# 新しく Keys を作る場合だけ、選んだ鍵盤に近いラックを優先する。旧版からの送信は従来どおり。
KEYBOARDS = {
    "piano": ("Grand Piano.adg", "Ac Piano Upright.adg"),
    "rhodes": ("E-Piano Rhodish.adg", "Basic Suitcase Amp.adg"),
    "fm": ("FM Piano Classic.adg", "FM Piano Bright Tines.adg"),
    "organ": ("Basic Tonewheel Organ.adg", "Organ Bandstand.adg", "Organ Analog.adg"),
}
# ドラムは Chord Roulette の 🔈 音色に近いキット。ほぼ GM の配置（36 キック・38 スネア・42 ハットなど）
KITS = {"synth": "808 Core Kit.adg", "tr808": "808 Core Kit.adg", "acoustic": "Rockhaven Kit.adg"}
# ドラムの音符は GM の番号で届く。GM と違うパッドがあるキット（Drums トラックの最初のデバイス名）だけ置き換える
PADS = {"808 Core Kit": {51: 49}}  # 51 はクラベスなので、ライドは 808 のシンバルで鳴らす


class BridgeError(Exception):
    """code: invalid（送られた中身が不正）/ live（AbletonMCP につながらない）/ failed（Live の操作に失敗）"""

    def __init__(self, code, message, status=502):
        Exception.__init__(self, message)
        self.code = code
        self.status = status


class LiveClient(object):
    """AbletonMCP の Remote Script と話す。区切りのない JSON を1つ送り、1つ受け取る"""

    def __init__(self, address, timeout=60.0):
        try:
            self.sock = socket.create_connection(address, timeout=3.0)
        except OSError:
            raise BridgeError("live", "Ableton Live (AbletonMCP on port %d) is not reachable" % address[1], 503)
        self.sock.settimeout(timeout)
        self.buffer = b""
        self.decoder = json.JSONDecoder()

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def call(self, command, **params):
        try:
            self.sock.sendall(json.dumps({"type": command, "params": params}).encode("utf-8"))
            while True:
                try:
                    text = self.buffer.decode("utf-8").lstrip()
                    if text:
                        response, end = self.decoder.raw_decode(text)
                        self.buffer = text[end:].encode("utf-8")
                        break
                except ValueError:
                    pass
                chunk = self.sock.recv(65536)
                if not chunk:
                    raise BridgeError("live", "AbletonMCP closed the connection", 503)
                self.buffer += chunk
        except OSError as error:
            raise BridgeError("live", "AbletonMCP did not answer: %s" % error, 503)
        if not isinstance(response, dict) or response.get("status") != "success":
            message = response.get("message") if isinstance(response, dict) else response
            raise BridgeError("failed", "%s: %s" % (command, message))
        return response.get("result")


def _number(value, label, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise BridgeError("invalid", "%s must be a number" % label, 400)
    if value < low or value > high:
        raise BridgeError("invalid", "%s is out of range" % label, 400)
    return value


def _text(value, label, limit=120):
    if not isinstance(value, str):
        raise BridgeError("invalid", "%s must be text" % label, 400)
    text = re.sub(r"[\x00-\x1f\x7f]", " ", value).strip()[:limit]
    if not text:
        raise BridgeError("invalid", "%s is empty" % label, 400)
    return text


def validate(payload):
    """ブラウザから来た中身を確かめ、Live に渡せる形にそろえる"""
    if not isinstance(payload, dict):
        raise BridgeError("invalid", "payload must be an object", 400)
    bars = payload.get("bars")
    if isinstance(bars, bool) or not isinstance(bars, int) or not 1 <= bars <= MAX_BARS:
        raise BridgeError("invalid", "bars must be 1..%d" % MAX_BARS, 400)
    keyboard = payload.get("keyboard")
    if keyboard == "wurli":  # 旧版のページからの送信は現行の標準音色で受け取る
        keyboard = "rhodes"
    if "keyboard" in payload and (not isinstance(keyboard, str) or keyboard not in KEYBOARDS):
        raise BridgeError("invalid", "unknown keyboard", 400)
    length = bars * 4.0
    out = {
        "name": _text(payload.get("name"), "name"),
        "bpm": float(_number(payload.get("bpm"), "bpm", 20, 999)),
        "bars": bars,
        "keyboard": keyboard,
        "kit": payload.get("kit") if isinstance(payload.get("kit"), str) and payload.get("kit") in KITS else "synth",
        "parts": {},
    }
    parts = payload.get("parts")
    if not isinstance(parts, dict) or not parts or set(parts) - set(name for name, _ in TRACKS):
        raise BridgeError("invalid", "parts must hold keys, bass and/or drums", 400)
    for part, body in parts.items():
        if not isinstance(body, dict) or not isinstance(body.get("notes"), list):
            raise BridgeError("invalid", "%s needs notes" % part, 400)
        notes = body["notes"]
        if not 1 <= len(notes) <= MAX_NOTES:
            raise BridgeError("invalid", "%s needs 1..%d notes" % (part, MAX_NOTES), 400)
        clean = []
        for i, note in enumerate(notes):
            label = "%s note %d" % (part, i)
            if not isinstance(note, dict):
                raise BridgeError("invalid", label + " must be an object", 400)
            pitch = note.get("pitch")
            if isinstance(pitch, bool) or not isinstance(pitch, int) or not 0 <= pitch <= 127:
                raise BridgeError("invalid", label + ": pitch must be 0..127", 400)
            start = float(_number(note.get("start"), label + ": start", 0, length))
            if start >= length:
                raise BridgeError("invalid", label + ": start is past the clip end", 400)
            dur = float(_number(note.get("dur"), label + ": dur", 0, length))
            if dur <= 0:
                raise BridgeError("invalid", label + ": dur must be positive", 400)
            vel = int(round(_number(note.get("vel"), label + ": vel", 1, 127)))
            clean.append({"pitch": pitch, "start_time": start, "duration": min(dur, length - start),
                          "velocity": vel, "mute": False})
        out["parts"][part] = {"clip": _text(body.get("clip", out["name"]), part + " clip"), "notes": clean}
    return out


def _load_instrument(live, track_index, part, scene, listings):
    # 空の Drum Rack などの無音になる器は入れない（見つからなければ器なしのまま、警告で知らせる）
    if part == "drums":
        candidates = (("drums", KITS[scene["kit"]]), ("drums", KITS["synth"]))
    elif part == "keys" and scene["keyboard"]:
        preferred = tuple(("sounds/Piano & Keys", name) for name in KEYBOARDS[scene["keyboard"]])
        candidates = preferred + INSTRUMENTS["keys"]
    else:
        candidates = INSTRUMENTS[part]
    for path, name in candidates:
        if path not in listings:
            try:
                listings[path] = live.call("get_browser_items_at_path", path=path).get("items", [])
            except BridgeError as error:
                if error.code == "live":
                    raise
                listings[path] = []
        item = next((x for x in listings[path] if x.get("name") == name and x.get("is_loadable")), None)
        if item:
            try:
                live.call("load_browser_item", track_index=track_index, item_uri=item["uri"])
            except BridgeError as error:
                if error.code == "live":
                    raise
                continue
            return name
    return None


RACKS = ("DrumGroupDevice", "InstrumentGroupDevice")


def _tracks(live):
    """トラックの名前・種類・デバイス。デバイスはラックの中のチェーン数まで（パラメーターは読まない）"""
    try:
        snapshot = live.call("get_session_snapshot", include_notes=False, include_params=False)
        return [{"index": t["index"], "name": t.get("name"), "midi": bool(t.get("is_midi_track")),
                 "devices": t.get("devices", [])} for t in snapshot.get("tracks", [])]
    except BridgeError as error:
        if error.code == "live":
            raise
    # 大きなセットで全体の読み出しが間に合わないときは、デバイスの数だけで確かめる
    return [{"index": t["track_index"], "name": t.get("name"), "midi": t.get("type") == "midi",
             "devices": [{}] * int(t.get("devices") or 0)} for t in live.call("get_tracks_overview").get("tracks", [])]


def _silent_reason(devices):
    """音が出ないとはっきり分かるとき、その理由（器がない・空のラック）"""
    if not devices:
        return "no instrument"
    if any(d.get("class_name") in RACKS and not d.get("chains") and "chains" in d for d in devices):
        return "empty rack"
    return None


def send_scene(live, scene):
    """scene（validate 済み）を、Session ビューの一番下に足すシーン1つにする"""
    tracks = _tracks(live)
    created, instruments, listings, indexes, warnings, sounds = [], {}, {}, {}, [], {}
    for part, track_name in TRACKS:
        if part not in scene["parts"]:
            continue
        found = next((t for t in tracks if t["name"] == track_name and t["midi"]), None)
        if found:
            index = found["index"]
            reason = _silent_reason(found["devices"])
            sounds[part] = found["devices"][0].get("name") if found["devices"] else None
        else:
            index = live.call("edit_structure", action="create_track", kind="midi", name=track_name)["track_index"]
            created.append(track_name)
            instruments[track_name] = _load_instrument(live, index, part, scene, listings)
            reason = None if instruments[track_name] else "no instrument"
            sounds[part] = (instruments[track_name] or "").replace(".adg", "")
            if part == "keys" and scene["keyboard"] and not reason and instruments[track_name] not in KEYBOARDS[scene["keyboard"]]:
                warnings.append("Keys: %s" % sounds[part])
        if reason:
            warnings.append("%s: %s" % (track_name, reason))
        indexes[part] = index

    scene_index = live.call("edit_structure", action="create_scene", name=scene["name"])["scene_index"]

    length = scene["bars"] * 4.0
    for part, _ in TRACKS:
        body = scene["parts"].get(part)
        if not body:
            continue
        track = indexes[part]
        pads = PADS.get(sounds[part], {}) if part == "drums" else {}
        notes = [dict(n, pitch=pads.get(n["pitch"], n["pitch"])) for n in body["notes"]]
        live.call("create_clip", track_index=track, clip_index=scene_index, length=length)
        live.call("add_notes_to_clip", track_index=track, clip_index=scene_index, notes=notes)
        live.call("set_clip_name", track_index=track, clip_index=scene_index, name=body["clip"])
    live.call("set_tempo", tempo=scene["bpm"])
    return {"ok": True, "scene": scene_index + 1, "scene_index": scene_index, "name": scene["name"],
            "tempo": scene["bpm"], "parts": sorted(scene["parts"]), "created_tracks": created,
            "instruments": instruments, "warnings": warnings}


class Handler(BaseHTTPRequestHandler):
    server_version = "ChordRouletteLiveBridge/1"
    timeout = 15

    def _allowed_origin(self):
        origin = self.headers.get("Origin")
        if origin and (origin in self.server.origins or LOCAL_ORIGIN.match(origin)):
            return origin
        return None

    def _host_ok(self):
        port = self.server.server_address[1]
        return self.headers.get("Host", "") in ("127.0.0.1:%d" % port, "localhost:%d" % port)

    def _cors(self, origin):
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _reply(self, status, body, origin=None):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self._cors(origin)
        self.end_headers()
        self.wfile.write(data)

    def _refuse(self, status, code, message, origin=None):
        self._reply(status, {"ok": False, "code": code, "error": message}, origin)

    def do_OPTIONS(self):
        origin = self._allowed_origin()
        if not self._host_ok() or not origin:
            self._refuse(403, "forbidden", "origin not allowed")
            return
        self.send_response(204)
        self._cors(origin)
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "600")
        # Chrome の Private Network Access（公開サイトから 127.0.0.1 へ）の事前確認に答える
        if self.headers.get("Access-Control-Request-Private-Network") == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        origin = self._allowed_origin()
        if not self._host_ok() or (self.headers.get("Origin") and not origin):
            self._refuse(403, "forbidden", "origin not allowed")
            return
        if urlsplit(self.path).path != "/status":
            self._refuse(404, "not_found", "use POST /scene or GET /status", origin)
            return
        try:
            with LiveClient(self.server.live_address, timeout=10.0) as live:
                info = live.call("get_script_info")
            self._reply(200, {"ok": True, "live": True, "script_version": info.get("script_version")}, origin)
        except BridgeError as error:
            self._reply(200, {"ok": True, "live": False, "error": str(error)}, origin)

    def do_POST(self):
        origin = self._allowed_origin()
        if not self._host_ok() or not origin:
            self._refuse(403, "forbidden", "origin not allowed")
            return
        if urlsplit(self.path).path != "/scene":
            self._refuse(404, "not_found", "use POST /scene", origin)
            return
        if not self.headers.get("Content-Type", "").split(";")[0].strip().lower() == "application/json":
            self._refuse(415, "invalid", "send application/json", origin)
            return
        try:
            size = int(self.headers.get("Content-Length", ""))
        except ValueError:
            size = -1
        if not 0 < size <= MAX_BODY:
            self._refuse(413, "invalid", "body must be 1..%d bytes" % MAX_BODY, origin)
            return
        try:
            payload = json.loads(self.rfile.read(size).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._refuse(400, "invalid", "body is not JSON", origin)
            return
        try:
            scene = validate(payload)
            # 同時に押されても、空いたシーンを取り合わないよう1つずつ
            with self.server.lock:
                with LiveClient(self.server.live_address) as live:
                    result = send_scene(live, scene)
        except BridgeError as error:
            self.log_message("%s: %s", error.code, error)
            self._refuse(error.status, error.code, str(error), origin)
            return
        self.log_message("scene %d: %s (%s)", result["scene"], result["name"], ", ".join(result["parts"]))
        self._reply(200, result, origin)

    def log_message(self, fmt, *args):
        sys.stderr.write("[live-bridge] %s\n" % (fmt % args))


def make_server(port=PORT, live_port=LIVE_PORT, origins=()):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    server.origins = set(DEFAULT_ORIGINS) | set(origins)
    server.live_address = ("127.0.0.1", live_port)
    server.lock = threading.Lock()
    return server


def main(argv=None):
    parser = argparse.ArgumentParser(description="Send Chord Roulette loops to Ableton Live as new scenes.")
    parser.add_argument("--port", type=int, default=PORT, help="port for the browser (default %(default)s)")
    parser.add_argument("--live-port", type=int, default=LIVE_PORT, help="AbletonMCP port (default %(default)s)")
    parser.add_argument("--allow-origin", action="append", default=[], metavar="ORIGIN",
                        help="extra page origin to accept, e.g. http://192.168.0.5:8000 (repeatable)")
    args = parser.parse_args(argv)
    try:
        server = make_server(args.port, args.live_port, args.allow_origin)
    except OSError as error:
        print("Cannot listen on 127.0.0.1:%d (%s). Is the bridge already running?" % (args.port, error))
        return 1
    try:
        with LiveClient(server.live_address, timeout=10.0) as live:
            live.call("get_script_info")
        status = "Live OK"
    except BridgeError:
        status = "Live not found yet (open Live with the AbletonMCP control surface)"
    print("Chord Roulette -> Live bridge on http://127.0.0.1:%d  [%s]" % (args.port, status))
    print("Keep this window open while you press '-> Live'. Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

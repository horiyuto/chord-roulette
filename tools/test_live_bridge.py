"""tools/live_bridge.py のテスト: python -m unittest discover -s tools"""

import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import live_bridge as bridge  # noqa: E402


def note(pitch=60, start=0, dur=1, vel=100):
    return {"pitch": pitch, "start": start, "dur": dur, "vel": vel}


def payload(**parts):
    return {"name": "Am F C G · 90", "bpm": 90, "bars": 4, "kit": "synth",
            "parts": parts or {"keys": {"clip": "Am F C G", "notes": [note()]}}}


class FakeLive(object):
    """AbletonMCP の代わり。トラック・シーン・クリップを覚えて、送られた命令を記録する"""

    PRESETS = {"drums": "808 Core Kit.adg", "sounds/Bass": "Basic Mello Bass.adg",
               "sounds/Piano & Keys": "E-Piano Classic.adg"}

    def __init__(self, tracks=(), scenes=8, browser=True):
        self.tracks = [dict(t, clips={}) for t in tracks]
        self.scenes = ["" for _ in range(scenes)]
        self.browser = browser
        self.tempo = 120.0
        self.calls = []

    def call(self, command, **params):
        self.calls.append(command)
        if command == "get_session_snapshot":
            return {"tracks": [{"index": i, "name": t["name"], "is_midi_track": t["type"] == "midi", "devices": t["devices"]}
                               for i, t in enumerate(self.tracks)]}
        if command == "edit_structure" and params["action"] == "create_track":
            self.tracks.append({"name": params["name"], "type": params["kind"], "devices": [], "clips": {}})
            return {"track_index": len(self.tracks) - 1}
        if command == "edit_structure" and params["action"] == "create_scene":
            self.scenes.append(params["name"])
            return {"scene_index": len(self.scenes) - 1}
        if command == "get_browser_items_at_path":
            items = [{"name": self.PRESETS[params["path"]], "is_loadable": True, "uri": "query:" + params["path"]}] if self.browser else []
            return {"items": items}
        if command == "load_browser_item":
            name = self.PRESETS[params["item_uri"][len("query:"):]].replace(".adg", "")
            self.tracks[params["track_index"]]["devices"] = [{"name": name, "class_name": "DrumGroupDevice", "chains": [{}]}]
            return {"loaded": True}
        if command == "create_clip":
            clips = self.tracks[params["track_index"]]["clips"]
            assert params["clip_index"] not in clips
            clips[params["clip_index"]] = {"length": params["length"]}
            return {}
        if command == "add_notes_to_clip":
            self.tracks[params["track_index"]]["clips"][params["clip_index"]]["notes"] = params["notes"]
            return {}
        if command == "set_clip_name":
            self.tracks[params["track_index"]]["clips"][params["clip_index"]]["name"] = params["name"]
            return {}
        if command == "set_tempo":
            self.tempo = params["tempo"]
            return {}
        raise AssertionError("unexpected command " + command)


class ValidateTest(unittest.TestCase):
    def test_rejects_bad_notes_and_keeps_notes_inside_the_clip(self):
        bad = [
            payload(keys={"notes": [note(pitch=200)]}),
            payload(keys={"notes": [note(start=16)]}),
            payload(keys={"notes": [note(vel=0)]}),
            payload(guitar={"notes": [note()]}),
            dict(payload(), bars=0),
            dict(payload(), bpm=float("nan")),
            dict(payload(), parts={}),
            dict(payload(), keyboard="unknown"),
            dict(payload(), keyboard=["piano"]),
        ]
        for body in bad:
            with self.assertRaises(bridge.BridgeError) as caught:
                bridge.validate(body)
            self.assertEqual(caught.exception.code, "invalid")
        scene = bridge.validate(payload(keys={"clip": "Am", "notes": [note(start=15.5, dur=2, vel=99.6)]}))
        self.assertEqual(scene["parts"]["keys"]["notes"],
                         [{"pitch": 60, "start_time": 15.5, "duration": 0.5, "velocity": 100, "mute": False}])


class SendSceneTest(unittest.TestCase):
    def test_new_keys_follow_the_keyboard_without_replacing_an_existing_instrument(self):
        for keyboard, rack in (("piano", "Grand Piano"), ("rhodes", "E-Piano Rhodish"),
                               ("wurli", "E-Piano Rhodish"), ("fm", "FM Piano Classic"),
                               ("organ", "Organ Bandstand")):
            with self.subTest(keyboard=keyboard):
                live = FakeLive()
                live.PRESETS = {**live.PRESETS, "sounds/Piano & Keys": rack + ".adg"}
                result = bridge.send_scene(live, bridge.validate(dict(payload(), keyboard=keyboard)))
                self.assertEqual(result["warnings"], [])
                self.assertEqual(live.tracks[0]["devices"][0]["name"], rack)
                bridge.send_scene(live, bridge.validate(dict(payload(), keyboard="organ" if keyboard != "organ" else "fm")))
                self.assertEqual(live.calls.count("load_browser_item"), 1)
                self.assertEqual(list(live.tracks[0]["clips"]), [8, 9])

    def test_an_unavailable_keyboard_reports_the_fallback(self):
        result = bridge.send_scene(FakeLive(), bridge.validate(dict(payload(), keyboard="piano")))
        self.assertEqual(result["warnings"], ["Keys: E-Piano Classic"])

    def test_each_send_adds_one_scene_at_the_bottom_and_reuses_the_tracks(self):
        live = FakeLive(tracks=[{"name": "Upright Piano", "type": "midi", "devices": [{"class_name": "Operator"}]}])
        parts = {"keys": {"clip": "Am F C G", "notes": [note(57), note(60)]},
                 "bass": {"clip": "Am F C G", "notes": [note(45)]},
                 "drums": {"clip": "8 beat", "notes": [note(36, dur=0.125)]}}
        first = bridge.send_scene(live, bridge.validate(payload(**parts)))
        self.assertEqual((first["scene"], first["warnings"]), (9, []), "empty rows are left alone")
        self.assertEqual(first["created_tracks"], ["Keys", "Bass", "Drums"])
        self.assertEqual([t["name"] for t in live.tracks], ["Upright Piano", "Keys", "Bass", "Drums"])
        self.assertEqual(live.tracks[1]["clips"][8]["name"], "Am F C G")
        self.assertEqual([n["pitch"] for n in live.tracks[1]["clips"][8]["notes"]], [57, 60])
        self.assertEqual(live.tracks[3]["clips"][8]["length"], 16.0)
        self.assertEqual(live.tempo, 90.0)

        second = bridge.send_scene(live, bridge.validate(dict(payload(**parts), bpm=124)))
        self.assertEqual((second["scene"], second["created_tracks"]), (10, []))
        self.assertEqual(len(live.tracks), 4)
        self.assertEqual(sorted(live.tracks[3]["clips"]), [8, 9])
        self.assertEqual(live.tempo, 124.0)

    def test_a_track_without_sound_is_reported_instead_of_hidden(self):
        live = FakeLive(tracks=[{"name": "Drums", "type": "midi", "devices": [{"class_name": "DrumGroupDevice", "chains": []}]}])
        result = bridge.send_scene(live, bridge.validate(payload(drums={"notes": [note(36)]}, keys={"notes": [note()]})))
        self.assertEqual(result["created_tracks"], ["Keys"])
        self.assertEqual(result["warnings"], ["Drums: empty rack"])
        missing = FakeLive(browser=False)
        result = bridge.send_scene(missing, bridge.validate(payload()))
        self.assertEqual(result["warnings"], ["Keys: no instrument"])

    def test_the_ride_moves_to_the_cymbal_pad_only_on_the_808_core_kit(self):
        drums = {"drums": {"notes": [note(36), note(51, start=1)]}}
        live = FakeLive()
        bridge.send_scene(live, bridge.validate(payload(**drums)))
        self.assertEqual([n["pitch"] for n in live.tracks[0]["clips"][8]["notes"]], [36, 49])
        own = FakeLive(tracks=[{"name": "Drums", "type": "midi",
                                "devices": [{"name": "Rockhaven Kit", "class_name": "DrumGroupDevice", "chains": [{}]}]}])
        bridge.send_scene(own, bridge.validate(payload(**drums)))
        self.assertEqual([n["pitch"] for n in own.tracks[0]["clips"][8]["notes"]], [36, 51])


class HttpTest(unittest.TestCase):
    def setUp(self):
        # Live のポートには誰もいない（閉じたポート）
        self.server = bridge.make_server(port=0, live_port=1)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def request(self, method, origin, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request("http://127.0.0.1:%d/scene" % self.port, data=data, method=method)
        if origin:
            req.add_header("Origin", origin)
        for key, value in (headers or {}).items():
            req.add_header(key, value)
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.status, dict(res.headers), res.read()
        except urllib.error.HTTPError as error:
            return error.code, dict(error.headers), error.read()

    def test_legacy_keyboard_reuses_the_keys_track(self):
        live = FakeLive(tracks=[{"name": "Keys", "type": "midi", "devices": [{"name": "My Piano"}]}])
        with patch.object(bridge, "LiveClient") as client:
            client.return_value.__enter__.return_value = live
            status, _, body = self.request("POST", "https://horiyuto.github.io", dict(payload(), keyboard="wurli"),
                                           {"Content-Type": "application/json"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["created_tracks"], [])
        self.assertNotIn("load_browser_item", live.calls)
        self.assertEqual(live.tracks[0]["clips"][8]["notes"][0]["pitch"], 60)

    def test_only_allowed_pages_can_send(self):
        json_type = {"Content-Type": "application/json"}
        status, _, _ = self.request("POST", "https://evil.example", payload(), json_type)
        self.assertEqual(status, 403)
        status, _, _ = self.request("POST", None, payload(), json_type)
        self.assertEqual(status, 403)
        status, _, _ = self.request("POST", "https://horiyuto.github.io", payload(), {"Content-Type": "text/plain"})
        self.assertEqual(status, 415)

        status, headers, _ = self.request("OPTIONS", "https://horiyuto.github.io",
                                          headers={"Access-Control-Request-Method": "POST",
                                                   "Access-Control-Request-Private-Network": "true"})
        self.assertEqual(status, 204)
        self.assertEqual(headers["Access-Control-Allow-Origin"], "https://horiyuto.github.io")
        self.assertEqual(headers["Access-Control-Allow-Private-Network"], "true")

        status, headers, body = self.request("POST", "http://localhost:8000", payload(), json_type)
        self.assertEqual(status, 503)
        self.assertEqual(headers["Access-Control-Allow-Origin"], "http://localhost:8000")
        self.assertEqual(json.loads(body)["code"], "live")


if __name__ == "__main__":
    unittest.main()

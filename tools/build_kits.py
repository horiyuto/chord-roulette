"""Build the CC0 drum kits used by the Drums tab.

Downloads one hit per channel from CC0 sample libraries, mixes the
microphones down to mono, trims silence, shortens long tails with a fade,
and writes js/kits/<kit>.js with base64 16-bit WAV data. The kit files are
plain scripts so they also load when index.html is opened from disk.

    pip install numpy soundfile
    python tools/build_kits.py
"""

import base64
import io
import json
import os
import sys
import tempfile
import urllib.parse
import urllib.request
import wave

import numpy as np
import soundfile as sf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(tempfile.gettempdir(), 'chord-roulette-kits')

TR808 = 'https://raw.githubusercontent.com/tidalcycles/sounds-tr808-fischer/main/'
VIRTUOSITY = 'https://raw.githubusercontent.com/sfzinstruments/virtuosity_drums/master/Samples/'
VCSL = 'https://raw.githubusercontent.com/sgossner/VCSL/master/'


def acoustic(folder, name, room=0.5, snaremic=0.35, kickmic=0.6):
    """Virtuosity Drums: mix the overhead, room and close microphones of one hit."""
    mics = [('oh', 1.0), ('room', room), ('snaremic', snaremic), ('kickmic', kickmic)]
    return [(f'{VIRTUOSITY}{mic}/{folder}/{mic}_{name}.flac', gain) for mic, gain in mics if gain]


KITS = {
    'tr808': {
        'name': 'TR-808',
        'source': 'Michael Fischer, Roland TR-808 sample set (tidalcycles/sounds-tr808-fischer)',
        'url': 'https://github.com/tidalcycles/sounds-tr808-fischer',
        'license': 'CC0-1.0',
        'sounds': {
            'bd': {'files': [(TR808 + 'bd8/BD2550.WAV', 1.0)], 'max': 1.3, 'gain': 1.0},
            'sd': {'files': [(TR808 + 'sd8/SD2575.WAV', 1.0)], 'max': 0.5, 'gain': 0.8},
            'cp': {'files': [(TR808 + 'cp8/CP.WAV', 1.0)], 'max': 0.6, 'gain': 0.75},
            'ch': {'files': [(TR808 + 'ch8/CH.WAV', 1.0)], 'max': 0.3, 'gain': 0.5},
            'oh': {'files': [(TR808 + 'oh8/OH50.WAV', 1.0)], 'max': 0.6, 'gain': 0.45},
            'lt': {'files': [(TR808 + 'lt8/LT25.WAV', 1.0)], 'max': 0.9, 'gain': 0.75},
            'rs': {'files': [(TR808 + 'rs8/RS.WAV', 1.0)], 'max': 0.25, 'gain': 0.55},
            'cy': {'files': [(TR808 + 'cy8/CY5050.WAV', 1.0)], 'max': 1.6, 'gain': 0.35},
        },
    },
    'acoustic': {
        'name': 'Acoustic',
        'source': 'Virtuosity Drums by Versilian Studios and Karoryfer Samples (sfzinstruments/virtuosity_drums); '
                  'hand claps from the Versilian Community Sample Library (sgossner/VCSL)',
        'url': 'https://github.com/sfzinstruments/virtuosity_drums',
        'license': 'CC0-1.0',
        'sounds': {
            'bd': {'files': acoustic('kick', 'kick_snon_vl3_rr1', room=0.4, snaremic=0.2, kickmic=1.0), 'max': 0.9, 'gain': 1.0},
            'sd': {'files': acoustic('snare', 'snare_center_vl30', snaremic=1.0, kickmic=0.2), 'max': 0.7, 'gain': 0.85},
            'cp': {'files': [(VCSL + 'Idiophones/Struck%20Idiophones/Claps/Clap_rr1.wav', 1.0)], 'max': 0.6, 'gain': 0.7},
            'ch': {'files': acoustic('hh', 'hh_closed_vl3_rr1', room=0.3, snaremic=0.3, kickmic=0), 'max': 0.4, 'gain': 0.5},
            'oh': {'files': acoustic('hh', 'hh_open_vl3_rr1', room=0.3, snaremic=0.3, kickmic=0), 'max': 1.1, 'gain': 0.45},
            'lt': {'files': acoustic('ltom', 'ltom_center_vl12', snaremic=0.3, kickmic=0.3), 'max': 1.0, 'gain': 0.8},
            'rs': {'files': acoustic('snare', 'snare_crossstick_vl12', snaremic=1.0, kickmic=0), 'max': 0.35, 'gain': 0.6},
            'cy': {'files': acoustic('ride', 'ride_ride_vl2_rr1', room=0.3, snaremic=0.2, kickmic=0), 'max': 1.8, 'gain': 0.35},
        },
    },
}


def fetch(url):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, urllib.parse.quote(url, safe=''))
    if not os.path.exists(path):
        print('download', url, file=sys.stderr)
        with urllib.request.urlopen(url) as res, open(path + '.part', 'wb') as out:
            out.write(res.read())
        os.replace(path + '.part', path)
    return path


def load_mono(url):
    data, rate = sf.read(fetch(url), dtype='float64', always_2d=True)
    return data.mean(axis=1), rate


def render(spec):
    mix, rate = None, None
    for url, gain in spec['files']:
        mono, sr = load_mono(url)
        if rate is None:
            rate = sr
        elif sr != rate:
            raise ValueError(f'{url}: sample rate {sr} != {rate}')
        mono = mono * gain
        if mix is None:
            mix = mono
        else:
            n = max(len(mix), len(mono))
            mix = np.pad(mix, (0, n - len(mix))) + np.pad(mono, (0, n - len(mono)))
    peak = np.max(np.abs(mix))
    # Keep 1 ms before the attack
    start = max(0, int(np.argmax(np.abs(mix) > peak * 0.02)) - int(rate * 0.001))
    mix = mix[start:]
    # Drop everything after the level stays under -60 dB, and fade out long tails
    loud = np.nonzero(np.abs(mix) > peak * 0.001)[0]
    end = min(len(mix), int(loud[-1]) + 1 if len(loud) else len(mix), int(rate * spec['max']))
    mix = mix[:end]
    fade = min(len(mix), int(rate * 0.04))
    mix[-fade:] *= np.linspace(1, 0, fade) ** 2
    mix = mix / np.max(np.abs(mix)) * 0.89
    pcm = np.round(mix * 32767).astype('<i2')
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return buf.getvalue(), rate, len(pcm) / rate


def main():
    out_dir = os.path.join(ROOT, 'js', 'kits')
    os.makedirs(out_dir, exist_ok=True)
    for kit_id, kit in KITS.items():
        sounds, gains = {}, {}
        for ch, spec in kit['sounds'].items():
            data, rate, secs = render(spec)
            sounds[ch] = base64.b64encode(data).decode('ascii')
            gains[ch] = spec['gain']
            print(f'{kit_id}/{ch}: {rate} Hz, {secs:.2f} s, {len(data) // 1024} KB', file=sys.stderr)
        meta = {k: kit[k] for k in ('name', 'source', 'url', 'license')}
        lines = [
            f'/* {kit["name"]} drum kit for Chord Roulette. Generated by tools/build_kits.py. */',
            f'/* Source: {kit["source"]} - {kit["url"]} ({kit["license"]}) */',
            '(function (global) {',
            "  'use strict';",
            '  const kits = global.DrumKits || (global.DrumKits = {});',
            f'  kits[{json.dumps(kit_id)}] = Object.assign({json.dumps(meta, ensure_ascii=False)}, {{',
            f'    gain: {json.dumps(gains)},',
            '    wav: {',
        ]
        lines += [f"      {ch}: '{b64}'," for ch, b64 in sounds.items()]
        lines += ['    },', '  });', "})(typeof window !== 'undefined' ? window : globalThis);", '']
        with open(os.path.join(out_dir, f'{kit_id}.js'), 'w', encoding='utf-8', newline='\n') as f:
            f.write('\n'.join(lines))


if __name__ == '__main__':
    main()

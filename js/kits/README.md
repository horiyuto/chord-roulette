# ピアノとドラムのサンプル

素材はすべて **CC0 1.0（パブリックドメイン）** です。`index.html` を直接開いても読み込めるよう、JS ファイルにしています。

## Piano（`piano.js`）

Versilian Studios の [Versilian Community Sample Library](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Chordophones/Zithers/Grand%20Piano%2C%20Steinway%20B/Sus) — [CC0 1.0](https://github.com/sgossner/VCSL/blob/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/LICENSE)

`tools/build_piano.py` は `Chordophones/Zithers/Grand Piano, Steinway B/<奏法>/JHPiano_<奏法>_Close_<音名>_vl<強さ>_rr1.wav` を使います。E3・G♯3・C4・E4・G♯4・C5・E5 の7音、各3種類です。ファイル名の ♯ は `#`。白玉・単発試聴は `Sus` の vl3、弱拍・Pad は vl2（各6秒）、刻みの強拍は [NoSus](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Chordophones/Zithers/Grand%20Piano%2C%20Steinway%20B/NoSus) の vl4（3秒）。左右のマイクの時間差と音量を整え、末尾をフェードしてステレオの MP3（base64）にしています。再生時は一番近い録音を最大2半音移調します。

## ドラム

`tr808.js` と `acoustic.js` は、`tools/build_kits.py` が次の配布元からワンショットを取り込んで作ったファイルです。
マイクをモノラルにまとめ、無音を切り、末尾をフェードし、音量をそろえて 16bit WAV（base64）で入れています。

### 808（`tr808.js`）

Michael Fischer による Roland TR-808 の実機録音 — https://github.com/tidalcycles/sounds-tr808-fischer （CC0 1.0）

| パート | ファイル |
|---|---|
| BD | `bd8/BD2550.WAV` |
| SD | `sd8/SD2575.WAV` |
| CP | `cp8/CP.WAV` |
| CH | `ch8/CH.WAV` |
| OH | `oh8/OH50.WAV` |
| LT | `lt8/LT25.WAV` |
| RS | `rs8/RS.WAV` |
| CY | `cy8/CY5050.WAV` |

### Acoustic（`acoustic.js`）

Versilian Studios と Karoryfer Samples の Virtuosity Drums — https://github.com/sfzinstruments/virtuosity_drums （CC0 1.0）
各パートは `Samples/<マイク>/<フォルダ>/<マイク>_<名前>.flac` のオーバーヘッド・ルーム・スネア・キックのマイクを混ぜています。

| パート | 名前 |
|---|---|
| BD | `kick_snon_vl3_rr1` |
| SD | `snare_center_vl30` |
| CH | `hh_closed_vl3_rr1` |
| OH | `hh_open_vl3_rr1` |
| LT | `ltom_center_vl12` |
| RS | `snare_crossstick_vl12` |
| CY | `ride_ride_vl2_rr1` |

CP（クラップ）だけは Versilian Community Sample Library の `Idiophones/Struck Idiophones/Claps/Clap_rr1.wav` — https://github.com/sgossner/VCSL （CC0 1.0）

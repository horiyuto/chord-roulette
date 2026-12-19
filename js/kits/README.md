# ドラムのサンプル

`tr808.js` と `acoustic.js` は、`tools/build_kits.py` が次の配布元からワンショットを取り込んで作ったファイルです。
マイクをモノラルにまとめ、無音を切り、末尾をフェードし、音量をそろえて 16bit WAV（base64）で入れています。
`index.html` を直接開いても読み込めるよう、JS ファイルにしています。

素材はすべて **CC0 1.0（パブリックドメイン）** です。配布元の LICENSE で確認しています。

## 808（`tr808.js`）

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

## Acoustic（`acoustic.js`）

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

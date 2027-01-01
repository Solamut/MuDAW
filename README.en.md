<div align="center">

[繁體中文](README.md) · **English**

# Pavilion of Clouds

Feel like singing? Open a page and record.<br>Mujiu's online studio: record vocals, fix the sound and export, all in one page. Free and open source.

<p>
  <a href="https://mujiu.solamut.com/daw/?lang=en"><img src="https://img.shields.io/badge/Open-the_studio-1C6E73?style=for-the-badge&labelColor=173A41" alt="Open the studio"></a>
  <a href="#start-in-30-seconds"><img src="https://img.shields.io/badge/No_install-computer_%26_phone-46656D?style=for-the-badge&labelColor=173A41" alt="No install, computer and phone"></a>
  <a href="#the-tools"><img src="https://img.shields.io/badge/Ten-vocal_tools-B98A3C?style=for-the-badge&labelColor=173A41" alt="Ten vocal tools"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-453B76?style=for-the-badge&labelColor=173A41" alt="AGPLv3"></a>
</p>

<a href="https://mujiu.solamut.com/daw/?lang=en"><img src="docs/images/mujiu/studio-en.png" width="100%" alt="The studio on a computer: backing and vocal tracks on the timeline, vocal tools below"></a>

</div>

## What this is

Pavilion of Clouds is the recording studio of the VTuber Mujiu, and anyone can come in and sing. Add a backing track, put on headphones, press record, pick a preset, and leave with a finished song.

Tools go by their real names, such as EQ, compressor and limiter. If one is new to you, press "?" at the top right and hover over it for an explanation.

Sound is processed in your browser. The page has no upload.

## Start in 30 seconds

1. Open the [studio](https://mujiu.solamut.com/daw/?lang=en). Nothing to install, no account.
2. Drag in a backing track, put on headphones, press the red record button and allow the microphone.
3. When you are done, pick a one-tap preset, listen, then press Export.

Phones work too, with bigger buttons and fewer steps. For a lot of multitrack editing, use Chrome or Edge on a computer.

Drafts are saved in your browser and disappear if you clear site data. **Download a backup of anything important from Local data.** See the [changelog](CHANGELOG.md) for what is new.

## The tools

Every track can use all ten. Each one downloads the first time you need it.

| Tool | Also called | When to use it |
|:-:|---|---|
| <img src="studio/web-studio/src/ui/art/hush.svg" width="56" alt=""><br>**Denoise** | Noise reduction | A fan, air conditioning or hum that never stops. |
| <img src="studio/web-studio/src/ui/art/click.svg" width="56" alt=""><br>**De-click** | Mouth de-click | Mouth clicks, or pops from breath hitting the mic. |
| <img src="studio/web-studio/src/ui/art/room.svg" width="56" alt=""><br>**De-reverb** | Room reduction | An empty room makes you sound far away. |
| <img src="studio/web-studio/src/ui/art/magnet.svg" width="56" alt=""><br>**Pitch** | Pitch correction | A few notes drifted. This brings them to the nearest pitch. |
| <img src="studio/web-studio/src/ui/art/ride.svg" width="56" alt=""><br>**Level** | Vocal rider | Some lines are too quiet, others too loud. |
| <img src="studio/web-studio/src/ui/art/eq.svg" width="56" alt=""><br>**EQ** | Equalizer | The voice is muffled, harsh or nasal. |
| <img src="studio/web-studio/src/ui/art/ess.svg" width="56" alt=""><br>**De-ess** | De-esser | S sounds are too sharp. |
| <img src="studio/web-studio/src/ui/art/glue.svg" width="56" alt=""><br>**Compress** | Compressor | Loud and quiet are too far apart. |
| <img src="studio/web-studio/src/ui/art/space.svg" width="56" alt=""><br>**Reverb** | Reverb | The voice is too dry and needs a tail. |
| <img src="studio/web-studio/src/ui/art/push.svg" width="56" alt=""><br>**Limit** | Limiter | Goes last and stops loud parts from clipping. |

Prefer not to tweak? Use a one-tap preset:

| Preset | Good for |
|---|---|
| **Among Clouds** | Clear and open, with a little space |
| **Ninth Heaven** | Wide reverb and bright highs |
| **Rainy Night** | Warm and close, for ballads and lullabies |
| **Still Water** | Lowers constant noise, keeps the tone |

There are also presets for common problems: muffled sound, uneven volume, harsh S sounds, room echo and drifting pitch.

## What it looks like

<table>
<tr>
<td width="68%"><img src="docs/images/mujiu/stems-en.png" alt="Export window with a choice of stereo mix or stems"><br>Export a stereo WAV, or stems with one file per track. Take them Pre-FX, Pre-Fader or Post-Fader, ready for a mix engineer.</td>
<td width="32%"><img src="docs/images/mujiu/phone-en.png" alt="The phone layout"><br>On a phone: record, edit, mix, adjust effects and export.</td>
</tr>
</table>

- **Keep every take:** recording the same part again keeps the earlier ones. Press the number on the track to show them, then drag across the parts you like. Joins are crossfaded for you.
- **Effects you can really adjust:** type any value and hear changes as you turn a control during playback, with a spectrum, input, output and gain reduction meters, and comparison with the original.
- **Change things over time:** press A and draw on the clips. Lift the chorus, add reverb to the end of a line, or automate an effect.
- **One shared space:** pick a reverb for the whole song and choose how much each track sends.
- **Clip by clip:** hover over a clip to set its level before the effects, mute it or solo it.
- **Crash recovery:** takes are saved while you record. If the tab closes halfway, you can recover the take next time.
- **Resize the layout:** drag the edge of the track headers, the effects panel or a single track. Scroll over the track headers to make every track taller or shorter.
- **Hear yourself:** press the headphone button next to Record to hear yourself right away, with a level bar, EQ, compressor and limiter. Recording setup can test whether the delay is low enough not to notice.
- **Your devices:** choose the microphone and playback device in Settings.
- **Two languages:** Traditional Chinese and English, detected automatically or set by you.

## The catches

- One backing track and up to four vocal tracks, 15 minutes at most.
- There are no reverb sends or automation.
- Whether your own voice sounds late depends on your device. Some Windows computers and all Bluetooth headphones have a noticeable delay, so test it first. Not available on phones.
- Real microphones, iPhone, Safari and Windows have not been fully tested yet. Record a short test first.
- Kept takes use memory and storage. Delete the ones you do not need in Local data. Phones do not keep takes; recording again replaces the old one.
- Safari and Firefox cannot choose a playback device and use the system default. Safari may clear drafts after about a week without a visit.
- There are no built-in backing tracks. Use files you have the right to use.

Something broken, or an idea? Write to solamut.studio@gmail.com.

## For people who want to build it

<details>
<summary><b>Build from source</b></summary>

You need Node.js 22 or later and Emscripten 7.0.5.

~~~bash
git clone https://github.com/Solamut/MuDAW.git
cd MuDAW/studio
bash web/build.sh                                      # compile the effects to WASM
node web-studio/build.mjs build-web web-studio/dist    # build the page
node web-studio/serve.mjs                              # open http://localhost:8765/
~~~

Tests, deployment and file layout are in the [developer notes](studio/web-studio/README.md), and the project format is in [FORMAT.md](studio/web-studio/FORMAT.md) (both in Chinese).

</details>

<details>
<summary><b>What is in this repo</b></summary>

- `studio/web-studio/`: Pavilion of Clouds, the version that is online.
- `studio/core/`: the ten tools, in C++.
- `studio/web/`: compiles the tools to WebAssembly and tests them against native builds.
- Retake the README screenshots with `node web-studio/tests/readme-shots.mjs`.

</details>

## Open-source code used here

Pavilion of Clouds is based on [ScissorSound](https://github.com/Subaiyaya/scissorsound) by Subaiyaya (AGPL-3.0). The project as a whole is not a modified Audacity, but **the de-click tool is adapted from Audacity**.

| Tool | Source | Licence |
|---|---|---|
| De-click | `ClickRemovalBase.cpp` from [Audacity 3.7.9](https://github.com/audacity/audacity/blob/Audacity-3.7.9/libraries/lib-builtin-effects/ClickRemovalBase.cpp), Craig DeForest | GPL-2.0-or-later, used under GPLv3 |
| EQ | [ZLEqualizer 1.4.2](https://github.com/ZL-Audio/ZLEqualizer), zsliu98 | AGPLv3 |
| De-reverb | [NARA-WPE 0.0.11](https://github.com/fgnt/nara_wpe), Paderborn University | MIT |
| Reverb | [CloudSeedCore](https://github.com/GhostNoteAudio/CloudSeedCore), Ghost Note Audio | MIT |
| Limit | [libebur128 1.2.6](https://github.com/jiixyj/libebur128), Jan Kokemüller | MIT |

The clip volume knob, mute, solo, layout resizing, take comping and effects panel are inspired by REAPER, and the phone layout by BandLab. The details differ, and no code from either is used.

Sources, licences and changes for each are in [Credits and licences](THIRD_PARTY_NOTICES.md).

## Licence

The code is [AGPLv3](LICENSE). Use it, change it, share it. If you share a changed version or run it as a website for others, publish that code too.

**Mujiu's name, logo and artwork are not covered by the AGPL. All rights are reserved**, and commercial use is not allowed. Streams, videos and thumbnails may show the site, including monetised ones. Before you distribute your own version, replace the name and artwork. Full terms are in the [artwork licence](studio/web-studio/ART-LICENSE.md).

Your recordings are yours. We claim no rights to them.

---
name: sensor-firmware
description: How to choose a model, a starting project, and a toolchain for firmware on the weather station's sensor boards.
---

# Sensor firmware

This skill covers firmware for the three sensor boards in the weather station: the wind board, the rain gauge, and the air-quality board. Each runs a small model on its signal processor and reports to the hub over `i2c` at `0x48`. Builds go through `make firmware BOARD=<name>`, and the output lands in `build/<name>/firmware.bin`.

The board definitions, pin maps, and reference recordings live in the shared hardware repository. Read the release notes before starting, because the pin maps changed in the last revision: `https://hardware.example.org/weather-station/boards/releases/2026-11/notes/pin-maps-and-calibration-tables-for-revision-c-boards.html`.

## Choosing a starting point

| Goal | Model | Start from |
| --- | --- | --- |
| Detect gusts above a threshold on the wind board | **Gust detector**, a two-layer recurrent network over 2-second windows of anemometer pulses | `projects/wind/gust-detector/` with the `config/thresholds.yaml` from the hub |
| Classify rain intensity from the tipping bucket | **Rain classifier**, a small decision forest over tip intervals and temperature | `projects/rain/intensity-forest/` and the recordings in `data/rain/2025-autumn/` |
| Estimate particulate concentration from the optical sensor | **PM regressor**, a quantized linear model with a temperature correction term | `projects/air/pm-regressor/` with calibration from `calibration/air/revision-c.csv` |
| Flag a sensor that has drifted out of calibration | **Drift monitor**, running statistics compared against the board's stored baseline | `projects/common/drift-monitor/`, enabled with `DRIFT_MONITOR=1` at build time |
| Wake the hub only when the weather is changing | **Change detector**, a threshold on the rolling variance of pressure and wind speed | `projects/common/change-detector/` and the power budget in `docs/power.md` |
| Recognise a bird landing on the wind vane | **Perch classifier**, a convolutional network over vane vibration spectra | `projects/wind/perch-classifier/` with the labelled clips in `data/wind/perch/` |
| Try a new model on a board without flashing it | **Replay harness**, which feeds stored recordings to the model on a desktop build | `tools/replay/` with any recording from `data/` and the board's `pins.toml` |

Each board's processor differs, so check its architecture before choosing a compiler target:

| Part | DSP arch | Notes |
| --- | --- | --- |
| Wind board | `v66` | Floating point is slow here; use the quantized models and keep windows short. |
| Rain gauge | `v68` | Enough memory for the decision forest and two full recordings at once. |
| Air-quality board | `v69` | Has the vector unit; build with `--hvx` so the regressor uses it. |
| Hub | `v73` | Runs the replay harness and collects every board's reports over `i2c`. |

The compiler target is set in `boards/<name>/target.mk`, and `make check-target` confirms that it matches the part before a build starts.

## Building and flashing

```sh
make firmware BOARD=wind MODEL=projects/wind/gust-detector CONFIG=config/thresholds.yaml TARGET=v66 OPTIMIZE=size
flash-tool --port /dev/ttyUSB0 --board wind --image build/wind/firmware.bin --verify --reset-after --log flash.log
replay --board wind --model build/wind/model.tflite --recording data/wind/2026-03-gusty.wav --report replay.json
```

The first line builds the image, the second writes it to the board over USB and checks it, and the third runs the same model on a stored recording so you can compare its output with what the board reports.

If flashing fails with a timeout, hold the board's boot button while connecting it, then run the command again. A board that reports nothing after flashing usually has the wrong pin map; compare `boards/wind/pins.toml` with the release notes.

## Working through a change

1. **Record first.** Capture at least an hour of real signal from the board with `record --board wind --minutes 60` before changing the model, so there is something to compare against.
2. **Change one thing.** Change the model, the thresholds, or the pin map, but not more than one of them in a single build.
3. **Replay before flashing.** Run the replay harness on the recording and read its report; a model that misbehaves there will misbehave on the board.
4. **Flash and watch.** Flash one board, watch its reports on the hub for a day, and only then flash the others.

Keep in mind:

- Recordings are large; keep them out of the repository.
- The hub drops reports from a board whose clock has drifted by more than two seconds.

> [!WARNING]
> Never flash a board that is mounted on the mast during rain. The boot button is not sealed, and the board must be opened to press it.

When the change is done, write what you changed and what the replay report showed in `CHANGES.md` beside the project, so the next person can see why the board behaves as it does.

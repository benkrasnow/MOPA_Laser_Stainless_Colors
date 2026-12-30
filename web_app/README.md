# SteelColor web app

Turns a picture into colors on stainless steel, using a MOPA laser that can change frequency partway through a scan line. It is one HTML file that drives the laser directly over USB. Nothing is installed, and your pictures stay on your computer.

**This controls a class 4 laser.** Wear eye protection rated for 1064 nm, use an enclosure or a controlled area, and stay with the machine while it runs. The software Stop button is not an emergency stop.

## What you need

- A Cloudray GM100: JPT M7 100 W MOPA source, EZCAD2 (BJJCZ) USB board. This is the only machine it has been used with. Other lasers with the same board may need different settings.
- Chrome or Edge on a computer. Other browsers can't talk to USB devices this way.
- On Windows, the USB driver that LightBurn installs. Close LightBurn and EZCAD first, because only one program can use the laser at a time.

## Start

1. Download [steelcolor.html](steelcolor.html) (the download button is at the top right of the file's page on GitHub) and open it in Chrome or Edge.
2. Connect in the **Laser** card. Practice mode lets you try everything without a laser.
3. Check the field size and lens correction. The defaults are for one GM100 with a 290 mm lens, so mark something of a known size and measure it.
4. Press **Frame** to see the job's position with the red light, then **Start marking**.

## Calibrate

Starter colors for 304 stainless are included, but your laser and steel will differ, so measure your own:

1. **Test grid:** mark a grid with frequency across and power or pulse width down.
2. **Photo:** photograph it next to plain white paper, in the same light, and load the photo. The grid's corner marks are found for you, and you can drag them if they're off.
3. **Best row:** pick the row with the widest range of colors.
4. **Color model:** limit the frequency range if the ends look weak, then use the colors for pictures.

## Create

Load a picture and the preview shows how it should look on steel. Stainless has no true green at these settings, so **Missing greens** chooses what greens become. You can also smooth color steps, recolor areas with the paint bucket and add black outlines in a separate pass. **Save project** keeps the picture and all its settings in one `.steelcolor` file.

## How it changes color within a line

A picture uses one power, pulse width, speed and line spacing, and only the frequency changes. The driver writes a new pulse period into the controller's command list between two mark commands on the same scan line.

The controller sets the period in 50 ns steps, so only about 55 different frequencies exist between 262 and 900 kHz. **In-between shades** alternates two neighboring frequencies from line to line to get more. That option hasn't been checked on steel yet.

## Changing the code

The source is in `src/`. Run `node build.js` to rebuild `steelcolor.html`. Machines are listed in `MACHINES` in `src/engine.js`, and a different controller also needs a class in `DRIVERS`.

The USB protocol follows the balormk driver in [MeerK40t](https://github.com/meerk40t/meerk40t) (MIT license), with changes made to match what LightBurn sends to this laser.

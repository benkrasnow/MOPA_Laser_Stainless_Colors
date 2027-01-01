# MOPA_Laser_Stainless_Colors
MOPA laser settings to make colorful oxide layers on stainless steel

I used a Cloudray GM100 MOPA laser engraver with 290mm focal length F-theta lens :  https://www.cloudraylaser.com/products/cloudray-gm-100-litemarker-100w-fiber-laser-marking-engraver-with-4-3-x-4-3-scan-area?variant=43545779830945
![GM100](GM100.png)


YouTube video for this project: https://www.youtube.com/watch?v=RsGHr7dXLuI


## New: change colors along a single scan line

The color of the oxide depends on the laser settings, and LightBurn uses one group of settings per layer. A picture with many colors therefore becomes many layers, each marked separately.

The new [web app](web_app/) has its own laser driver that can change the settings **partway through a scan line**, without stopping the beam's motion. One pass over the steel can sweep through the whole range of colors, so photos and smooth color gradients become practical.

![SteelColor web app: the original picture above, and the preview on stainless below](web_app/screenshot.png)

- **How it works:** the driver talks directly to the laser's EZCAD2 (BJJCZ) controller over USB, and puts a new pulse frequency into the command list each time the color changes along a line. Power, pulse width, speed and line spacing stay the same for the whole picture, and frequency alone picks the color.
- **What the software does:** it marks a test grid, reads the colors from a photo of it, and builds a color model for your laser and steel. It then converts a picture into laser frequencies, with a live preview of how it should look on stainless.
- **How to run it:** download [steelcolor.html](web_app/steelcolor.html) and open it in Chrome or Edge on a computer. There is nothing to install. See the [web app README](web_app/README.md) for the steps.

It has only been used with the Cloudray GM100 (JPT M7 100 W) so far. It controls a class 4 laser, so wear eye protection rated for 1064 nm and stay with the machine while it runs.


All substrates are polished stainless steel. .048"  (1.2mm) is great because it doesn't warp much.  .036" (0.9mm) is acceptable, but thinner metal has a lot of problems with warping.   https://www.mcmaster.com/9785K12/   https://www.mcmaster.com/9785K13/     I used a vacuum chuck to hold the sheet metal flat while engraving:  https://www.ebay.com/itm/276754053418  https://www.clampusystems.com/product-category/vacuum-tables/sg-vacuum-table-series/



![Color Wheel](color_wheel.jpg)
![Lightburn Screenshot](lightburn_screenshot.jpg)

![Color cartoons](color_cartoons.jpg)



For a 100W JPT M7 laser  (Cloudray GM100)

         Speed (mm/s) /  Power (%)  /  Pulse length (ns)  /  Frequency (KHz)  /  Interval (mm)
         
Black  800 / 30 / 60 / 300 / .003

White  800 / 19 / 6 / 1500 / .003

Gray   800 / 18 / 6 / 1000 / .001

Purple 800 / 18 / 6 / 367 / .002

Blue   800 / 18 / 6 / 500 / .002

Green  800 / 18 / 6 / 570 / .002

Yellow 800 / 25 / 6 / 200 / .002

Orange 800 / 20.4 / 6 / 266 / .002

Red    800 / 18 / 6 / 333 / .002

Brown  700 / 24.4 / 60 / 300 / .003






6ns pulse length swatches
![6ns Color Swatch](6ns_color_swatches.jpg)

Green color swatches
![Green colors](green_swatches.jpg)

Interval swatches
![Line interval](Interval_swatches.jpg)

Red swatches
![Red colors](60ns_color_swatches.jpg)


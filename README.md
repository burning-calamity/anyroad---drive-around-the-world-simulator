# Anyroad

Drive a car, run a train or fly a plane anywhere on Earth, in the browser. Pick a spot on the globe and go: real streets, railways, runways, hills, bridges and tunnels.

## Run it

    node server.mjs

Then open http://localhost:5173. There is nothing to install or build, but you need an internet connection: the world streams in as you travel. Any static web host can serve this folder too.

## Controls

Keys 1, 2 and 3 switch between car, train and plane wherever you are. M opens the map, C changes camera, N the time of day, H sounds the horn, V starts and stops a film, F shows what each part of the picture costs, Esc opens the options.

| | Car | Train | Plane |
| --- | --- | --- | --- |
| W / S | Go, brake | Go, brake | More, less power |
| A / D | Steer | Set the points left or right at the next junction | Bank |
| Arrow keys | Same as W A S D | Same as W A S D | Up climbs, down dives, left and right bank |
| Space | Handbrake | Emergency brake | Wheel brakes, air brake |
| Shift | Boost | | Extra power, afterburner on the Peregrine and Nightjar |
| G | Autodrive | Autopilot | Autopilot |
| X | Extreme autodrive on and off | | |
| R | Back to the road | Change ends | Level out |
| Others | T sprint, J skip ahead | | L lands it for you |

**Car.** On the map, "Start from here" and "Drive me here" plan a trip, and autodrive takes it. Without a destination it stays on the road you are on, by its name and number, and turns off only where that road ends. It obeys lights, gives way to people, trains and crossing traffic, gets in lane for its next turn, passes stopped cars, and turns round in the road at a dead end. If it ends up on the wrong half of a dual carriageway it keeps going the same way, dodges what comes, and crosses back at the first gap. Steer at any time to take over.

**Extreme autodrive.** Press X, or choose Extreme as the autodrive pace in the options. It ignores lights, lanes, limits and the direction of traffic, and threads between the other cars as fast as the car can manage. On expressways it slips through the emergency gaps in the median to use the other side for a few seconds when its own is blocked. It brakes only when there is no gap, and it always leaves room for people and trains. The panel counts your near misses. X again goes back to careful driving.

**Train.** You start on the railway nearest your pin. The round sign shows the speed limit for the bend you are on. The plate at the top gives the next station and the next junction. Stop with the middle of the train at the station to open the doors and score points. The City Tram needs a town with tram lines.

**Plane.** Start on the nearest runway or in the air over your pin. Easy handling levels the wings when you let go. Realistic lets you roll and loop. The Nightjar is the fastest: it needs a long runway, and thin air high up to reach Mach 3. "Fly me here" sets a destination for the autopilot.

**Films.** V records what you see, without the panels, and saves it as a WebM file (up to a minute, no sound). Every frame adds up eight moments, so fast things blur as they do on film. The game runs in slow motion meanwhile; the film does not. This needs Chrome or Edge, and Detail on Medium or High.

**Options:** ground (drawn or satellite), detail, frame times, weather, units, handling, which way the up arrow flies, autodrive pace, traffic, people/trains/boats/planes, sound, time of day.

There is code for gamepads and touch screens too, but neither has been tested yet. `#lat,lon` in the address opens the map at that place.

## Where the world comes from

| Data | Source |
| --- | --- |
| Roads, railways, runways, buildings, water, land use | OpenStreetMap, as OpenMapTiles vector tiles from OpenFreeMap |
| Elevation | Terrain Tiles on AWS (Terrarium) |
| Natural land colour | Natural Earth, from OpenFreeMap |
| Place search | Photon by Komoot |
| Autodrive routes, nearest road | OSRM's public server, with FOSSGIS as backup. They receive the start and end points |
| Satellite ground (optional) | Esri World Imagery. Check Esri's terms before putting this on a public site |

These are free shared services. If the game gets real traffic, host your own copies or use a paid provider.

Mountains keep their true shape: the elevation data gives a height every 20 m or so, and `src/mountain.js` adds the crests, ledges and gullies it is too coarse to hold. That fine detail is made up. It fades out near roads and houses.

Building types, road surfaces, ships, liveries and the shape of most bridges are worked out from size, use and region, not surveyed. The towers of big bridges stand on the small islands and shores the map shows below them, or where the map has the towers themselves. About twenty famous bridges have their true form (the `KNOWN` list in `src/bridge.js`).

Boats sail wherever the water is wide enough for them: thirteen kinds, from container ships and cruise liners to barges on rivers and sailing boats at their moorings. None of them follows a real timetable.

## Code

- `src/main.js` ties it together: menu, input, cameras, the main loop
- `src/roadnet.js` stitches roads and tracks across tile edges and works out heights, so bridges and tunnels meet exactly
- `src/levels.js` settles which road surfaces are one and the same (slip roads, junctions, level crossings) and which pass over each other, and moves side-by-side roads at different heights apart
- `src/seam.js` makes the roads of neighbouring map tiles meet at the same height
- `src/tunnel.js` builds tunnels, underpasses and their mouths
- `src/bridge.js` decides where towers stand and builds them with their cables, and arches, trusses, stone viaducts and cantilevers
- `src/tile-worker.js` turns a map tile into terrain, road surfaces, barriers, buildings and trees
- `src/buildings.js` picks and shapes a building type; `src/facade.js` draws walls, roofs and the rooms behind the windows
- `src/stuff.js` is what roads, bridges and street furniture are made of: asphalt, concrete slabs, setts, brick, painted steel, masonry, bare metal
- `src/probe.js` is what shiny things mirror: a small cube of pictures round the player, and the last picture on the screen for puddles
- `src/world.js` streams tiles, holds the materials, and answers "what is under this wheel?"
- `src/physics.js` is the car; `src/rail.js` driving a train; `src/flight.js` flying, autopilot and autoland
- `src/carmesh.js`, `trainmesh.js`, `planemesh.js` hold the vehicle models; `src/bodywork.js` the car skins and paint
- `src/traffic.js`, `trains.js`, `planes.js`, `people.js` run everything else that moves; `src/lanes.js` follows roads and rails for all of them
- `src/boats.js` keeps a chart of the water and sails the boats on it; `src/boatmesh.js` holds their models
- `src/autodrive.js` fetches routes and drives them; `src/wild.js` is the extreme driver; `src/across.js` finds the other half of a dual carriageway and the gaps to it; `src/places.js` finds the nearest railway or runway
- `src/photo.js` keeps sharp satellite photos under and around the car
- `src/sky.js` is the sun, the moon and the weather; `src/atmo.js` the air itself (Rayleigh and Mie scattering, ozone)
- `src/relief.js` keeps a picture of the land from above: heights, how high the shade of the mountains reaches, distance to the shore. Light, haze and sea all read it
- `src/shade.js` is how everything is lit: one sun with soft shadows, hills and clouds in its way, and the light of the sky
- `src/mountain.js` is the mountain detail; `src/rock.js` what the ground is made of
- `src/skin.js` holds plates, rivets, worn edges and soot for aircraft and trains
- `src/sea.js` is the water: 72 waves, mirror image, foam, wake and spray
- `src/volume.js` marches through clouds, haze and light shafts; `src/clouds.js` is the rain
- `src/film.js` puts the picture together and gives it the look of film; `src/record.js` saves films; `src/gpu.js` times each part
- `src/paint.js`, `ribbon.js`, `grass.js`, `trees.js`, `sprint.js`, `effects.js`, `audio.js`, `hud.js`, `map.js`
- `dev/autopilot.js` and `dev/audit.js` are test tools the game does not load: they drive trips, check landings, and look for steps, impossible gradients and road surfaces that overlap at different heights

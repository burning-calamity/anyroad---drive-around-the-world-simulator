# Anyroad

Drive a car, run a train, fly a plane or sail a boat anywhere on Earth, in the browser. Pick a spot on the globe and go: real streets, railways, runways, seas, rivers, hills, bridges and tunnels.

## Run it

    node server.mjs

Then open http://localhost:5173. There is nothing to install or build, but you need an internet connection: the world streams in as you travel. Any static web host can serve this folder too.

Visitor IP reporting is handled by the Node server, not static hosting. To enable it, set `TARGET_URL` to an HTTPS webhook URL when starting the server. If requests arrive through trusted reverse proxies, set `TRUSTED_PROXY_HOPS` to their count so the visitor address can be read from `X-Forwarded-For`. Load the page only after the parent page has obtained the visitor's consent.

## Controls

Keys 1 to 4 switch between car, train, plane and boat wherever you are. M opens the map, C changes camera, N the time of day, H sounds the horn, V starts and stops a film, F shows what each part of the picture costs, Esc opens the options.

| | Car | Train | Plane | Boat |
| --- | --- | --- | --- | --- |
| W / S | Go, brake | Go, brake | More, less power | Ahead, astern |
| A / D | Steer | Take the track on the left or right | Bank | Rudder |
| Arrow keys | Same as W A S D | Same as W A S D | Up climbs, down dives, left and right bank | Same as W A S D |
| Space | Handbrake | Emergency brake | Wheel brakes, air brake | Take the way off |
| Shift | Boost | Boost | Extra power, afterburner on the Peregrine and Nightjar | Boost |
| G | Autodrive | Autopilot | Autopilot, also takes off | Autopilot |
| X | Extreme autodrive on and off | | | |
| R | Back to the road | Change ends | Level out | Out into open water |
| Others | T sprint, J skip ahead | J skip the next stop | L lands it for you | J skip ahead |

**Car.** On the map, "Start from here" and "Drive me here" plan a trip, and autodrive takes it. Without a destination it stays on the road you are on, by its name and number, and turns off only where that road ends. It obeys lights, gives way to people, trains and crossing traffic, gets in lane for its next turn, passes stopped cars, and turns round in the road at a dead end. In narrow streets it looks at the walls on both sides and keeps to the middle of the gap, and where a corner is too tight for one go it backs up and tries again. If it ends up on the wrong half of a dual carriageway it keeps going the same way, dodges what comes, and crosses back at the first gap. Steer at any time to take over.

**Car handling.** Six kinds, in the options: Easy holds the lane for you, Realistic grips like a road car, Sport is sharper, Rally likes dirt, Drift slides and can be held, and Driving on ice is what Realistic used to be. Autodrive holds the car steady with every one of them.

**Extreme autodrive.** Press X, or choose Extreme as the autodrive pace in the options. It ignores lights, lanes, limits and the direction of traffic, and threads between the other cars as fast as the car can manage. On expressways it slips through the emergency gaps in the median to use the other side for a few seconds when its own is blocked. It brakes only when there is no gap, and it always leaves room for people and trains. The panel counts your near misses. X again goes back to careful driving.

**Train.** You start on the railway nearest your pin. The round sign shows the speed limit for the bend you are on. The plate at the top gives the next station and the next switches. A and D (or the two buttons on the right) take you to the track on that side: over the next switch that leads there, or, where a track runs alongside and no switch is near, straight across to it. Press the same key again to change your mind. Stop with the middle of the train at the station to open the doors and score points. Without a journey the autopilot calls at every station, changes ends where the line ends, and goes round a train that stands in its way if there is a free track beside it. The City Tram needs a town with tram lines.

**Train journeys.** Choose Train on the map, then pick stations one after the other: the ones near the pin are listed, and you can move them up and down or take them out again. The line on the map follows the real tracks, with a numbered flag at each stop and the distance and time below. "Start from your train" plans from where you are. Once under way the autopilot sets the points at every junction, crosses to the track beside where it has to, waits at each planned stop and changes ends where the journey turns back. It can also call at the stations in between. J leaves out the next stop. If you drive off the planned way, one key plans a new one from where you are. Journeys follow the map's tracks, not a timetable, and some lines the map leaves broken cannot be planned across.

**Train boost.** Hold Shift for up to 16 seconds of extra pull and a top speed 40 % higher. The bar shows what is left; it fills again in 26 seconds. The autopilot still brakes for bends, stations and red signals.

**Plane.** Start on the nearest runway or in the air over your pin. Easy handling levels the wings when you let go. Realistic lets you roll and loop. Clouds are bumpy inside and wet the glass. The Nightjar is the fastest: it needs a long runway, and thin air high up to reach Mach 3. "Fly me here" sets a destination for the autopilot. It does the whole flight: takes off (from the beginning of the runway if need be), climbs to a height that suits the distance, flies round mountains it cannot climb over, comes down in time and lands if there is a runway within 30 km of the pin. Without a runway it circles.

**Boat.** Twelve of them, from a jet ski to a container ship, on any sea, lake or river with room for the hull. You start on the nearest water that is big enough. Small ones turn at once and jump the waves; a big ship needs minutes to gather way and a long bend to turn. The sailing yacht lives on the wind: it pushes best from the side and not at all from ahead, where the motor helps out. Shores, quays, piers and other boats stop you, and so do bridges too low for the boat. "Take me here" looks for a way over the water, round capes and islands, and the autopilot follows it: it keeps off the shore, gives way to other boats, creeps through narrow places and looks for another way when a bridge turns out too low. It takes you as near to the pin as the boat fits. Water depth, currents, locks and shipping lanes are not known to the game: this is no chart to navigate by.

**Weather.** Fourteen kinds, from a clear sky to thunderstorms, blizzards and sandstorms, or weather that changes by itself. It is not only to look at: rain and snow take grip away, wind bends the trees, raises the sea and drives the clouds, puddles fill, snow settles. The wind and the pace of the clouds have settings of their own. None of it is today's real weather. If your system asks for reduced motion, lightning glows softly and does not flicker.

**Films.** V records what you see, without the panels, and saves it as a WebM file (up to a minute, no sound). Every frame adds up eight moments, so fast things blur as they do on film. The game runs in slow motion meanwhile; the film does not. This needs Chrome or Edge, and Detail on Medium or High.

**Options:** ground (drawn or satellite), detail, frame times, weather, wind, how fast the clouds move, units, handling of car and plane, which way the up arrow flies, autodrive pace, traffic, people/trains/boats/planes, sound, time of day.

There is code for gamepads and touch screens too, but neither has been tested yet. `#lat,lon` in the address opens the map at that place.

## Where the world comes from

| Data | Source |
| --- | --- |
| Roads, railways, runways, buildings, water, land use | OpenStreetMap, as OpenMapTiles vector tiles from OpenFreeMap |
| Elevation | Terrain Tiles on AWS (Terrarium) |
| Japan: heights, and the buildings OpenStreetMap lacks | GSI Tiles (dem5a, dem, experimental_bvmap) from the Geospatial Information Authority of Japan (国土地理院), processed. The building tiles are an experiment of theirs and may change; without them the game falls back to the sources above |
| Natural land colour | Natural Earth, from OpenFreeMap |
| Outlines of car parks | OpenStreetMap's own vector tiles (Shortbread) at vector.openstreetmap.org, with VersaTiles as backup. Their [usage policy](https://operations.osmfoundation.org/policies/vector/) allows normal viewing, not bulk downloads |
| Measured 3D buildings | Japan: Project PLATEAU of the Ministry of Land, Infrastructure, Transport and Tourism (308 towns and wards, CC BY 4.0). Switzerland: swissBUILDINGS3D by swisstopo. Netherlands: 3DBAG by tudelft3d and 3DGI (CC BY 4.0) |
| Long bridges | Wikidata (public domain), stored in `src/spans.js` |
| Place search | Photon by Komoot |
| Autodrive routes, nearest road | OSRM's public server, with FOSSGIS as backup. They receive the start and end points |
| Satellite ground (optional) | Esri World Imagery. Check Esri's terms before putting this on a public site |

These are free shared services. If the game gets real traffic, host your own copies or use a paid provider.

Mountains keep their true shape: the elevation data gives a height every 20 m or so, and `src/mountain.js` adds the crests, ledges and gullies it is too coarse to hold. That fine detail is made up. It fades out near roads and houses. What a mountain is made of (pale limestone, granite, red sandstone, basalt and so on) comes from a rough list of regions in `src/rock.js`, not from a geological map.

Balconies, awnings, doors, fire escapes and the poles with their wires are typical of a region, not of the very house or street. Building types, road surfaces, ships, liveries and the shape of most bridges are worked out from size, use and region, not surveyed. The towers of big bridges stand on the small islands and shores the map shows below them, or where the map has the towers themselves. About twenty famous bridges have their true form (the `KNOWN` list in `src/bridge.js`).

Where the map shows a town but hardly any buildings, the streets are filled with houses of the size usual in that region. They are made up. In Japan the national survey knows nearly every house, so nothing is made up there.

Buildings come as close to the real ones as open data allows. Every house is first built from its outline on the map. With satellite ground on, its roof takes its colour from the aerial photo, and near you it wears the photo itself. Where a country publishes measured 3D models, the real shapes and heights are streamed in within about 600 m and take the place of the invented ones; this costs some 10 to 30 MB in a city centre and can be switched off in the options. Walls, windows and balconies are always the game's own.

Aerial photos lie up to a few metres off the map and lean to green in many places. The game measures both for each map tile and corrects them. With satellite ground on it also looks for car parks nobody has mapped: grey, open, speckled ground beside a road, or, away from roads, painted bays that repeat every two and a half to three metres. It leaves out squares, schools and dense old towns in Europe, but it can still be wrong.

Some 400 of the world's longest bridges are known by name: their main span, kind, tower height and room for ships come from Wikidata, so they have their true shape. Other long bridges stand as high as radar has seen them: the worldwide heights include the tops of viaducts, and the ground below is taken off. Where radar shows nothing they get a height usual for their kind. Garden walls, fences and barriers are typical of a region, not surveyed. What stands in the open in harbours and works is not mapped either: it follows from what lies round about and from the colours of the satellite photo (many bright colours are containers, dark blue is solar, black is coal). How a car park joins its street is rarely mapped, so its drive is worked out: the shortest clear way across the pavement. Railways keep their tunnels everywhere; underground lines are followed only on tiles where they come up to daylight, so further in a train may still reach the end of the line.

Car parks, platforms and airports start from the map's own areas and lines. The marked bays, the parked cars, station roofs, jet bridges, lights and runway markings are worked out from their size. Where the map has a station but no platforms, they are laid between or beside the tracks.

Small rivers and canals run in walled channels, and every street, track or path that crosses one gets a small bridge, also where the map does not mention any. How deep the channels are is made up.

Bridges over rivers and canals arch up in the middle where the elevation data would lay them almost on the water. How much is worked out from their length. In places where the water itself lies as high as the street in the data, as along Amsterdam's canals, bridges stay too low for boats.

Railways that cross a street on a bridge stay up on a viaduct between two such bridges close together, and all the tracks beside each other lie at one height. Stations built over the tracks stand on columns.

Small buildings on industrial land and in car parks are never drawn as homes: they become booths, site offices and sheds. Toll motorways have gates on their slip roads where there is room for them. Both are typical, not surveyed.

Houses also follow the place they stand in: wooden townhouses with lattices in Japan and thatched ones around Shirakawa, chalets in the Alps, timber frames in Germany, stepped gables in the Netherlands, red wooden houses in Scandinavia, bungalows with a porch in America and Australia, adobe in the American Southwest, shop-houses in South-East Asia, brick lofts, multi-storey car parks and modern box houses. Japan also has slim towers of lit signs, corner shops, slabs of public flats and bath houses with their chimney; New York its brownstones, San Francisco its bay windows, Britain its terraces, the Aegean white cubes with blue shutters, Bologna its arcades, the northern coasts fishing cabins, the woods log cabins. Garden walls, fences and the walls that hold up a road come in some thirty kinds, mixed as is usual in each region. Twenty-two kinds of trees grow where they would: cedar, bamboo, zelkova and cushion pines in Japan, birch and slim spruce in the north, plane trees along European avenues, olive, cypress and umbrella pine round the Mediterranean, pines leaning over the coast, gum trees in Australia, jacaranda in warm cities, bananas in the tropics, thorn trees and baobabs in the savanna, saguaro in Arizona, willows by the water. Cherry in flower and red maples stand side by side all year. All of this is typical, not surveyed.

Boats sail wherever the water is wide enough for them: fifteen kinds, from container ships and cruise liners to barges on rivers and sailing boats at their moorings. None of them follows a real timetable.

## Code

In `vendor/`: Three.js, MapLibre GL, earcut, the Draco decoder (Apache 2.0) and the meshoptimizer decoder (MIT). No build step.

- `src/main.js` ties it together: menu, input, cameras, the main loop
- `src/roadnet.js` stitches roads and tracks across tile edges and works out heights, so bridges and tunnels meet exactly
- `src/levels.js` settles which road surfaces are one and the same (slip roads, junctions, level crossings) and which pass over each other, and moves side-by-side roads at different heights apart
- `src/seam.js` makes the roads of neighbouring map tiles meet at the same height
- `src/tunnel.js` builds tunnels, underpasses and their mouths
- `src/bridge.js` decides where towers stand and builds them with their cables, and arches, trusses, stone viaducts and cantilevers
- `src/viaduct.js` builds the land end of bridges with the railway under the road, after the Bannosu Viaduct: an arched truss, the great pylon the trains pass through, then steel girders on wall piers with the railway on a concrete beam of its own
- `src/fords.js` finds where streets and tracks cross a river without a bridge on the map and gives them one; `src/brooks.js` digs and walls the channel below
- `src/tile-worker.js` turns a map tile into terrain, road surfaces, barriers, buildings and trees
- `src/japan.js` reads the Japanese survey: ground heights and buildings; `src/homes.js` fills towns the map has no buildings for
- `src/walks.js` paves pedestrian streets, squares, steps and footbridges and roofs Japan's shopping arcades; `src/fences.js` builds garden walls, hedges, noise barriers, railway fences, quays, bus stops, carports and what belongs to schools, pitches and cemeteries
- `src/spans.js` lists the real long bridges; `src/large.js` holds large buildings with one purpose: warehouses, malls, long blocks of flats, waste plants, hospitals and so on
- `src/works.js` fills the open ground of harbours and works: container stacks, quay cranes, shipyard gantries, heaps of coal and ore, pipework, stockyards, sea defence blocks, solar fields
- `src/drives.js` joins every car park to its street with a drive, a real piece of road that kerbs, fences and trees make room for
- `src/plots.js` leaves one building on each plot; `src/roofs.js` fits roofs to uneven outlines; `src/kinds.js` holds the types known by what they are: castles, schools, shops, fire stations, motels
- `src/elevated.js` keeps tracks up on a viaduct between two bridges, and tracks side by side at one height
- `src/local.js` and `src/quarters.js` hold the houses that belong to one part of the world; `src/flora.js` says which tree grows where
- `src/everyday.js` holds temple halls, storehouses, farmhouses, small flats with outside stairs, shops with a flat above, roadside stores, greenhouses and barns
- `src/models.js` and `src/models-worker.js` stream measured 3D buildings; `src/plateau.js` lists where they exist
- `src/aerial.js` reads the aerial photo: roof colours, its shift and unmapped car parks; `src/lots.js` lays out mapped car parks
- `src/yards.js` lays out car parks, station platforms and airports
- `src/buildings.js` picks and shapes a building type; `src/facade.js` draws walls, roofs and the rooms behind the windows; `src/fronts.js` puts real balconies, frames, cornices, awnings and doors on the houses near you
- `src/stuff.js` is what roads, bridges and street furniture are made of: asphalt, concrete slabs, setts, brick, painted steel, masonry, bare metal
- `src/probe.js` is what shiny things mirror: a small cube of pictures round the player, and the last picture on the screen for puddles
- `src/world.js` streams tiles, holds the materials, and answers "what is under this wheel?"
- `src/physics.js` is the car; `src/rail.js` driving a train; `src/flight.js` flying, autopilot and autoland
- `src/carmesh.js`, `trainmesh.js`, `planemesh.js` hold the vehicle models; `src/bodywork.js` the car skins and paint
- `src/traffic.js`, `trains.js`, `planes.js`, `people.js` run everything else that moves; `src/lanes.js` follows roads and rails for all of them
- `src/boats.js` keeps a chart of the water and sails the boats on it; `src/boatmesh.js` holds their models
- `src/ship.js` is the boat you steer: hull, waves, shores and its autopilot; `src/searoute.js` draws a chart from the map's water and finds the way through it
- `src/journey.js` is the list of stations on the map; `src/railroute.js` finds the way along the tracks; `src/railnav.js` keeps the train on it
- `src/autodrive.js` fetches routes and drives them; `src/wild.js` is the extreme driver; `src/across.js` finds the other half of a dual carriageway and the gaps to it; `src/places.js` finds the nearest railway or runway
- `src/photo.js` keeps sharp satellite photos under and around the car
- `src/weather.js` is the weather and the wind: one row of numbers for each kind, which everything else reads
- `src/sky.js` is the sun, the moon and their light; `src/atmo.js` the air itself (Rayleigh and Mie scattering, ozone)
- `src/relief.js` keeps a picture of the land from above: heights, how high the shade of the mountains reaches, distance to the shore. Light, haze and sea all read it
- `src/shade.js` is how everything is lit: one sun with soft shadows, hills and clouds in its way, and the light of the sky
- `src/mountain.js` is the mountain detail; `src/rock.js` what the ground is made of
- `src/skin.js` holds plates, rivets, worn edges and soot for aircraft and trains, and the patterns of ten kinds of wall
- `src/sea.js` is the water: 72 waves, mirror image, foam, wake and spray
- `src/volume.js` marches through clouds, haze and light shafts; `src/vapour.js` is what a cloud is like from inside; `src/rain.js` is rain, snow, sand, splashes and lightning; `src/wet.js` the rings on puddles
- `src/film.js` puts the picture together and gives it the look of film; `src/record.js` saves films; `src/gpu.js` times each part
- `src/paint.js`, `ribbon.js`, `grass.js`, `trees.js`, `sprint.js`, `effects.js`, `audio.js`, `hud.js`, `map.js`
- `dev/autopilot.js` and `dev/audit.js` are test tools the game does not load: they drive trips, check landings, and look for steps, impossible gradients and road surfaces that overlap at different heights

# Artwork

Harbour Health is a fictional clinic. The clinicians are not real people and the room is not a real place.

## The clinic

The room on the front page is a 3D model, lit by path tracing. Nothing in it is a photograph of anywhere.
The architecture, desk, table, rug, curtain, window, coast and sail were modelled for this site. The README in
[`tools/room`](../../tools/room/README.md) says how to make these files again.

| Here                                       | What it is                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| `place/room.bin`                           | The room's shape                                                                   |
| `place/{early,noon,dusk,night}-room`       | Its light, one sheet for each time, with a half-size copy that is shown first      |
| `place/{early,noon,dusk,night}-slabs`      | Garden, tree, rocks, far shore and sail, each placed at its own distance           |
| `place/{early,noon,dusk,night}-sky`        | The sky, also what the live sea reflects                                           |
| `place/waves`                              | Slopes of small waves, made from noise                                             |
| `still/{early,noon,dusk,night}-*`          | Frames of the live room, shown until it is running and wherever it can't run       |
| `still/{chair,desk,book,close,closetall}`  | Other pictures taken inside the same model                                         |
| `still/*-in`                               | The same two views on the sign-in and lost pages                                   |
| `still/*-layers`, `still/*-facts`          | Those pictures again, each thing whole on its own layer, and how far off it is     |
| `still/desk-{far,wall,near}`               | The desk picture in three flat layers, for the staff entrance                      |
| `pass/plaster`                             | The wall a pass hangs on, from the same plaster                                    |
| `objects/glass`                            | A frame of the Observatory's live glass, shown until it runs or wherever it can't  |

These models, surfaces and skies are from [Poly Haven](https://polyhaven.com) and are in the public domain
under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Credit isn't required, and is due anyway.

| From Poly Haven                                                                                        | Kind    | Made by                                 |
| ------------------------------------------------------------------------------------------------------ | ------- | --------------------------------------- |
| [`island_tree_02`](https://polyhaven.com/a/island_tree_02)                                             | model   | Rob Tuytel, Rico Cilliers               |
| [`searsia_lucida`](https://polyhaven.com/a/searsia_lucida)                                             | model   | James Ray Cock, Jenelle van Heerden     |
| [`shrub_04`](https://polyhaven.com/a/shrub_04)                                                         | model   | Rico Cilliers                           |
| [`shrub_01`](https://polyhaven.com/a/shrub_01)                                                         | model   | Rico Cilliers                           |
| [`othonna_cerarioides`](https://polyhaven.com/a/othonna_cerarioides)                                   | model   | James Ray Cock, Jenelle van Heerden     |
| [`grass_medium_02`](https://polyhaven.com/a/grass_medium_02)                                           | model   | Rico Cilliers                           |
| [`ceramic_vase_02`](https://polyhaven.com/a/ceramic_vase_02)                                           | model   | James Ray Cock                          |
| [`modern_arm_chair_01`](https://polyhaven.com/a/modern_arm_chair_01)                                   | model   | Vibrant Nordic                          |
| [`modern_ceiling_lamp_01`](https://polyhaven.com/a/modern_ceiling_lamp_01)                             | model   | James Ray Cock                          |
| [`decorative_book_set_01`](https://polyhaven.com/a/decorative_book_set_01)                             | model   | James Ray Cock                          |
| [`coast_rocks_05`](https://polyhaven.com/a/coast_rocks_05)                                             | model   | Rob Tuytel                              |
| [`coast_land_rocks_02`](https://polyhaven.com/a/coast_land_rocks_02)                                   | model   | Rob Tuytel, Rico Cilliers               |
| [`namaqualand_boulders_01`](https://polyhaven.com/a/namaqualand_boulders_01)                           | model   | Greg Zaal, Jenelle van Heerden          |
| [`wool_boucle`](https://polyhaven.com/a/wool_boucle)                                                   | texture | colormass, Rico Cilliers                |
| [`white_plaster_rough_01`](https://polyhaven.com/a/white_plaster_rough_01)                             | texture | Rob Tuytel                              |
| [`white_plaster_rough_02`](https://polyhaven.com/a/white_plaster_rough_02)                             | texture | Rob Tuytel                              |
| [`oak_veneer_01`](https://polyhaven.com/a/oak_veneer_01)                                               | texture | Jenelle van Heerden                     |
| [`plank_flooring_04`](https://polyhaven.com/a/plank_flooring_04)                                       | texture | Dimitrios Savva                         |
| [`rough_linen`](https://polyhaven.com/a/rough_linen)                                                   | texture | colormass, Rico Cilliers                |
| [`stone_tiles_02`](https://polyhaven.com/a/stone_tiles_02)                                             | texture | Charlotte Baglioni                      |
| [`large_sandstone_blocks_01`](https://polyhaven.com/a/large_sandstone_blocks_01)                       | texture | Rob Tuytel                              |
| [`wasteland_clouds_puresky`](https://polyhaven.com/a/wasteland_clouds_puresky)                         | sky     | Jarod Guest, Sergej Majboroda           |
| [`belfast_sunset_puresky`](https://polyhaven.com/a/belfast_sunset_puresky)                             | sky     | Greg Zaal, Dimitrios Savva, Jarod Guest |
| [`qwantani_moonrise_puresky`](https://polyhaven.com/a/qwantani_moonrise_puresky)                       | sky     | Greg Zaal, Jarod Guest                  |
| [`kloofendal_48d_partly_cloudy_puresky`](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | sky     | Greg Zaal, Jarod Guest                  |

## From the pack

The portraits are resized and re-encoded copies of artwork from the Harbour Health visual pack, version 2.
The people in them are invented, as the clinicians are. The originals are not part of this repository. Clinicians without a portrait are shown by their
initials.

| Here                                        | From the pack      | What was done                                                          |
| ------------------------------------------- | ------------------ | ---------------------------------------------------------------------- |
| `people/mei-chen`, `sam-ellis`, `ava-patel` | `art/people/*.png` | Portrait crops                                                         |
| `people/*-arch`                             | `art/people/*.png` | Taller crops of the same three portraits, for the arch on the front page |

The picture inside a pass is drawn in code, in `src/patient/Ticket.tsx`.

## Type

Libre Caslon Condensed and Hanken Grotesk, both under the SIL Open Font License, which is kept beside them in
`public/fonts`. They are cut down to the characters the site uses.

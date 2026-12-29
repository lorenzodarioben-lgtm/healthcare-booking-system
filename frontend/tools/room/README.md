# Making the clinic

The room is a real model. Its light is path traced once, in Blender's Cycles, and laid on its surfaces, so a
frame on a visitor's screen costs one textured mesh, a few slabs of garden and coast at their own distances,
and a small sea that is worked out live. These tools make the files in `src/art/place`, `src/art/still` and
`src/room/place.json`. None of them is part of the built site.

Python 3.11 with `bpy==5.0.1 numpy==1.26.4 scipy xatlas pillow` is all they need. Run them from an empty working
folder outside the repository, because they leave about three gigabytes in its `assets` and `out`:

```sh
R=<repository>/frontend/tools/room
python $R/fetch.py island_tree_02 searsia_lucida ...   # the models and surfaces listed in src/art/SOURCES.md
python $R/layout.py                                    # one mesh, trimmed to what an eye can see, with its texture space
python $R/bake.py early 48                             # the light on it. Again for noon, dusk and night
python $R/mend.py                                      # clean texels to copy over the spoiled ones at chart edges
python $R/slabs.py early 260 96                        # everything outside, each body on its own. Again for the others
echo '{"wide":[-4.5,-0.62,4.3,4.5],"tall":[-0.3,-1.0,2.75,4.6]}' > cover.json    # COVER in survey.ts
python $R/layers.py facts                              # how far off everything in each photograph is
python $R/layers.py colour desk                        # one photograph, body by body. One light per run
python $R/presslayers.py desk                          # trimmed, stacked and flattened for the page
python $R/pack.py mesh && python $R/pack.py waves && python $R/pack.py slabs && python $R/pack.py room
```

A bake of one light takes about three minutes on a laptop graphics card, in four overlapping tiles. Never
denoise the whole 4096 pixel sheet at once: it needs more memory than a 16 GB machine has.

Then, from `frontend/` with `npx vite --port 5199` running, let the live renderer take the pictures that stand
in for it. Skip this and the page shows a small jump when the room takes over.

```sh
node tools/room/pictures.mjs http://127.0.0.1:5199 <work>/out/still
python tools/room/press.py                             # from the working folder
```

| File                                 | What it decides                                                                    |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `scene.py`, `props.py`, `kit.py`     | The room: walls, arch, window, desk, vessel, branches, chair, table, rug, curtain   |
| `exterior.py`                        | The garden, tree, rocks, point, far shore and sail, and the four skies              |
| `src/room/survey.ts`                 | The eye, how far it moves, and how every screen frames the wall                     |
| `src/room/scene.ts`                  | The shaders, and the colour of the sea under each light                             |
| `src/room/relief.ts`                 | How far the eye moves in the photographs further down, and how their water works   |
| `look.html`                          | One frame for inspection: `light`, `x`, `y` (the lean, -1 to 1), `walk`, `cover`    |

The Observatory's glass has a picture of its own, made by `node tools/glass.mjs <folder>`. It prints the
numbers for `src/observatory/still.ts`, and the picture is saved at 1100 pixels square as
`src/art/objects/glass.avif` and `glass.webp`.

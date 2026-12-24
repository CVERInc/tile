# Step 4: the save past the size tier, inside a Worker's memory

Saving Cards past `ON_DEMAND_TILES` held the file many times over, and the 25 MiB sample (the largest file
Cards allows) took more than a gigabyte. Now such a file is read, checked, written and rendered for its
links a batch at a time (`serve/save-tier.mjs`), and it travels to the handle's object as a stream
(`POST /save-large`, `serve/card-api.mjs`). At or below the threshold a save is what it was. The stored bytes
are the same either way: a file that fills the 25 MiB is stored with not a byte added.

Every figure is from Node 22, not from the Workers runtime. The stores keep their values in files, so they
are not counted. "Before" is the parent commit with this step's `save.mjs` and `harness.mjs` copied in. Save 1
creates the Cards, save 2 changes one tile and names the version it read. One run each.

## The whole request in one process (`save.mjs`)

This is more than one Worker holds: the API, the handle's object and the caller's request share the heap.

| 25 MiB sample, 834,151 tiles | | Wall | CPU | Peak RSS |
|---|---|---|---|---|
| no cap, save 1 | before | 19.4 s | 26.5 s | 2,234 MB |
| | **after** | **8.1 s** | **8.9 s** | **542 MB** |
| no cap, save 2 | before | 25.0 s | 35.1 s | 2,833 MB |
| | **after** | **11.2 s** | **12.1 s** | **549 MB** |
| `--max-old-space-size=128`, save 1 | before | out of memory (768 MB too; 1,024 MB passes) | | |
| | **after** | **9.0 s** | **10.2 s** | **340 MB** |
| `--max-old-space-size=128`, save 2 | **after** | **11.9 s** | **13.6 s** | **347 MB** |

The CPU is of the whole request, the API's and the object's together. It finishes under 96 MB of old space
too, and not under 64 MB.

## Each side in an isolate of its own (`save-isolates.mjs`)

What a Worker's limit counts is the heap and the buffers outside it. MB still held after a collection at the
step, the larger of the two saves (`--expose-gc --max-old-space-size=128 --max-semi-space-size=2`):

| Where | Step | The sample | 25 MiB with a wide character in every tile |
|---|---|---|---|
| object | nothing yet | 18 | 18 |
| object | the text made from its bytes | 105 | 100 |
| object | batches written | **109** | **99** |
| object | hashing the result | 48 | 46 |
| object | the chunks stored | 48 | 47 |
| object | the KV copy | 47 | 46 |
| API | sending the file | 73 | 73 |

Garbage not yet collected comes on top: at this cap the highest reading was 148 MB for the object and 126 MB
for the API.

## What this does not show

- Nothing here ran in the Workers runtime. The room left under 128 MB is about 19 MB by these figures, and the
  runtime's own share is not in them. A digest may also copy its input (25 MiB more on the hashing row).
- The runtime may put the API and the object in one isolate. Their figures would then add up, to about 180 MB.
- `GET /_api/cards/<handle>`, its `/full` form and the preview still read and parse the whole file.
- **The threshold counts tiles, not bytes.** A 25 MiB file of 5,000 long tiles is at the threshold and is saved the
  way it was: out of memory under 128 MB of old space, saved under 256 MB. One of 5,100 is saved under 128 MB.
- One long tile is not cut: a batch is always whole tiles, so a tile of many MiB is held as itself several times.

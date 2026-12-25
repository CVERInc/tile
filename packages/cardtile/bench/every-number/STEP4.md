# Step 4: the save past the size tier, inside a Worker's memory

Saving Cards past `ON_DEMAND_TILES` held the file many times over, and the 25 MiB sample (the largest file
Cards allows) took more than a gigabyte. Now such a file is read, checked, written and rendered for its
links a batch at a time (`serve/save-tier.mjs`), and it travels to the handle's object as a stream
(`POST /save-large`, `serve/card-api.mjs`). A file longer than `SAVE_UNITS` (4 MiB) goes the same way however few
its tiles are. At or below both a save is what it was. The stored bytes are the same either way: a file that fills
the 25 MiB is stored with not a byte added.

The figures of the first two sections are from Node 22, the third's from the Workers runtime. The stores keep their values in files, so they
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

## In the Workers runtime

workerd 1.20260730.1 through Miniflare 4, two saves of one version of the same Cards sent at once (one is saved, the
other is told 409), over a file already stored. MB live after a collection, the heap and the buffers outside it, the
largest seen: V8's own trace (`--expose-gc --trace-gc --trace-gc-verbose`), with a collection forced around every long
decode and digest and every 50th batch written, on a copy of the Worker. The idle isolate's 8 MB are in it.

| File | The API's isolate | The object's isolate | Least room under 128 MB |
|---|---|---|---|
| 1 MiB, short tiles | 10 | 13 | 115 |
| 5 MiB, short tiles | 20 | 29 | 99 |
| 10 MiB, short tiles | 30 | 44 | 84 |
| 25 MiB, short tiles | 63 | 73 | 55 |
| 25 MiB, just under 5,000 long tiles | 61 | 72 | 56 |
| 25 MiB of pictures, a short file saved over it | not read | 83 | 45 |
| 25 MiB, short tiles, both sides in one isolate | 125 | (the same) | **3** |

Before, 10 MiB of short tiles took 136 MB in the object's isolate, and 25 MiB of long tiles 160 MB in the API's.
Garbage comes on top until the runtime collects it. workerd by itself does not enforce the 128 MB: with the heap
capped at 64 MB the 25 MiB files of short and of long tiles are still saved.

## What this does not show

- Whether the hosted runtime counts exactly what V8 reports, and whether it ever puts the API and the object in one
  isolate. If it does, two saves of 25 MiB at once leave about 3 MB, and a third would not fit.
- `GET /_api/cards/<handle>`, its `/full` form, the preview and `put_asset` still read and parse the whole file.
- One long tile is not cut: a batch is always whole tiles, so a tile of many MiB is held as itself several times. One
  of 10 MiB is saved with the heap capped at 64 MB; one of 25 MiB is not (its heap alone passes 80 MB).

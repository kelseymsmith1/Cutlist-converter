# Cutlist converter: handover

Last updated: 21 December 2026. This is the one doc for picking the work up: status, next steps, backlog and reference. `README.md` covers how the converter works.

CabinetSense (SketchUp) exports a CSV. The converter (CLC, cutlistconverter.vercel.app) checks it and makes two files: an .xlsx cutting list for CWorkshop, and a spray list.

## Start here

**To open a new chat:** "Read /Users/kelsey/code/Cutlist-converter/docs/HANDOVER.md. We're building Submit next."

**Where things stand**

- The converter is live with everything built so far: spray, removing parts, live board checks, odd-size warning. 53 tests pass.
- Order 222569 (Kendalmere) has all its spray on (18 December). It was the first full real job done this way. Not ordered yet.
- Claude set the spray by running requests in Kelsey's signed-in Chrome. Next is doing that from a Submit button.

**Next, in order**

1. **Kelsey:** finish order 222569 (see "Order 222569" below).
2. **Kelsey to confirm, then Claude:** build Submit for spray (see "Submit"). Kelsey paused here, and hadn't yet said to start.
3. Submit for the cutting list too.
4. The rest of the backlog below.

## How we work

- Work straight on `main`, no branches. Claude edits, runs `npm test` and commits. **Kelsey pushes**, and pushing puts it live.
- Bigger features can go to Claude Code as a written prompt.
- Don't open Kelsey's models in the Trimble SketchUp connector without asking. It sends a copy to Trimble's cloud.

## Order 222569: Kendalmere Close - Guest Room

Sprayed and read back on 18 December 2026: 82 rows matched, 47 sprayed (40 side A only, 7 both sides), Farrow & Ball Brinjal, satin. No edge errors.

**Left to do (Kelsey), as of 18 December. Not confirmed since.**

- Click **Update basket**. Until then the order shows the old £1,370.20 before VAT, without spray.
- Open Spray on one both-sides row and one side A row to check them.
- Ask CWorkshop if they paint the bare edges on the 6 mm stiles and rails, which can't be taped.
- Tell Claude the real spray cost, to check the converter's prices. Its estimate was about £1,840.

**Uploading the list again with "overwrite" wipes the spray.**

Decided: Brinjal satin. Hidden faces left bare. Face panels both sides, because it's a Murphy bed. FF Support 5 side A only.

Model: `My Drive/Projects/276 Kendalmere GUest Room/276 Kendalmere Guest Room_v2.skp`

## Submit (not built)

Kelsey's aim: edit in the converter, press Submit, and everything else happens.

A web page can't start Claude, and the converter's page can't reach a signed-in CWorkshop page. A small Chrome extension can do both jobs using Kelsey's own sign-in, with no password stored. It replaces the "Apply spray" bookmark idea.

1. Kelsey presses Submit and enters the order number.
2. The extension opens the order and checks its number and name.
3. It matches every row. If anything is missing or unclear, it stops and saves nothing.
4. It shows what will change. Kelsey confirms.
5. It saves the spray, stopping at the first failure, then reads the order back and compares every row.
6. The converter shows the result, with a link to the order.

It never clicks checkout. Keep the matching and checking code separate from the browser code, so it can be tested.

`docs/apply-spray-reference.js` has the logic that worked on order 222569, changed to take a spray list file. The changed version hasn't been run.

**Later, the cutting list too:** `POST /{order}/cutlist/upload.json` with form data `file` and `mode`. Not tested. Upload always comes before spray.

**To decide:** what happens if some rows already have spray? Claude's check only went ahead when none did.

## Backlog

### Agreed plan, in order

1. **Live board checks.** Done 18 December 2026 (`api/board.js`): tape, thickness, out of stock and sprayability, with a button to swap or remove a wrong tape.
2. **Submit spray.** **Next.** Press Submit in the converter; a Chrome extension checks the order, shows the changes, saves them, reads them back and reports.
3. **Submit the cutting list** the same way, so there are no files to handle.

### Checks

- **Odd one out: size** (asked for by Kelsey). Done 18 December 2026. Cabinets only; loose parts are left alone.
- **Odd one out: thickness, for loose parts** (suggested). Group names that differ only by number (Rail 1, 2, 3) and compare thickness only. Would have caught Rail 2 at 7 mm when the others were 6 mm. Don't compare length or width: scribes, infills and supports vary on purpose.
- **Odd one out: spray** (suggested). Same groups, different spray. Would have caught FF Support 5 on both sides when the other supports were side A.
- **Colour with no core** (suggested). A material such as `brinjal`, with no `+mdf`, means the palette wasn't set, so the spray can't be read.
- A mistyped board code only gets an amber label and can still be downloaded.
- A blank or zero quantity becomes 1 with no warning.

### Editing

- **Edit part sizes in the converter** (suggested). Sizes can only be changed in CabinetSense now, so a wrong size means a new export.
- **Clear a whole job** (suggested). Removes its edits, colours and ignored checks in one go.

### Prices

- **Check spray prices against a real basket.** Use order 222569 once "Update basket" has been clicked.

## Rules for setting spray

These apply to Claude now, and to the extension later.

1. Upload the final cutting list first. Spray goes on last.
2. Check the order number. Show the spray list and wait for Kelsey's OK.
3. Match rows by section, description, length, width, thickness and quantity. If any row is missing or unclear, stop and save nothing. Rows that look the same are fine only if they have the same spray.
4. For anything new, set one row for Kelsey to check, then do the rest.
5. Read the order back and compare every row.
6. Never send the `price_override` fields.

## CWorkshop's requests

None of these are official, so they could change. Found in CWorkshop's own pages.

### On an order (needs Kelsey's sign-in)

| What | Request | Tested |
|---|---|---|
| Read rows | `GET /{order}/cuttingList/load.json` | Yes |
| Save spray | `POST /{order}/cutlist/spray-painting/{row id}/save.json`, as form data | Yes, 47 rows |
| Remove spray | `POST /{order}/cutlist/spray-painting/{row id}/remove.json` | No |
| Update the price | `GET /{order}/cuttingList/optimize.json` | No |
| Upload a list | `POST /{order}/cutlist/upload.json` | No |

- Order page: `https://app.cworkshop.co.uk/{order}/cutlist/`
- In `items`, a section has `is_section` and `section_name`. Skip blank rows (no `length`). Row ids change when the list is uploaded again.
- Each row has `spraying` (null for none) and `edging_tape_l1_id`, `l2`, `w1`, `w2`. A tape id of -1 is an edge the board can't take, shown as `ERR`.
- Paint brands are in `sprayingPaintBrands`. `Farrow & Ball` matches exactly. Note "Little Green", not "Little Greene".

| Spray field | Value |
|---|---|
| `painting_type` | `solid`, `primer` or `lacquer`. Only `solid` has been used on a real order |
| `finish` | `satin` or `matt` (`matt` for primer) |
| `paint_brand`, `paint_color` | Text, for `solid` only |
| `panel_a_selected` | `true` |
| `panel_b_selected` | `true` for both sides |
| `spray_type_b_side` | `full` for both sides, otherwise empty |
| `primer_b_side` | `true` for side A with white primer on B |

### Board options (no sign-in), used by `api/board.js`

- `GET /0/materials/loadVariants2.json?material={code}&materialId={id from the catalogue search}`. `in_stock` is 0 for boards that can still be ordered, so only `out_of_stock` is used.
- `GET /0/cutlist/edging-tapes/load.json?materialId[]={id of each option}`. An empty `edging_tape` means no edging.

| Board | Tape |
|---|---|
| MDT-MDF, 3 to 9 mm | None |
| MDT-MDF, 12 mm and up | 0.4 |
| U702-ST9, 18 mm | 1 or 2. Can't be sprayed |
| BRCPLY-BB-BB | None |
| ASH-VN (veneer) | 1 or 2 on 16 and 19 mm, not 0.6 |

### The upload file

- Their template's note allows edges of 0.4 (prep tape), 0.6 (veneer), 1 or 2, and a finish of `RD` or `SQ`. One finish covers the whole row. 0.6 only comes square.
- A section is a row with its name under **Decor code** and `Section name` under **Edge finish**. It isn't in their template, but it works. Names can be up to 50 characters.
- Spray can't go in the upload file, as far as we can tell.

### Spray prices, before VAT as far as we know

| Option | Per m² |
|---|---|
| White primer, including on side B | £26 |
| Colour paint | £63 satin, £66 matt |
| Clear lacquer | £43 satin, £45 matt |
| Clear sealant on side B | £21 |

Panels under 0.1 m² cost £17 extra for paint or £13 for lacquer. The £17 is assumed for primer too.

**Not settled:** the prices saved on the 47 spray rows add up to £1,042.65 for 16.55 m². That looks like one face only and no small panel fees. Compare with the basket once it's updated.

## CabinetSense

Leave the **Shop Material name blank** and set the palette. The CSV then says what's on each side:

| Palette (A / core / B) | Material Name in the CSV | Spray |
|---|---|---|
| Brinjal / MDF / Brinjal | `brinjal+mdf+brinjal` | Both sides |
| Brinjal / MDF / blank | `GSU-brinjal+mdf` or `GSD-brinjal+mdf` | Side A only |
| Brinjal / MDF / white primer | `brinjal+mdf+<primer name>` (expected, not seen) | Side A, primer on B |
| blank / MDF / blank | `mdf` (expected, not seen) | None |

- A material that is only a colour, such as `brinjal`, means the part was given the laminate itself and not a palette. The spray can't be read, so set it by hand or fix the palette. This happened on the Kendalmere stiles and rails.
- Edge codes in real exports are `0.4`, `1` and `Scribe`. `X` also means scribe.
- CWorkshop always sprays side A, so `GSD-` and B-only parts become side A. The converter warns if the banding could end up mirrored.
- Finishing Material fields don't reach the cutlist. Leave them empty.
- The Bill of Materials gives the sprayed area per cabinet, which can be used as a check.

**Paint library:** `/Users/kelsey/My Drive/SketchUp Components/CabinetSense Library/Materials`. The 120 Farrow & Ball colours are in `_Common/Farrrow and Ball` (three r's) and listed in `paints.js`, which corrects the misspelt file names. For other brands, RAL and white primer, save a `.skm` file in `_Common/Laminates`.

## The code

| File | What it does |
|---|---|
| `core.js` | CSV reading, board matching, edges, checks, export. No page code |
| `spray.js` | Palette reading, spray per part, cost, the request fields |
| `paints.js` | Farrow & Ball names |
| `app.js`, `index.html`, `styles.css` | The page |
| `api/decors.js`, `api/board.js` | Vercel functions that read CWorkshop's catalogue and board options |
| `*.test.js` | Tests, run with `npm test` |

- The CSV is never uploaded or saved. Edits are saved in the browser by model name (`cwc-job-v2:`), and board and edge matches are shared by every job (`cwc-maps-v2`).
- A part's id comes from its cabinet, name, material, size and edge codes. Change any of those in CabinetSense and its edits are dropped and listed in a notice.
- **Spray list file:** `rows` has every row on the order, sprayed or not. `form` is exactly what to send, or null for none.

## Open questions

1. Does CWorkshop paint bare edges on boards that can't be taped?
2. Are the converter's prices right, including the small panel fee on both-sides rows?
3. Does CWorkshop print section names on part labels? If so, the cabinet name could come off the part description.

Guest test order 222570 is Claude's. Nothing was ordered, so ignore it.

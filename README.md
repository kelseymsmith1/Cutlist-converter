# Cutlist Converter

Turns a CabinetSense (SketchUp) cutlist CSV into a CWorkshop cutting-list `.xlsx`, plus a spray list for setting spray on the order.

To pick the work up, read `docs/HANDOVER.md`.

1. **Boards** – each CabinetSense material is matched to a CWorkshop board (suggested automatically, remembered).
2. **Spray** – read from the CabinetSense palette (leave the shop material name blank). `brinjal+mdf+brinjal` is both sides, `GSU-brinjal+mdf` is side A, and a primer on the other face is "side A, white primer on B". For each surface choose paint, primer, lacquer or not sprayed; Farrow & Ball names are filled in for you to confirm. Choose the sheen once per job. Both are saved with the job. Shows an estimated cost, including small panel fees.
3. **Edge tape** – each board + CabinetSense edge code maps to a tape (remembered). A code that is a tape thickness (0.4, 0.6, 1, 2; also "0.40", "1.0") is used as that tape on any board; any other number (e.g. 0.8) is left unset and blocks download until you choose. A letter is suggested from the board type. X or Scribe = exported blank (no tape), like None. Only the tapes CWorkshop does on that board and thickness are offered; any other tape blocks download, with a button to swap or remove it. If the lookup fails, 0.6 is limited to veneered boards, Shinnoki and plywood. A saved rule or a change on the part always wins.
4. **Checks** – with CWorkshop: tapes, thickness, out of stock, can be sprayed. In the list: a board code that isn't in the catalogue, a blank, zero or odd quantity, parts with the same name in the same cabinet but different sizes, unmatched boards, Left/Right pairs that differ, 3-of-4 edges banded, visible parts with no banding, parts larger than the sheet.
5. **Parts** – grouped by cabinet; click an edge to change it, click a part name to rename it (Enter or click away saves, Esc cancels, empty restores the CSV name), or tick parts and edit in bulk (edges, board, spray, "no banding needed", remove). A rename goes into the exported description (cabinet name in front, 30 characters max); the Left/Right and hidden-part checks still use the CSV name.
6. **Removing parts** – for parts in the CSV that shouldn't be ordered. "Remove" on a row, or "Remove from order" for the ticked parts, takes out the whole row whatever its quantity; a toast offers Undo. Removed parts go into a collapsed "Removed (n)" list under the Parts table, where "Restore" (or "Restore all") puts them back with their other edits. A removed part isn't exported, put on the spray list, checked or counted anywhere (boards, edge tape, spray, costs, sections), so a board or colour used only by removed parts isn't listed and doesn't block a download. This is separate from unticking a board under Boards, which means "not ordered from CWorkshop" for every part on that board.

**Send to CWorkshop** puts the cutting list and spray on an order in one go, through the Chrome extension in `extension/`. Setup and safety rules are in `docs/HANDOVER.md`.

Download produces CWorkshop's 12-column template. Each cabinet becomes a named section (50 characters max), in the same order as the Parts table, with loose parts last under "Individual parts". Identical parts in the same section are merged; dimensions are rounded to whole mm; banded parts get edge finish `RD`, or `SQ` if any edge is 0.6 (veneer tape only comes square).

**Download spray list** gives a `.json` with every row on the order and the exact settings for each one (`form`, or null for no spray). Spray can't go in the upload file, so it's applied to the order afterwards. Parts with different spray are never merged, and two rows that would look the same on the order but have different spray block both downloads until one is renamed.

A board chosen for one sprayed make-up is used for every other with the same core and thickness, unless a face is "not sprayed" (it may be a laminate).

## How it runs
- Static site (`index.html`, `app.js`, `core.js`, `spray.js`, `paints.js`, `send.js`, `styles.css`) – the CSV stays in the browser. Only Send passes the finished cutting list on, straight to CWorkshop.
- `api/decors.js` – Vercel function that reads CWorkshop's catalogue from the search endpoint used by their own cutlist tool (no official API), cached at the edge for 24 h. The browser also keeps the last copy as a fallback.
- `api/board.js` – Vercel function that reads one board's thicknesses, edge tapes and sprayability from the lookups behind their cutlist tool, cached at the edge for 6 h. Only board codes are sent, never the CSV. If it fails, Checks says so.
- Mappings and per-job edits are saved in the browser (localStorage). Removals are saved with the job as `removed: true` on the part's edit.
- Each part's id is a hash of its cabinet, name, material, thickness, length, width and edge codes (not quantity or row position), so edits stay with the right part when the CSV is re-exported with parts added or reordered. If a part has changed, its edits are dropped (not guessed) and listed in a notice after loading. That includes a removal: a removed part that has changed comes back on the order, and the notice says so. Jobs saved before this change (keyed by row number) are not used.

## Deploy
Import this repo in Vercel (no framework, no build command). Nothing to configure.

## Notes
- CabinetSense banding order Bottom, Top, Left, Right → L1, L2, W1, W2. Length = grain direction.
- Sections aren't in CWorkshop's template. A section is a row with its name under Decor code and `Section name` under Edge finish, the format their own "Download cutting list" uses. Checked by uploading on 17 Dec 2026.
- The catalogue endpoint is unofficial and may change.

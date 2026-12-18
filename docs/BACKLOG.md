# Cutlist converter backlog

Last updated: 18 December 2026. Start with `SPRAY_PLAN.md`, which has the handover and the detail on CWorkshop's requests.

## Agreed plan, in order

1. **Live board checks.** Done 18 December 2026 (`api/board.js`): tape, thickness, out of stock and sprayability, with a button to swap or remove a wrong tape.
2. **Submit spray.** **Next.** Press Submit in the converter; a Chrome extension checks the order, shows the changes, saves them, reads them back and reports.
3. **Submit the cutting list** the same way, so there are no files to handle.

## Checks

- **Odd one out: size** (asked for by Kelsey). Done 18 December 2026. Cabinets only; loose parts are left alone.
- **Odd one out: thickness, for loose parts** (suggested). Group names that differ only by number (Rail 1, 2, 3) and compare thickness only. Would have caught Rail 2 at 7 mm when the others were 6 mm. Don't compare length or width: scribes, infills and supports vary on purpose.
- **Odd one out: spray** (suggested). Same groups, different spray. Would have caught FF Support 5 on both sides when the other supports were side A.
- **Colour with no core** (suggested). A material such as `brinjal`, with no `+mdf`, means the palette wasn't set, so the spray can't be read.
- A mistyped board code only gets an amber label and can still be downloaded.
- A blank or zero quantity becomes 1 with no warning.

## Editing

- **Edit part sizes in the converter** (suggested). Sizes can only be changed in CabinetSense now, so a wrong size means a new export.
- **Clear a whole job** (suggested). Removes its edits, colours and ignored checks in one go.

## Prices

- **Check spray prices against a real basket.** Use order 222569 once "Update basket" has been clicked.

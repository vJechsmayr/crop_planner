# Cellar tab: track aging casks

## Why
The planner knows what aged goods sell for, but not when a cask is done.
The cellar tab records when goods went into casks and shows when they are ready.

## Goals
- Enter batches by hand: product, number of casks, starting quality, date put in.
- Show the dates a batch reaches silver, gold and iridium quality.
- Show a batch on the calendar on the day it reaches iridium.
- Show how many casks are in use at once against the number of casks owned.
- Keep batches in browser storage and in the export file.

## Non-goals
- Reading casks from the save file (second step, later).
- Profit of aged goods in the season totals.
- A "today" marker; a batch stays listed until it is deleted.

## Approaches
1. **Batches in their own list, shown on the calendar (chosen).** Cellar data is
   independent of farm, greenhouse and island plans and can span years.
2. Batches as a fourth "farm" next to greenhouse and island. Rejected: plans are
   crops with seed cost and harvests; casks share none of that.
3. Only a calculator without stored batches. Rejected: the point is to see later
   when something is ready.

## Design
- `config.json` gets `cellar`: default cask count (33) and the six products
  (Wine, Pale Ale, Beer, Mead, Cheese, Goat Cheese) with days from normal
  quality to silver / gold / iridium, taken from the wiki page "Cask".
- A batch starting at silver or gold needs the difference of those days.
- A batch is `{product, amount, quality, date}`; `date` is the absolute day
  (year index * 112 + day of year). Ready day = date + days.
- Storage key `cellar`: `{casks, batches}`. Export adds `cellar`; import reads
  it when present and keeps working for files without it.
- Sidebar tab "Cellar": form (product, casks, quality, year, season, day),
  list sorted by ready day with the three milestone dates and a delete button,
  casks owned (editable) and the highest number of casks in use at once,
  with a warning when that is more than owned.
- Calendar: on the iridium day a cask-marked entry with product icon and
  amount, in every farm mode. The day dialog lists the batches ready that day.
- Icons: `images/cellar/<product>.png` and `cask.png`; `utils/check.js` checks
  them and the day values.
- VERSION 3.5.

## Left to the builder
Exact layout and wording of the tab.

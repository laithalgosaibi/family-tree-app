# family-tree-app

My family tree app. A private family tree that works in the browser on iPhone and Mac.

## How it is built

Static web files. The family data stays in local browser storage. Use fictional records for development and reviews.

- `index.html` the page
- `styles.css` the look (colours are at the top)
- `app.js` the screens
- `store.js` the family data and how it is saved
- `layout.js` works out where each box and line goes on the chart
- `chart.js` draws the chart and handles drag and zoom
- `ui.js` small shared pieces (making elements, the pop-up sheet)
- `backup.js` export and import of `.family` files, and the backup reminder
- `edit.js` fixing mistakes: edit a name, unlink relatives, delete a person
- `undo.js` the Undo message after a change (and ⌘Z on the Mac for any change)
- `fold.js` collapse and expand branches: which people are folded away on the chart
- `kin.js` works out how two people are related, in words ("your first cousin once removed")
- `find.js` search by name: who matches what is typed, other spellings, and telling apart people with the same name
- `search.js` the search box and its results
- `finder.js` the relationship finder: pick any two people and see how they are related
- `branch.js` separate branches: who is not joined to you yet, and likely links worked out from the names
- `link.js` the Link to the tree screen, which joins a separate branch to the tree
- `lines.js` family lines: the chart shows one top ancestor and everyone who came from them, and where each box goes
- `sw.js` lets the app open without internet

## Explore a family

- Start with yourself or choose someone else. You can set or change “This is me” on any card.
- The family line runs from left to right. Spouses sit below each other. Select a name in the path above the chart to jump to that person.
- Select a person to open their card. Select a parent, spouse, sibling or child by name. When someone married into this line, you can also open their own family line if their parents are in the tree.
- Select Family lines (the tree icon on a phone) to find a family or choose Whole tree. The main search covers everyone, including people outside the current family line.
- The Back and Forward arrows restore the previous person, position, zoom and collapsed branches. Centre on me returns to your family line.
- Use search to find a first name and family name without the father's name. English spelling variants and Arabic names with optional marks work too. Add a nickname or other spelling in Edit.
- In Relationship finder, choose From and To. The chart shows their connection alone. On a phone, tap Show on the chart, then use the step button. On desktop, choose Show in family tree for the wider view.
- Add a sibling through one or both shared parents. Use Already in the tree for an existing person. When you add a child or sibling, Add another starts the next entry.
- Use the menu to start a separate branch or check the tree. Review people with identical names carefully before you combine records. Conflicting records stay separate.

## Protect your work

Each device and browser has its own copy. If a different tab saves first, copy your draft and reload before you continue. Browsers with Web Locks also serialize simultaneous saves.

Recent changes holds up to 30 edits in the current tab. Rewinding an older edit also undoes all later edits. Reload and import clear that history.

Export a .family file before you switch devices. Verify the file exists before you confirm it. Import checks names and links, then replaces the tree. The menu holds one previous tree for recovery. A later import or restore replaces that copy. Keep a separate backup outside the browser.

## Try it on a computer

From this folder run `python3 -m http.server` and open http://localhost:8000

## Build order

1. Add people and links (done)
2. Chart with zoom, drag and centring on me (done)
3. Export and import a file, plus backup reminder (done)
4. Fix mistakes: edit, delete, change links, undo (done)
5. Collapse and expand branches (done)
6. Relationship to me in words (done)
7. Search by name (done)
8. Relationship finder for any two people (done)
9. Separate branches and linking them later (done)

Version 1 is complete. Next, from the plan: phone and Mac sync, then read-only family sharing, then relatives adding people.

# Demo seed illustrations

Flat SVG illustrations made for this project in the Monsoon Slate palette. The demo seed driver
(`src/seed/drive.ts`, via `src/seed/images.ts`) renders them to PNG and uploads them through the app's own
endpoints: profile pictures, event covers, inventory item pictures and mission completion proof (`proof-*`,
tinted per mission and stored in the private `proofs` bucket, never the public one). Organization logos are
drawn in `src/seed/images.ts` from each organization's palette.

They are original work for the project, so there is nothing to credit. They deliberately show no people,
no real place or disaster and no real organization's branding.

File names are referenced from `src/seed/stories/`: `avatar-*` (profile pictures, `people.ts`), `cover-*`
(event covers, `events.ts`), `proof-*` (completion proof) and one file per stock item (`catalogue.ts`).

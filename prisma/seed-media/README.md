# Demo seed illustrations

Flat SVG illustrations made for this project in the Monsoon Slate palette, used by `npm run db:seed:media`
to give the demo rows (`src/seed/seed-demo.ts`) their profile pictures, event covers and inventory item
pictures, and the completed mission its proof photo (`proof-*`, stored in the private `proofs` bucket, never
the public one). The two demo organization logos are drawn inside `src/seed/seed-media.ts`.

They are original work for the project, so there is nothing to credit. They deliberately show no people,
no real place or disaster and no real organization's branding: the app is a simulation with synthetic data.

File names are referenced by `src/seed/seed-media.ts`: `avatar-*` (profile pictures), `cover-*` (event
covers), `proof-*` (completion proof) and one file per inventory item name.

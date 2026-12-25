# Wilson Capital Project Hub

Shared executive tracker for Wilson Capital’s 16 active projects. Michael and Taylor can add, edit, reassign courts, and check off work with server-side persistence.

## Local development

```bash
npm install
env -u DATABASE_URL npm run dev
```

The app uses PGlite locally (`.pglite/`) and Postgres when `DATABASE_URL` is set after publish.

## Data

On first boot the hub seeds projects, the pending checklist, deadlines, contracts, debt facilities, and MUD summaries from the verified canvas dataset. Later restarts keep user edits.

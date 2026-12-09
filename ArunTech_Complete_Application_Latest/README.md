# Arun Tech Inspection Report Application — Complete Package

Industrial inspection report automation system for **Arun Tech Industrial Services Pvt Ltd** — generates standardized NDT / inspection report PDFs (Pipeline, Pressure Vessel, Storage Tank) with company headers, client logos, editable tables, engineering drawings, photo galleries, certification pages, and a table of contents.

This archive is a **complete export of the working application**, including source code, configuration, Prisma schema + migrations, the live SQLite database and all uploaded application assets (drawings, photographs, client logos, certificates, generated PDFs).

## Report types supported (12)

| Equipment | Report types |
| --- | --- |
| Pipeline | UT Thickness, Dye Penetrant Testing (DPT), Magnetic Particle Testing (MPT), Weld Scan |
| Pressure Vessel | UT Thickness Measurement (UTM), DPT, MPT, Weld Scan |
| Storage Tank | UTM, DPT, MPT, Weld Scan |

All implementations live in `src/lib/pdf/pipeline-report.ts` (Pipeline/Vessel/Tank) and `src/lib/pdf/metro-report.ts`, driven by the editors in `src/components/views/`.

## Tech stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript**
- **Tailwind CSS 4** + shadcn/ui (Radix primitives)
- **Prisma 6** with **SQLite** (`db/custom.db` — included with real data)
- **pdfkit** for server-side PDF generation (Calibri/Carlito embedded)
- Runtime: Node.js 20+ or **Bun** 1.2+

## 1. Required Node.js version

- **Node.js 20 or newer** (Node 22 LTS recommended) and npm 10+
- Alternative: [Bun](https://bun.sh) 1.2+ (`bun install`, `bun run dev`)

## 2. Install dependencies

```bash
npm install        # or: bun install
```

## 3. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env`:

```
DATABASE_URL="file:/ABSOLUTE/path/to/ArunTech_Complete_Application/db/custom.db"
```

`DATABASE_URL` is the only required variable. Relative paths are resolved against `prisma/schema.prisma`, so an absolute path is the safest option. Never commit `.env`.

## 4. Database configuration

The real SQLite database is included at **`db/custom.db`** (users, clients, plants, equipment, all inspection reports, drawing/photo links, audit logs). Nothing was reset.

- **Keep it**: point `DATABASE_URL` at it and start — all existing data is available. The first-run login is the admin account already present in the database (passwords are bcrypt-hashed; use your existing credentials).
- **Fresh database instead** (optional): delete `db/custom.db`, then run the migration step below and create a first admin user:

```bash
node -e "
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const db = new PrismaClient();
(async () => {
  await db.user.create({
    data: { email: 'admin@example.com', name: 'Administrator',
            passwordHash: bcrypt.hashSync('change-me-now', 10),
            role: 'ADMIN', active: true },
  });
  console.log('admin user created');
})();
"
```

## 5. Prisma generation and migrations

```bash
npm run db:generate          # prisma generate — regenerates the client (run after install)
npm run db:migrate           # prisma migrate dev — applies migrations safely
npm run db:push              # prisma db push — sync schema without migration files
```

Migration history: `prisma/migrations/0001_initial_schema.sql`, `0002_immutable_approved_revisions.sql`. The schema is `prisma/schema.prisma` (SQLite). `db/restore-procedure` notes are in `docs/restore-procedure.md`. Do **not** run `db:reset` against the included database — it drops data.

## 6. Start the development server

```bash
npm run dev                  # Next.js dev server on port 3000
# production:
npm run build && npm run start
```

## 7. Access the application

Open **http://localhost:3000** and log in with an existing account (or the admin created above). Admin and Employee dashboards, the 12 report editors, review/approval flows and PDF generation all work locally.

## 8. Uploads and storage directories

All uploaded assets are included under `storage/` and are referenced by relative paths from the project root:

| Folder | Contents |
| --- | --- |
| `storage/drawings/` | engineering drawings linked to reports |
| `storage/photos/` | inspection photographs |
| `storage/logos/` | client logos (per-client report-header branding) |
| `storage/certificates/` | equipment & inspector certificates |
| `storage/pdfs/` | generated report PDFs |
| `db/approved-pdfs/` | approved report PDF archive |

The app creates missing folders automatically, but when running locally keep the project root as the working directory so relative paths (`storage/...`, `db/...`) resolve. If you move the project, move `storage/` and `db/` with it, unchanged.

### Portability note (this build)

Earlier revisions hardcoded the original development machine's absolute paths (`/home/z/my-project/storage/...`). This build resolves **all** storage directories from the project root instead — via `src/lib/storage-paths.ts` (override the root with a `STORAGE_ROOT` env var if needed):

- Uploads, logos, drawings, certificates and generated PDFs are written under `<project root>/storage/...`.
- Legacy absolute paths already stored in the database (and any older `db/approved-pdfs/...` rows) are re-rooted automatically by `resolveStoredFile()` — the committed database works unmodified on any machine.
- The Carlito font (metric-compatible Calibri used for every PDF) is now bundled at `assets/fonts/`, so PDFs render identically on machines without Calibri installed.

## Project structure

```
src/
  app/            Next.js App Router pages + API routes (/api/inspections, /api/auth, ...)
  components/     UI: form editors, PDF page preview, review/detail views, shadcn ui
  lib/
    pdf/          Report PDF generators (pipeline-report.ts, metro-report.ts)
    storage-paths.ts  Portable storage/font path resolution
    db.ts         Prisma client singleton
prisma/           schema.prisma + SQL migrations
db/               custom.db (live SQLite data) + approved-pdfs/
storage/          drawings, photos, logos, certificates, pdfs
assets/fonts/     Bundled Carlito (Calibri-compatible) TTFs for PDF rendering
public/           Arun Tech logo, icons, pdf.js worker
tests/, docs/     runtime smoke-test scripts; DB backup & restore procedure
```

## Notes

- `.env` is git-ignored — only `.env.example` is committed. When pushing to GitHub, `.gitignore` also excludes `db/custom.db` and `storage/` contents (they are in this ZIP for local use, but keep data out of the public repository).
- Change history: see `CHANGES.md`. `worklog.md` contains the development log.

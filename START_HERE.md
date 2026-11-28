# Start here — NUEThub Backend Implementation Pack v1.0

This is the original, working NUEThub React frontend v0.3.1 plus canonical implementation specifications. No backend migrations, live payment integration or accounts are installed. Start in this folder, not the earlier frontend archive.

## For the owner
Read [Russian summary](docs/backend/OWNER_SUMMARY_RU.md). The free allowances in this document are proposals, not approved commercial limits.
Give Codex this extracted directory, and separately the current AXIOM source checkout (or your previously supplied AXIOM-main archive). Keep its production credentials private. The donor is read-only.

## For Codex
Read `AGENTS.md` and [docs/backend/00_READ_FIRST.md](docs/backend/00_READ_FIRST.md) before editing. Use the specs as canonical requirements, do not reinterpret the reference HTML. Work against a new local project. Complete M0 and present the baseline, verified donor mapping, clean migration sequence and blockers. Then implement one stage at a time, with the tests and gate defined in QA_ACCEPTANCE.md. Do not perform external writes or configure real charges without authorization.

Suggested initial prompt to Codex:
> Work in the extracted NUEThub project, using AXIOM as a separate read-only donor. Read AGENTS.md, START_HERE.md and every docs/backend specification. Preserve v0.3.1 frontend, including landing motion. Complete M0 first, then show evidence and the exact migration/reuse map. Execute only approved milestones, validate each gate against real local/isolated staging data, and never touch AXIOM production or activate billing without owner permission. Report blockers and decisions instead of inventing functionality.

## Run current UI prototype
```bash
npm ci
npm run dev
```
This still uses synthetic local demo data, not the new specification's backend. A production implementation must replace it; the public landing remains unchanged.

## Primary requirements
- [Backend spec](docs/backend/BACKEND_SPEC.md)
- [Database schema](docs/backend/DATABASE_SCHEMA.md)
- [API contract](docs/backend/API_CONTRACT.md)
- [Reuse map](docs/backend/AXIOM_REUSE_MAP.md)
- [Implementation plan](docs/backend/IMPLEMENTATION_PLAN.md)
- [Acceptance matrix](docs/backend/QA_ACCEPTANCE.md)
- [Decision register](docs/backend/DECISION_REGISTER.md)

# veriseed

**Foreign-key-correct seed data from your Prisma schema — 100% local.** Zero dependencies, zero config, nothing leaves your machine.

```sh
npx veriseed demo                                      # built-in sample schema → SQL (try this first)
npx veriseed seed --schema ./prisma/schema.prisma --rows 20 --out seed.sql
```

> **Honest status (building in public).** This is the **free, open-source core**. It produces FK-correct rows with *light* locale coherence (a name, city, and country that match within a row). The **Pro layer** — genuinely *AI-realistic, coherent* values via a **local** model, plus masking and subsetting — is in the works. No cloud, ever. Waitlist / founding pre-order: **[LP link]**.

## Why
- **Snaplet** (the free seed tool a lot of us used) shut down its service.
- **Tonic** is enterprise — $199/mo+, sales calls.
- **Faker** gives you incoherent junk: a "city" that doesn't match the "country", broken foreign-key graphs.
- You **can't copy prod** into dev/CI for privacy/compliance.

`veriseed` reads your schema, builds a referentially-intact graph (parents before children), and fills it. Locally.

## What the core does
- Parses your **Prisma** schema (`@id`, `@relation`, `@map`/`@@map`, enums, optionals, `@default`).
- **Topologically orders** tables so foreign keys always resolve.
- Generates rows with **light locale coherence** (name + city + country agree within a row).
- Picks FK values from **already-generated parent PKs** → no orphans.
- Emits a single transactional **SQL** file (`BEGIN; … COMMIT;`). Columns with a `@default` (e.g. `createdAt`) are left for the DB to fill.

## Usage
```sh
npx veriseed demo --rows 5                 # see it work on a User/Post/Comment sample
npx veriseed seed --schema schema.prisma   # seed from your schema (default 10 rows/table)

# options
#   --rows <n>    rows per table (default 10)
#   --seed <n>    PRNG seed for reproducible output (default 42)
#   --out <file>  write to a file instead of stdout
```

## Roadmap (founding members help decide the order)
- Drizzle schema + live Postgres introspection (`--db <url>`)
- **Pro:** local-LLM coherent values (real addresses, valid-looking IDs, semantically consistent rows), PII masking, prod-clone subsetting
- More databases / ORMs

## License
MIT.

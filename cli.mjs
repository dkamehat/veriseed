#!/usr/bin/env node
/**
 * veriseed — generate foreign-key-correct seed data from your Prisma/Postgres schema.
 * Local-first: your schema is read on your machine; nothing is sent anywhere.
 *
 * This is the FREE, open-source CORE. It produces FK-correct, lightly-coherent rows.
 * The Pro layer (AI-realistic values via a LOCAL model, masking, subsetting) is in the
 * works — join the waitlist / pre-order founding access. (No cloud, ever.)
 *
 *   npx veriseed demo                                   # built-in sample schema -> SQL
 *   npx veriseed seed --schema ./prisma/schema.prisma --rows 20 [--out seed.sql] [--seed 42]
 */
import { readFileSync, writeFileSync } from "node:fs";

// ───────────────────────── seeded PRNG (reproducible with --seed) ─────────────────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let RNG = mulberry32(42);
const rnd = () => RNG();
const ri = (n) => Math.floor(rnd() * n);
const pick = (arr) => arr[ri(arr.length)];
const chance = (p) => rnd() < p;

// ───────────────────────── built-in, locale-coherent pools (light coherence) ─────────────────────────
const LOCALES = {
  JP: { country: "Japan", cities: ["Tokyo", "Osaka", "Kyoto", "Nagoya", "Sapporo", "Fukuoka"], first: ["Haruto", "Yui", "Sota", "Aoi", "Riku", "Mei", "Ren", "Hina"], last: ["Sato", "Suzuki", "Takahashi", "Tanaka", "Watanabe", "Ito"] },
  US: { country: "United States", cities: ["New York", "San Francisco", "Austin", "Chicago", "Seattle", "Denver"], first: ["Liam", "Olivia", "Noah", "Emma", "Ava", "Mason", "Sophia", "Ethan"], last: ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia"] },
  FR: { country: "France", cities: ["Paris", "Lyon", "Marseille", "Toulouse", "Nice", "Nantes"], first: ["Louis", "Emma", "Gabriel", "Jade", "Hugo", "Lea", "Adam", "Manon"], last: ["Martin", "Bernard", "Dubois", "Thomas", "Robert", "Petit"] },
};
const LOCALE_KEYS = Object.keys(LOCALES);
const WORDS = ["system", "data", "schema", "local", "fixture", "graph", "seed", "table", "query", "engine", "vector", "index", "module", "record", "field", "rows", "fast", "clean"];
const words = (n) => Array.from({ length: n }, () => pick(WORDS)).join(" ");
const sentence = () => { const s = words(4 + ri(6)); return s.charAt(0).toUpperCase() + s.slice(1) + "."; };
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

// ───────────────────────── value generation by type + column-name semantics ─────────────────────────
function genScalar(col, loc, rowSeq) {
  const n = col.name.toLowerCase();
  const t = col.type;
  // name-based semantics first (more specific than raw type)
  if (/^email$|email/.test(n)) return `${pick(loc.first)}.${pick(loc.last)}${rowSeq}@example.com`.toLowerCase();
  if (/first.?name/.test(n)) return pick(loc.first);
  if (/last.?name|surname/.test(n)) return pick(loc.last);
  if (/full.?name|^name$|display.?name|author.?name/.test(n)) return `${pick(loc.first)} ${pick(loc.last)}`;
  if (/user.?name|handle|login/.test(n)) return `${pick(loc.first)}${rowSeq}`.toLowerCase();
  if (/city|town/.test(n)) return pick(loc.cities);
  if (/country/.test(n)) return loc.country;
  if (/post.?code|zip|postal/.test(n)) return String(100000 + ri(899999));
  if (/phone|tel/.test(n)) return `+${1 + ri(80)}-${100 + ri(899)}-${1000 + ri(8999)}`;
  if (/slug/.test(n)) return slugify(words(2 + ri(2))) + "-" + rowSeq;
  if (/title|subject|headline/.test(n)) return sentence().replace(/\.$/, "");
  if (/body|content|description|bio|text|message|comment|note/.test(n)) return sentence() + " " + sentence();
  if (/url|website|link|href/.test(n)) return `https://example.com/${slugify(words(2))}`;
  if (/avatar|image|photo|picture/.test(n)) return `https://example.com/img/${rowSeq}.png`;
  if (/price|amount|total|cost|fee|balance/.test(n)) return Number((rnd() * 1000).toFixed(2));
  if (/age/.test(n)) return 18 + ri(60);
  if (/count|qty|quantity|num|score|rank|views?|likes?/.test(n)) return ri(1000);
  // type-based fallback
  switch (t) {
    case "Int": case "BigInt": return ri(100000);
    case "Float": case "Decimal": return Number((rnd() * 1000).toFixed(2));
    case "Boolean": return chance(0.5);
    case "DateTime": { const d = new Date(Date.UTC(2024, ri(12), 1 + ri(27), ri(24), ri(60))); return d.toISOString(); }
    case "Json": return JSON.stringify({ k: pick(WORDS), n: ri(100) });
    case "Bytes": return null; // skip binary in core
    default: return words(1 + ri(2)); // String et al.
  }
}

// ───────────────────────── minimal Prisma schema parser (common cases) ─────────────────────────
const SCALARS = new Set(["String", "Int", "Boolean", "DateTime", "Float", "BigInt", "Decimal", "Json", "Bytes"]);

function parsePrisma(src) {
  const text = src.replace(/\/\/.*$/gm, ""); // strip line comments (incl ///)
  const enums = {};
  for (const m of text.matchAll(/enum\s+(\w+)\s*\{([^}]*)\}/g)) {
    enums[m[1]] = m[2].split(/\s+/).map((s) => s.trim()).filter((s) => s && /^\w+$/.test(s));
  }
  const models = [];
  for (const m of text.matchAll(/model\s+(\w+)\s*\{([^}]*)\}/g)) {
    const modelName = m[1];
    const body = m[2];
    const fields = [];
    let table = modelName;
    for (const raw of body.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const mm = line.match(/^@@map\(\s*"([^"]+)"\s*\)/);
      if (mm) { table = mm[1]; continue; }
      if (line.startsWith("@@")) continue; // @@id/@@unique/@@index — ignore for seeding
      const fm = line.match(/^(\w+)\s+([\w]+)(\[\])?(\?)?\s*(.*)$/);
      if (!fm) continue;
      const [, name, baseType, isList, optional, attrs] = fm;
      const colMap = attrs.match(/@map\(\s*"([^"]+)"\s*\)/);
      const column = colMap ? colMap[1] : name;
      const isId = /@id\b/.test(attrs);
      const hasDefault = /@default\(/.test(attrs);
      const defaultStr = (attrs.match(/@default\(([^)]*)\)/) || [, ""])[1];
      const rel = attrs.match(/@relation\(([^)]*)\)/);
      let relInfo = null;
      if (rel) {
        const f = rel[1].match(/fields:\s*\[([^\]]*)\]/);
        const r = rel[1].match(/references:\s*\[([^\]]*)\]/);
        if (f && r) relInfo = { fields: f[1].split(",").map((s) => s.trim()), references: r[1].split(",").map((s) => s.trim()), toModel: baseType };
      }
      fields.push({ name, column, type: baseType, isList: !!isList, optional: !!optional, isId, hasDefault, defaultStr, isScalar: SCALARS.has(baseType), isEnum: !!enums[baseType], enumValues: enums[baseType] || null, relInfo });
    }
    models.push({ name: modelName, table, fields });
  }
  return { models, enums };
}

// Convert parsed models -> seed-ready tables with resolved FK columns.
function toTables(models) {
  const byName = Object.fromEntries(models.map((m) => [m.name, m]));
  const pkOf = (m) => { const f = m.fields.find((x) => x.isId); return f || null; };
  const tables = [];
  for (const m of models) {
    const cols = [];
    const fkMeta = []; // {column, refTable, refColumn, optional}
    // resolve relation FK columns: for each relation field with fields:[fk], references:[pk]
    const fkColumns = {}; // fkScalarFieldName -> {refModel, refField}
    for (const f of m.fields) {
      if (f.relInfo) {
        f.relInfo.fields.forEach((fkf, i) => {
          fkColumns[fkf] = { refModel: f.relInfo.toModel, refField: f.relInfo.references[i] };
        });
      }
    }
    for (const f of m.fields) {
      if (f.isList) continue;                 // back-relation array -> no column
      if (!f.isScalar && !f.isEnum) continue; // relation object field -> no column (FK lives on its scalar)
      const fk = fkColumns[f.name];
      if (fk) {
        const refModel = byName[fk.refModel];
        const refPk = refModel ? pkOf(refModel) : null;
        cols.push({ name: f.name, column: f.column, type: f.type, optional: f.optional, isId: f.isId, isEnum: f.isEnum, enumValues: f.enumValues, hasDefault: f.hasDefault, fk: refModel ? { table: refModel.table, column: refPk ? refPk.column : "id" } : null });
        if (refModel) fkMeta.push(refModel.name);
      } else {
        cols.push({ name: f.name, column: f.column, type: f.type, optional: f.optional, isId: f.isId, isEnum: f.isEnum, enumValues: f.enumValues, hasDefault: f.hasDefault, fk: null });
      }
    }
    tables.push({ model: m.name, table: m.table, columns: cols, deps: [...new Set(fkMeta)].filter((d) => d !== m.name) });
  }
  return tables;
}

// topological sort: referenced (parent) tables first.
function topoSort(tables) {
  const byModel = Object.fromEntries(tables.map((t) => [t.model, t]));
  const out = [], seen = new Set(), stack = new Set();
  const visit = (t) => {
    if (seen.has(t.model)) return;
    if (stack.has(t.model)) return; // cycle: break (self/mutual FK) — best-effort
    stack.add(t.model);
    for (const d of t.deps) if (byModel[d]) visit(byModel[d]);
    stack.delete(t.model); seen.add(t.model); out.push(t);
  };
  tables.forEach(visit);
  return out;
}

// ───────────────────────── generation ─────────────────────────
function generate(tables, rowsPerTable) {
  const order = topoSort(tables);
  const pks = {}; // table -> [pk values]
  const inserts = []; // {table, columns:[], rows:[[..]]}
  for (const t of order) {
    const pkCol = t.columns.find((c) => c.isId);
    const emitCols = t.columns.filter((c) => {
      if (c.isId) return true;                 // always emit PK explicitly (so FKs resolve)
      if (c.fk) return true;                    // FK columns
      if (c.hasDefault) return false;           // let the DB fill defaults (createdAt, etc.)
      return true;
    });
    const rows = [];
    pks[t.table] = [];
    for (let i = 0; i < rowsPerTable; i++) {
      const loc = LOCALES[pick(LOCALE_KEYS)]; // one locale per row -> coherent name/city/country
      const seq = i + 1;
      const row = [];
      for (const c of emitCols) {
        if (c.isId) {
          const v = c.type === "String" ? `${slugify(t.model)}_${seq}_${Math.floor(rnd() * 1e6)}` : seq;
          row.push(v); if (c === pkCol) pks[t.table].push(v);
          continue;
        }
        if (c.fk) {
          const parentPks = pks[c.fk.table] || [];
          if (parentPks.length === 0) { row.push(null); continue; }
          if (c.optional && chance(0.15)) { row.push(null); continue; }
          row.push(pick(parentPks)); continue;
        }
        if (c.optional && chance(0.1)) { row.push(null); continue; }
        if (c.isEnum && c.enumValues && c.enumValues.length) { row.push(pick(c.enumValues)); continue; }
        row.push(genScalar(c, loc, seq));
      }
      rows.push(row);
    }
    inserts.push({ table: t.table, columns: emitCols.map((c) => c.column), rows });
  }
  return inserts;
}

// ───────────────────────── SQL emit ─────────────────────────
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;
function lit(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return `'${String(v).replace(/'/g, "''")}'`;
}
function toSQL(inserts) {
  const out = ["-- generated by veriseed (core) — FK-correct seed. Local-first.", "BEGIN;"];
  for (const ins of inserts) {
    if (!ins.rows.length) continue;
    const cols = ins.columns.map(q).join(", ");
    out.push(`-- ${ins.table} (${ins.rows.length} rows)`);
    for (const r of ins.rows) out.push(`INSERT INTO ${q(ins.table)} (${cols}) VALUES (${r.map(lit).join(", ")});`);
  }
  out.push("COMMIT;");
  return out.join("\n") + "\n";
}

// ───────────────────────── built-in demo schema ─────────────────────────
const DEMO_SCHEMA = `
enum Role { USER ADMIN }

model User {
  id        Int      @id @default(autoincrement())
  email     String   @unique
  name      String
  city      String
  country   String
  role      Role     @default(USER)
  createdAt DateTime @default(now())
  posts     Post[]
}

model Post {
  id        Int      @id @default(autoincrement())
  title     String
  body      String
  published Boolean  @default(false)
  authorId  Int
  author    User     @relation(fields: [authorId], references: [id])
  comments  Comment[]
}

model Comment {
  id      Int    @id @default(autoincrement())
  body    String
  postId  Int
  post    Post   @relation(fields: [postId], references: [id])
}
`;

// ───────────────────────── CLI ─────────────────────────
function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "-h" || t === "--help") a.help = true;
    else if (t.startsWith("--")) { const k = t.slice(2); const nx = argv[i + 1]; if (!nx || nx.startsWith("--")) a[k] = true; else { a[k] = nx; i++; } }
    else a._.push(t);
  }
  return a;
}
function help() {
  process.stdout.write(`veriseed — FK-correct seed data from your Prisma schema. Local-first, free core.

usage:
  veriseed demo                                          built-in sample schema -> SQL (try this first)
  veriseed seed --schema <file.prisma> [options]         seed from your Prisma schema

options:
  --rows <n>      rows per table (default 10)
  --seed <n>      PRNG seed for reproducible output (default 42)
  --out <file>    write SQL to a file instead of stdout

Core is free & open source. Pro (AI-realistic coherent values via a LOCAL model, masking,
subsetting) is in the works — waitlist / founding pre-order: [LP link]
`);
}
function err(m) { console.error(`[veriseed] error: ${m}`); }

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
if (args.help || !cmd) { help(); process.exit(args.help ? 0 : 1); }
RNG = mulberry32(Number(args.seed) || 42);
const rows = Math.max(1, Number(args.rows) || 10);

try {
  let src;
  if (cmd === "demo") src = DEMO_SCHEMA;
  else if (cmd === "seed") {
    if (!args.schema || args.schema === true) { err("pass --schema <file.prisma> (or try: veriseed demo)"); process.exit(1); }
    src = readFileSync(args.schema, "utf8");
  } else { err(`unknown command "${cmd}". try: veriseed demo`); process.exit(1); }

  const { models } = parsePrisma(src);
  if (!models.length) { err("no models found in the schema."); process.exit(1); }
  const sql = toSQL(generate(toTables(models), rows));

  if (args.out && args.out !== true) { writeFileSync(args.out, sql); console.error(`[veriseed] wrote ${args.out} (${models.length} tables, ${rows} rows each)`); }
  else process.stdout.write(sql);
} catch (e) {
  err(e.message);
  process.exit(2);
}

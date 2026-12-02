// Pengolah file .xlsx tingkat rendah untuk cadangan format Excel v2.
//
// Kenapa tidak memakai library spreadsheet: SheetJS (versi gratis) membuang gaya sel dan ExcelJS membuang grafik,
// padahal cadangan harus SAMA PERSIS dengan KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx. Jadi file template dibuka
// sebagai zip dan hanya XML sel yang ditulis ulang; gaya, grafik, validasi, conditional formatting, komentar,
// dan nama range tetap seperti di template.
//
// Asumsi template (file v2 disimpan oleh LibreOffice): tidak ada shared formula dan tidak ada calcChain, jadi
// setiap rumus tertulis lengkap di selnya sendiri.
import JSZip from "jszip";

// ---------- alamat sel ----------

export function colNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function colName(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function splitRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) throw new Error(`Alamat sel tidak valid: ${ref}`);
  return { col: colNum(m[1]), row: Number(m[2]) };
}

// ---------- XML ----------

export const xmlEsc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export const xmlUnesc = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");

/** Karakter kontrol tidak boleh ada di XML (mis. dari teks yang ditempel). */
const cleanText = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

// ---------- referensi di dalam rumus ----------

export interface RefPart {
  sheet: string; // nama sheet tujuan (sudah tanpa tanda kutip)
  c1: number; r1: number; c1Abs: boolean; r1Abs: boolean;
  c2?: number; r2?: number; c2Abs?: boolean; r2Abs?: boolean;
}

// [prefix sheet]!? $?COL $?ROW [: $?COL $?ROW] — tidak didahului huruf/angka (nama fungsi/nama range)
// dan tidak diikuti huruf/angka/"(" (mis. LOG10( ).
const REF_RE =
  /(?<![\w$.])((?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?(\$?)([A-Z]{1,3})(\$?)(\d+)(?::(\$?)([A-Z]{1,3})(\$?)(\d+))?(?![\w(!])/g;

const quoteSheet = (name: string) => (/^[A-Za-z_][\w.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/**
 * Ubah setiap referensi sel di rumus (teks rumus apa adanya, belum di-escape XML). Teks di dalam "..." dilewati.
 * `host` = sheet tempat rumus berada (untuk referensi tanpa nama sheet; "" bila selalu bernama, mis. nama range).
 */
export function mapRefs(formula: string, host: string, fn: (p: RefPart) => RefPart | void): string {
  const parts = formula.split('"');
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(REF_RE, (all, prefix: string | undefined, c1a, c1, r1a, r1, c2a, c2, r2a, r2) => {
      const sheet = prefix ? prefix.slice(0, -1).replace(/^'(.*)'$/, "$1").replace(/''/g, "'") : host;
      const p: RefPart = {
        sheet, c1: colNum(c1), r1: Number(r1), c1Abs: !!c1a, r1Abs: !!r1a,
        ...(c2 ? { c2: colNum(c2), r2: Number(r2), c2Abs: !!c2a, r2Abs: !!r2a } : {}),
      };
      const q = fn(p);
      if (!q) return all;
      const a = `${q.c1Abs ? "$" : ""}${colName(q.c1)}${q.r1Abs ? "$" : ""}${q.r1}`;
      const b = q.c2 ? `:${q.c2Abs ? "$" : ""}${colName(q.c2)}${q.r2Abs ? "$" : ""}${q.r2}` : "";
      return `${prefix ? `${quoteSheet(q.sheet)}!` : ""}${a}${b}`;
    });
  }
  return parts.join('"');
}

/** Sisipkan k baris mulai baris `at` di sheet `target`: referensi ke baris ≥ at bergeser k (seperti Insert Rows di Excel). */
export function shiftFormula(formula: string, host: string, target: string, at: number, k: number): string {
  return mapRefs(formula, host, (p) => {
    if (p.sheet !== target) return;
    const q = { ...p };
    if (q.r1 >= at) q.r1 += k;
    if (q.r2 !== undefined && q.r2 >= at) q.r2 += k;
    return q;
  });
}

/** Salin rumus ke baris lain: baris relatif (tanpa $) bergeser dRow, seperti copy–paste di Excel. */
export function translateFormula(formula: string, host: string, dRow: number): string {
  if (!dRow) return formula;
  return mapRefs(formula, host, (p) => {
    const q = { ...p };
    if (!q.r1Abs) q.r1 += dRow;
    if (q.r2 !== undefined && !q.r2Abs) q.r2 += dRow;
    return q;
  });
}

// ---------- sheet ----------

export interface Cell {
  /** id gaya (styles.xml) */
  s?: string;
  /** tipe nilai: n | s (shared string) | inlineStr | b | str | e */
  t?: string;
  /** teks rumus, belum di-escape */
  f?: string;
  /** isi <v> mentah (sudah ter-escape) */
  v?: string;
  /** isi <is> mentah untuk inlineStr */
  is?: string;
}

export interface Row {
  /** atribut <row> selain r dan spans */
  attrs: string;
  cells: Map<number, Cell>;
}

export type CellValue = string | number | null | undefined | { f: string };

export class Sheet {
  readonly rows = new Map<number, Row>();
  private head: string;
  private tail: string;

  constructor(readonly name: string, readonly path: string, xml: string) {
    const open = xml.indexOf("<sheetData");
    const closeTag = xml.indexOf("</sheetData>");
    if (open < 0) throw new Error(`Sheet ${name}: <sheetData> tidak ditemukan.`);
    const openEnd = xml.indexOf(">", open) + 1;
    this.head = xml.slice(0, open);
    if (closeTag < 0) {
      // <sheetData/>
      this.tail = xml.slice(openEnd);
      return;
    }
    this.tail = xml.slice(closeTag + "</sheetData>".length);
    const body = xml.slice(openEnd, closeTag);
    const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    for (let m: RegExpExecArray | null; (m = rowRe.exec(body)); ) {
      const r = Number(/\br="(\d+)"/.exec(m[1])![1]);
      const attrs = m[1].replace(/\s*\br="\d+"/, "").replace(/\s*\bspans="[^"]*"/, "").trim();
      const cells = new Map<number, Cell>();
      for (let c: RegExpExecArray | null; m[2] && (c = cellRe.exec(m[2])); ) {
        const ref = /\br="([A-Z]+)\d+"/.exec(c[1])![1];
        const cell: Cell = {};
        const s = /\bs="(\d+)"/.exec(c[1]);
        const t = /\bt="(\w+)"/.exec(c[1]);
        if (s) cell.s = s[1];
        if (t) cell.t = t[1];
        const inner = c[2] ?? "";
        const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner);
        if (f) cell.f = xmlUnesc(f[1]);
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        if (v) cell.v = v[1];
        const is = /<is>([\s\S]*?)<\/is>/.exec(inner);
        if (is) cell.is = is[1];
        cells.set(colNum(ref), cell);
      }
      this.rows.set(r, { attrs, cells });
    }
  }

  cell(ref: string): Cell | undefined {
    const { col, row } = splitRef(ref);
    return this.rows.get(row)?.cells.get(col);
  }

  /** Teks/angka sel (untuk membaca template); shared string diterjemahkan lewat `sst`. */
  text(ref: string, sst: string[]): string {
    const c = this.cell(ref);
    if (!c) return "";
    if (c.t === "s" && c.v !== undefined) return sstText(sst[Number(c.v)] ?? "");
    if (c.t === "inlineStr" && c.is) return sstText(c.is);
    return c.v !== undefined ? xmlUnesc(c.v) : "";
  }

  /** Salinan dalam satu baris (gaya + rumus + nilai), untuk dipakai sebagai contoh baris. */
  rowCopy(r: number): Row {
    const src = this.rows.get(r);
    if (!src) return { attrs: "", cells: new Map() };
    return { attrs: src.attrs, cells: new Map([...src.cells].map(([k, c]) => [k, { ...c }])) };
  }

  /** Tulis nilai ke sel; gaya sel yang sudah ada dipertahankan kecuali `style` diberikan. */
  set(ref: string, value: CellValue, style?: string) {
    const { col, row } = splitRef(ref);
    let r = this.rows.get(row);
    if (!r) {
      r = { attrs: 'customFormat="false" ht="15" hidden="false" customHeight="false" outlineLevel="0" collapsed="false"', cells: new Map() };
      this.rows.set(row, r);
    }
    const old = r.cells.get(col);
    r.cells.set(col, makeCell(value, style ?? old?.s));
  }

  /** Geser semua baris ≥ at sebanyak k (isi sel; rumus diurus oleh Workbook.insertRows). */
  moveRows(at: number, k: number) {
    const moved = [...this.rows.entries()].filter(([r]) => r >= at).sort((a, b) => b[0] - a[0]);
    for (const [r] of moved) this.rows.delete(r);
    for (const [r, row] of moved) this.rows.set(r + k, row);
  }

  /** Ubah bagian XML di luar sheetData (dimension, autoFilter, validasi, conditional formatting, merge). */
  editOuter(fn: (xml: string) => string) {
    this.head = fn(this.head);
    this.tail = fn(this.tail);
  }

  toXml(): string {
    let maxRow = 0;
    let maxCol = 0;
    const rows: string[] = [];
    for (const r of [...this.rows.keys()].sort((a, b) => a - b)) {
      const row = this.rows.get(r)!;
      const cells: string[] = [];
      for (const c of [...row.cells.keys()].sort((a, b) => a - b)) {
        const cell = row.cells.get(c)!;
        maxCol = Math.max(maxCol, c);
        cells.push(cellXml(`${colName(c)}${r}`, cell));
      }
      maxRow = Math.max(maxRow, r);
      rows.push(`<row r="${r}"${row.attrs ? ` ${row.attrs}` : ""}>${cells.join("")}</row>`);
    }
    const head = maxRow ? this.head.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${colName(maxCol)}${maxRow}"/>`) : this.head;
    return `${head}<sheetData>${rows.join("")}</sheetData>${this.tail}`;
  }
}

function makeCell(value: CellValue, s?: string): Cell {
  const base: Cell = s !== undefined ? { s } : {};
  if (value === null || value === undefined || value === "") return base;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Nilai bukan angka: ${value}`);
    return { ...base, t: "n", v: String(value) };
  }
  if (typeof value === "object") return { ...base, f: value.f };
  return { ...base, t: "inlineStr", is: `<t xml:space="preserve">${xmlEsc(cleanText(value))}</t>` };
}

function cellXml(ref: string, c: Cell): string {
  const s = c.s !== undefined ? ` s="${c.s}"` : "";
  // Rumus ditulis TANPA nilai hasil hitung: Excel menghitung ulang saat file dibuka (fullCalcOnLoad).
  if (c.f !== undefined) return `<c r="${ref}"${s}><f>${xmlEsc(c.f)}</f></c>`;
  if (c.t === "inlineStr" && c.is !== undefined) return `<c r="${ref}"${s} t="inlineStr"><is>${c.is}</is></c>`;
  if (c.v !== undefined) return `<c r="${ref}"${s}${c.t && c.t !== "n" ? ` t="${c.t}"` : ""}><v>${c.v}</v></c>`;
  return `<c r="${ref}"${s}/>`;
}

/** Teks polos dari isi <si>/<is> (gabungan semua <t>). */
export function sstText(si: string): string {
  let out = "";
  for (const m of si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += xmlUnesc(m[1]);
  return out;
}

// ---------- workbook ----------

const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export class Workbook {
  private readonly sheets = new Map<string, Sheet>();
  private readonly order: { name: string; path: string }[] = [];
  private workbookXml = "";
  private sst: string[] = [];

  private constructor(private readonly zip: JSZip) {}

  static async load(buf: Buffer | Uint8Array): Promise<Workbook> {
    const wb = new Workbook(await JSZip.loadAsync(buf));
    await wb.init();
    return wb;
  }

  private async read(path: string): Promise<string> {
    const f = this.zip.file(path);
    if (!f) throw new Error(`Bagian ${path} tidak ada di template.`);
    return f.async("string");
  }

  private async init() {
    if (this.zip.file("xl/calcChain.xml")) throw new Error("Template memakai calcChain; simpan ulang template tanpa calcChain.");
    this.workbookXml = await this.read("xl/workbook.xml");
    const rels = await this.read("xl/_rels/workbook.xml.rels");
    const target = new Map<string, string>();
    for (const m of rels.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)) target.set(m[1], m[2]);
    for (const m of this.workbookXml.matchAll(/<sheet\b[^>]*\bname="([^"]+)"[^>]*\br:id="([^"]+)"/g)) {
      const name = xmlUnesc(m[1]);
      const path = `xl/${target.get(m[2])!.replace(/^\/?xl\//, "")}`;
      this.order.push({ name, path });
    }
    for (const { name, path } of this.order) {
      const xml = await this.read(path);
      if (/t="shared"/.test(xml)) throw new Error(`Sheet ${name} memakai shared formula; tidak didukung.`);
      this.sheets.set(name, new Sheet(name, path, xml));
    }
    const sst = this.zip.file("xl/sharedStrings.xml");
    if (sst) {
      const xml = await sst.async("string");
      this.sst = [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => m[1]);
    }
  }

  sheet(name: string): Sheet {
    const s = this.sheets.get(name);
    if (!s) throw new Error(`Sheet "${name}" tidak ada di template.`);
    return s;
  }

  /** Teks sel template (shared string diterjemahkan). */
  text(sheet: string, ref: string): string {
    return this.sheet(sheet).text(ref, this.sst);
  }

  /** Teks nama range, mis. "J_NOM" → "JURNAL!$E$5:$E$3004". */
  definedName(name: string): string | undefined {
    const m = new RegExp(`<definedName\\b[^>]*\\bname="${name}"[^>]*>([^<]*)</definedName>`).exec(this.workbookXml);
    return m ? xmlUnesc(m[1]) : undefined;
  }

  /**
   * Sisipkan k baris kosong sebelum baris `at` di sheet `target`, dengan efek yang sama seperti Insert Rows di Excel:
   * semua rumus (semua sheet), nama range, filter, validasi, conditional formatting, grafik, dan komentar yang
   * menunjuk baris ≥ at ikut bergeser; range yang melewati `at` ikut membesar.
   */
  async insertRows(target: string, at: number, k: number) {
    if (k <= 0) return;
    const shiftF = (f: string, host: string) => shiftFormula(f, host, target, at, k);
    const shiftXmlFormula = (xml: string, host: string) =>
      xml.replace(/(<(?:formula|formula1|formula2)>)([\s\S]*?)(<\/(?:formula|formula1|formula2)>)/g, (_, a, f, b) => a + xmlEsc(shiftF(xmlUnesc(f), host)) + b);

    for (const sh of this.sheets.values()) {
      for (const row of sh.rows.values()) for (const c of row.cells.values()) if (c.f !== undefined) c.f = shiftF(c.f, sh.name);
      sh.editOuter((xml) => shiftXmlFormula(xml, sh.name));
    }
    const sheet = this.sheet(target);
    sheet.moveRows(at, k);
    const shiftRange = (r: string) => shiftF(r, target);
    sheet.editOuter((xml) =>
      xml
        .replace(/(<(?:autoFilter|mergeCell)\b[^>]*\bref=")([^"]+)"/g, (_, a, r) => `${a}${shiftRange(r)}"`)
        .replace(/(\bsqref=")([^"]+)"/g, (_, a, r: string) => `${a}${r.split(" ").map(shiftRange).join(" ")}"`),
    );
    this.workbookXml = this.workbookXml.replace(
      /(<definedName\b[^>]*>)([^<]*)(<\/definedName>)/g,
      (_, a, f, b) => a + xmlEsc(shiftF(xmlUnesc(f), "")) + b,
    );
    // Grafik: <c:f> merujuk range sel; nilai cache grafik dibuang supaya tidak menampilkan angka template.
    for (const path of Object.keys(this.zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p))) {
      const xml = await this.read(path);
      this.zip.file(path, xml.replace(/(<c:f>)([^<]*)(<\/c:f>)/g, (_, a, f, b) => a + xmlEsc(shiftF(xmlUnesc(f), "")) + b));
    }
    await this.mapComments(target, (row) => (row >= at ? row + k : row));
  }

  /** Pindahkan komentar (dan kotak komentarnya di VML) sheet `name` menurut fungsi nomor baris. */
  async mapComments(name: string, fn: (row: number) => number) {
    const sheet = this.sheet(name);
    const relPath = sheet.path.replace(/worksheets\/(sheet\d+\.xml)$/, "worksheets/_rels/$1.rels");
    const relFile = this.zip.file(relPath);
    if (!relFile) return;
    const rels = await relFile.async("string");
    const resolve = (t: string) => `xl/${t.replace(/^\.\.\//, "")}`;
    const comments = /Type="[^"]*\/comments"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Type="[^"]*\/comments"/.exec(rels);
    const vml = /Type="[^"]*\/vmlDrawing"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Type="[^"]*\/vmlDrawing"/.exec(rels);
    if (comments) {
      const p = resolve(comments[1] ?? comments[2]);
      const xml = await this.read(p);
      this.zip.file(p, xml.replace(/(<comment\b[^>]*\bref=")([A-Z]+)(\d+)"/g, (_, a, c, r) => `${a}${c}${fn(Number(r))}"`));
    }
    if (vml) {
      const p = resolve(vml[1] ?? vml[2]);
      const xml = await this.read(p);
      // Per kotak komentar: geser <x:Row> (0-based) dan baris anchor sebesar pergeseran baris komentarnya.
      this.zip.file(
        p,
        xml.replace(/<x:ClientData\b[\s\S]*?<\/x:ClientData>/g, (block) => {
          const row = /<x:Row>(\d+)<\/x:Row>/.exec(block);
          if (!row) return block;
          const d = fn(Number(row[1]) + 1) - 1 - Number(row[1]);
          if (!d) return block;
          return block
            .replace(/(<x:Row>)(\d+)(<\/x:Row>)/, (_, a, r, b) => `${a}${Number(r) + d}${b}`)
            .replace(/<x:Anchor>([^<]*)<\/x:Anchor>/, (_, s: string) => {
              const n = s.split(",").map((x) => Number(x.trim()));
              n[2] += d;
              n[6] += d;
              return `<x:Anchor>${n.join(", ")}</x:Anchor>`;
            });
        }),
      );
    }
  }

  /** Tambah sheet baru di akhir workbook (XML sheet lengkap). */
  addSheet(name: string, xml: string) {
    const nums = this.order.map((o) => Number(/sheet(\d+)\.xml$/.exec(o.path)?.[1] ?? 0));
    const n = Math.max(...nums, 0) + 1;
    const path = `xl/worksheets/sheet${n}.xml`;
    const sheetIds = [...this.workbookXml.matchAll(/<sheet\b[^>]*\bsheetId="(\d+)"/g)].map((m) => Number(m[1]));
    const rid = `rIdBackup${n}`;
    this.workbookXml = this.workbookXml.replace(
      "</sheets>",
      `<sheet name="${xmlEsc(name)}" sheetId="${Math.max(...sheetIds) + 1}" state="visible" r:id="${rid}"/></sheets>`,
    );
    this.pendingRels.push(`<Relationship Id="${rid}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    this.pendingTypes.push(
      `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    this.order.push({ name, path });
    this.sheets.set(name, new Sheet(name, path, xml));
  }
  private pendingRels: string[] = [];
  private pendingTypes: string[] = [];

  async toBuffer(): Promise<Buffer> {
    // Shared strings: hanya yang masih dipakai, supaya teks data template tidak ikut terbawa.
    const used = new Map<number, number>();
    const sst: string[] = [];
    for (const sh of this.sheets.values()) {
      for (const row of sh.rows.values()) {
        for (const c of row.cells.values()) {
          if (c.t !== "s" || c.v === undefined || c.f !== undefined) continue;
          const old = Number(c.v);
          if (!used.has(old)) {
            used.set(old, sst.length);
            sst.push(this.sst[old] ?? "");
          }
          c.v = String(used.get(old));
        }
      }
      this.zip.file(sh.path, sh.toXml());
    }
    this.zip.file(
      "xl/sharedStrings.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sst.length}" uniqueCount="${sst.length}">${sst
        .map((s) => `<si>${s}</si>`)
        .join("")}</sst>`,
    );

    // Hitung ulang semua rumus saat dibuka (nilai hasil hitung tidak disimpan).
    let wbXml = this.workbookXml;
    wbXml = /<calcPr\b/.test(wbXml)
      ? wbXml.replace(/<calcPr\b([^>]*?)\s*(\/?)>/, (_, a: string, sl) => `<calcPr${a.replace(/\s*fullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"${sl}>`)
      : wbXml.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
    this.zip.file("xl/workbook.xml", wbXml);

    if (this.pendingRels.length) {
      const rels = await this.read("xl/_rels/workbook.xml.rels");
      this.zip.file("xl/_rels/workbook.xml.rels", rels.replace("</Relationships>", `${this.pendingRels.join("")}</Relationships>`));
      const types = await this.read("[Content_Types].xml");
      this.zip.file("[Content_Types].xml", types.replace("</Types>", `${this.pendingTypes.join("")}</Types>`));
      this.pendingRels = [];
      this.pendingTypes = [];
    }

    // Cache nilai grafik dibuang: angkanya milik template, grafik dibangun ulang dari sel saat dihitung.
    for (const path of Object.keys(this.zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p))) {
      const xml = await this.read(path);
      this.zip.file(path, xml.replace(/<c:(numCache|strCache)>[\s\S]*?<\/c:\1>/g, ""));
    }

    return this.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  }
}

import path from 'node:path';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import type { FileKind } from '../../shared/types.js';
import { DATA_EXT, DRAFT_EXT, MAX_FILE_BYTES } from './config.js';
import { bad, tooLarge } from './errors.js';
import { MSG } from './messages.js';

export interface Upload { originalname: string; buffer: Buffer; size: number; }
export interface SheetInfo { sheet: string; columns: string[]; rowCount: number; }

// ファイル名はパスの区切りと .. を取り除いた名前だけを使う
export function safeName(name: string): string {
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  const base = /[\u0080-\uffff]/.test(name) && !/\uFFFD/.test(decoded) ? decoded : name;
  return path.basename(base.replace(/\\/g, '/')).replace(/\.\.+/g, '.').trim();
}

// BR-22 種類と大きさを確かめ、問題はまとめて返す
export function validate(kind: FileKind, files: Upload[]): void {
  const allowed = kind === 'draft' ? DRAFT_EXT : DATA_EXT;
  const wrong = files.filter((f) => !allowed.includes(path.extname(safeName(f.originalname)).toLowerCase()));
  if (wrong.length) throw bad(MSG.E11, wrong.map((f) => `${safeName(f.originalname)}: 種類が違います`));
  if (files.some((f) => f.size > MAX_FILE_BYTES)) throw tooLarge(MSG.E12);
  if (files.some((f) => f.size === 0)) throw bad(MSG.E13, ['空のファイルは置けません']);
}

function decodeCsv(buf: Buffer): string {
  const utf8 = new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, '');
  if (!utf8.includes('\uFFFD')) return utf8;
  return new TextDecoder('shift_jis').decode(buf);
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ('text' in v) return String(v.text);
    if ('result' in v) return String(v.result ?? '');
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
  }
  return String(v);
}

// 業務データのシート・列の名前・行の数を読む（1 行目を列の名前、2 行目からを行として数える）
export async function readSheets(name: string, buf: Buffer): Promise<SheetInfo[]> {
  try {
    if (name.toLowerCase().endsWith('.csv')) {
      const lines = decodeCsv(buf).split(/\r?\n/).filter((l) => l.trim() !== '');
      if (!lines.length) throw new Error('行がありません');
      return [{ sheet: name, columns: splitCsvLine(lines[0]), rowCount: lines.length - 1 }];
    }
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const sheets: SheetInfo[] = [];
    wb.eachSheet((ws) => {
      const header = ws.getRow(1);
      const columns: string[] = [];
      header.eachCell({ includeEmpty: false }, (c) => columns.push(cellText(c.value)));
      sheets.push({ sheet: ws.name, columns, rowCount: Math.max(ws.actualRowCount - 1, 0) });
    });
    if (!sheets.length) throw new Error('シートがありません');
    return sheets;
  } catch (e) {
    throw bad(MSG.E13, [`${name}: ${(e as Error).message}`]);
  }
}

// 業務データの中身を、AI に渡す文字にする（BR-24 企業が契約した AI サービスにだけ渡す）
export async function dataAsText(name: string, buf: Buffer): Promise<string> {
  if (name.toLowerCase().endsWith('.csv')) return decodeCsv(buf);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const parts: string[] = [];
  wb.eachSheet((ws) => {
    parts.push(`## シート ${ws.name}`);
    ws.eachRow((row) => {
      const vals = Array.isArray(row.values) ? row.values.slice(1).map((v) => cellText(v as ExcelJS.CellValue)) : [];
      parts.push(vals.join(','));
    });
  });
  return parts.join('\n');
}

export async function draftAsText(name: string, buf: Buffer): Promise<string> {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.md') return buf.toString('utf8');
  if (ext === '.docx') return (await mammoth.extractRawText({ buffer: buf })).value;
  if (ext === '.pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: buf });
    return (await parser.getText()).text;
  }
  return '';
}

export async function checkDraft(name: string, buf: Buffer): Promise<void> {
  const ext = path.extname(name).toLowerCase();
  try {
    if (ext === '.docx') await mammoth.extractRawText({ buffer: buf });
    if (ext === '.pdf' && buf.subarray(0, 4).toString() !== '%PDF') throw new Error('PDF の形ではありません');
  } catch (e) {
    throw bad(MSG.E13, [`${name}: ${(e as Error).message}`]);
  }
}

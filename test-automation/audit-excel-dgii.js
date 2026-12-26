const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx-js-style');

const DOWNLOADS_DIR = path.join(__dirname, 'downloads');

function auditDownloads(opts = {}) {
  const downloadsDir = opts.downloadsDir || DOWNLOADS_DIR;
  const strictCounts = Boolean(opts.strictCounts || process.argv.includes('--strict-counts'));

  if (!fs.existsSync(downloadsDir)) {
    throw new Error(`Downloads directory not found: ${downloadsDir}. Run "npm test" first to generate exports.`);
  }

  const files = fs.readdirSync(downloadsDir).sort();
  const xlsxFiles = files.filter((f) => f.toLowerCase().endsWith('.xlsx'));
  const txtFiles = files.filter((f) => f.toLowerCase().endsWith('.txt'));
  const pdfFiles = files.filter((f) => f.toLowerCase().endsWith('.pdf'));

  console.log(`\n============================================================`);
  console.log(`📊 STAGE 2: EXCEL, DGII TXT & PDF INTEGRITY AUDIT`);
  console.log(`============================================================`);
  console.log(`Inventory: ${xlsxFiles.length} XLSX | ${txtFiles.length} TXT | ${pdfFiles.length} PDF\n`);

  const issues = [];

  if (files.length === 0) {
    issues.push('Downloads directory is empty (0 files generated).');
  }
  if (strictCounts) {
    if (xlsxFiles.length < 10) issues.push(`Expected >= 10 XLSX files in strict mode, got ${xlsxFiles.length}`);
    if (txtFiles.length < 3) issues.push(`Expected >= 3 DGII TXT files in strict mode, got ${txtFiles.length}`);
    if (pdfFiles.length < 10) issues.push(`Expected >= 10 PDF files in strict mode, got ${pdfFiles.length}`);
  }

  // ------------------------------------------------------------
  // 1. EXCEL WORKBOOK AUDIT
  // ------------------------------------------------------------
  for (const fname of xlsxFiles) {
    const full = path.join(downloadsDir, fname);
    const stat = fs.statSync(full);
    const wb = XLSX.readFile(full, { cellStyles: true, cellFormula: true });
    const sheetReports = [];

    for (const sname of wb.SheetNames) {
      const ws = wb.Sheets[sname];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      const hasCols = Array.isArray(ws['!cols']) && ws['!cols'].length > 0;
      let formulaCount = 0;
      const badCells = [];
      let subSuffixLeak = false;
      let literalUsuarioData = false;
      let negativeInvoiceProfit = false;

      // Scan raw cells for formulas, NaN/undefined/[object Object], and | SUB: leaks
      for (const k of Object.keys(ws)) {
        if (k.startsWith('!')) continue;
        const cell = ws[k];
        if (cell.f) formulaCount++;
        const sv = cell.v === undefined || cell.v === null ? '' : String(cell.v);
        if (/\b(NaN|undefined|\[object Object\])\b/.test(sv)) {
          badCells.push(`${k}=${sv.slice(0, 40)}`);
        }
        if (/\|\s*SUB:/i.test(sv)) {
          subSuffixLeak = true;
        }
      }

      // Smart literal "Usuario" fallback check on DATA cells only (never flag column header "Usuario" or label cell A14="Usuario")
      const isSummarySheet = /resumen/i.test(sname) && (rows[0] || []).length <= 4;
      if (isSummarySheet) {
        for (let r = 0; r < rows.length; r++) {
          const kLabel = String(rows[r][0] || '').trim();
          const vCell = String(rows[r][1] || '').trim();
          if (kLabel === 'Usuario' && (vCell === 'Usuario' || vCell === '' || vCell === 'undefined')) {
            literalUsuarioData = true;
          }
        }
      } else {
        for (let r = 1; r < rows.length; r++) {
          const row = rows[r] || [];
          for (let c = 0; c < row.length; c++) {
            const val = String(row[c] === undefined || row[c] === null ? '' : row[c]).trim();
            if (val === 'Usuario') {
              literalUsuarioData = true;
            }
          }
        }
      }

      // Check Facturas sheet for inverted sales profit (empresa/local sale placed in Precio Compra with Precio Venta = 0)
      if (sname === 'Facturas' && rows.length > 1) {
        const headers = (rows[0] || []).map((h) => String(h).toLowerCase());
        const typeIdx = headers.indexOf('tipo');
        const buyIdx = headers.findIndex((h) => h.includes('precio compra'));
        const sellIdx = headers.findIndex((h) => h.includes('precio venta'));
        if (typeIdx >= 0 && buyIdx >= 0 && sellIdx >= 0) {
          for (let r = 1; r < rows.length; r++) {
            const row = rows[r];
            const tipo = String(row[typeIdx] || '').toLowerCase();
            if ((tipo === 'empresa' || tipo === 'local') && Number(row[buyIdx]) > 0 && Number(row[sellIdx]) === 0) {
              negativeInvoiceProfit = true;
            }
          }
        }
      }

      // Check Flujo_Caja never logs a Bitácora as income (bitácoras are purchase cost / egreso only until sold)
      let bitacoraLoggedAsIncome = false;
      if (sname === 'Flujo_Caja' && rows.length > 1) {
        for (let r = 1; r < rows.length; r++) {
          const row = rows[r] || [];
          const joined = row.map((v) => String(v || '')).join(' | ');
          if (/Bitácora Venta:/i.test(joined)) {
            bitacoraLoggedAsIncome = true;
          }
        }
      }

      sheetReports.push({
        sname,
        rows: rows.length,
        cols: (rows[0] || []).length,
        hasCols,
        formulaCount,
        badCellsCount: badCells.length,
        literalUsuarioData,
        subSuffixLeak,
        negativeInvoiceProfit,
        bitacoraLoggedAsIncome
      });

      if (badCells.length) issues.push(`XLSX ${fname} [${sname}]: bad cells ${badCells.slice(0, 5).join(', ')}`);
      if (literalUsuarioData) issues.push(`XLSX ${fname} [${sname}]: literal fallback "Usuario" in data cell`);
      if (subSuffixLeak) issues.push(`XLSX ${fname} [${sname}]: "| SUB:" metadata suffix leaked into Excel cell`);
      if (negativeInvoiceProfit) issues.push(`XLSX ${fname} [${sname}]: Factura (empresa/local) has Precio Compra > 0 & Precio Venta = 0 (inverted profit)`);
      if (bitacoraLoggedAsIncome) issues.push(`XLSX ${fname} [${sname}]: Bitácora logged as income ("Bitácora Venta:") before being sold`);
      if (!hasCols && /dgii/i.test(fname)) issues.push(`XLSX ${fname} [${sname}]: DGII Excel missing !cols column widths`);
    }

    console.log(`📗 ${fname} (${(stat.size / 1024).toFixed(1)} KB):`);
    for (const s of sheetReports) {
      console.log(
        `   - ${s.sname}: ${s.rows}x${s.cols} | formulas=${s.formulaCount} | colsStyled=${s.hasCols}` +
        `${s.literalUsuarioData ? ' | ❌FALLBACK_USUARIO' : ''}` +
        `${s.negativeInvoiceProfit ? ' | ❌INVERTED_PROFIT' : ''}` +
        `${s.subSuffixLeak ? ' | ❌SUB_LEAK' : ''}`
      );
    }
  }

  // ------------------------------------------------------------
  // 2. DGII 606 / 607 / 608 TXT AUDIT
  // ------------------------------------------------------------
  console.log('\n--- DGII TXT Audit ---');
  for (const fname of txtFiles) {
    const full = path.join(downloadsDir, fname);
    const content = fs.readFileSync(full, 'utf8');
    const lines = content.split(/\r?\n/).filter((l) => l.length > 0);
    const hasLiteralNone = lines.some((l) => l.includes('|None|'));
    const hasUndefined = lines.some((l) => /\b(undefined|NaN)\b/.test(l));
    const header = lines[0] || '';
    const validHeader = /^(606|607|608)\|/.test(header);

    console.log(
      `📄 ${fname}: ${lines.length} lines | header="${header.slice(0, 48)}"` +
      `${hasLiteralNone ? ' | ❌|None|' : ''}${hasUndefined ? ' | ❌NaN/undefined' : ''}`
    );

    if (lines.length === 0) issues.push(`TXT ${fname}: empty file`);
    if (!validHeader) issues.push(`TXT ${fname}: invalid DGII header "${header.slice(0, 40)}"`);
    if (hasLiteralNone) issues.push(`TXT ${fname}: contains literal "|None|" (must be empty string)`);
    if (hasUndefined) issues.push(`TXT ${fname}: contains undefined or NaN`);

    // 607 payment column check (cols 16..22 must not all be 0 when billed amount > 0)
    if (header.startsWith('607|') && lines.length > 1) {
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split('|');
        const billed = parseFloat(cols[6] || '0') || 0;
        const paySum = cols.slice(16, 23).reduce((acc, v) => acc + (parseFloat(v || '0') || 0), 0);
        if (billed > 0 && paySum <= 0) {
          issues.push(`TXT ${fname} line ${i + 1}: billed=${billed} but all 607 payment columns (17-23) are 0`);
        }
      }
    }

    // 608 cancelled NCF date check (8-digit YYYYMMDD, no hyphens)
    if (header.startsWith('608|') && lines.length > 1) {
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split('|');
        const dateCol = (cols[1] || '').trim();
        if (!/^\d{8}$/.test(dateCol)) {
          issues.push(`TXT ${fname} line ${i + 1}: 608 date "${dateCol}" is not 8-digit YYYYMMDD`);
        }
      }
    }
  }

  // ------------------------------------------------------------
  // 3. PDF STRUCTURAL & MULTI-PAGE AUDIT
  // ------------------------------------------------------------
  console.log('\n--- PDF Structural Audit ---');
  let multiPagePdfCount = 0;
  for (const fname of pdfFiles) {
    const full = path.join(downloadsDir, fname);
    const buf = fs.readFileSync(full);
    const header = buf.subarray(0, 5).toString('ascii');
    const ascii = buf.toString('latin1');
    const pages = (ascii.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
    const hasEof = ascii.includes('%%EOF');
    if (pages >= 2) multiPagePdfCount++;

    console.log(`📑 ${fname}: ${(buf.length / 1024).toFixed(1)} KB | pages=${pages} | eof=${hasEof}`);
    if (header !== '%PDF-') issues.push(`PDF ${fname}: invalid header "${header}"`);
    if (!hasEof) issues.push(`PDF ${fname}: missing %%EOF trailer`);
    if (buf.length < 1500) issues.push(`PDF ${fname}: suspiciously small (${buf.length} bytes)`);
    if (pages < 1) issues.push(`PDF ${fname}: 0 /Type /Page objects found`);
  }
  if (strictCounts && multiPagePdfCount < 4) {
    issues.push(`Expected >= 4 multi-page (>=2 pages) stress PDFs, got ${multiPagePdfCount}`);
  }

  console.log('\n--- Audit Summary ---');
  if (issues.length > 0) {
    issues.forEach((iss, i) => console.log(`❌ ${i + 1}. ${iss}`));
  } else {
    console.log(`✅ 0 defects found across ${xlsxFiles.length} XLSX, ${txtFiles.length} DGII TXT & ${pdfFiles.length} PDF (${multiPagePdfCount} multi-page).`);
  }

  return {
    ok: issues.length === 0,
    counts: { xlsx: xlsxFiles.length, txt: txtFiles.length, pdf: pdfFiles.length, multiPagePdfs: multiPagePdfCount },
    issues
  };
}

if (require.main === module) {
  try {
    const res = auditDownloads();
    if (!res.ok) process.exitCode = 1;
  } catch (err) {
    console.error('❌ Excel/DGII/PDF Audit failed:', err.message || err);
    process.exitCode = 1;
  }
}

module.exports = { auditDownloads };

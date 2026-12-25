const {
  CENTRAL_URL,
  VJS_URL,
  loginAccount,
  launchBrowser
} = require('./e2e-helpers');

async function runWsWhatsappAudit() {
  console.log(`\n============================================================`);
  console.log(`💬 STAGE 3: WHATSAPP PAYLOADS & SUPABASE REALTIME WS AUDIT`);
  console.log(`============================================================`);

  const browser = await launchBrowser();
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? '✅' : '❌'} [${name}] ${detail}`);
  };

  try {
    // 1. Reciminsa Central (:3000) — WhatsApp generation, getUsuarioNombre & Realtime WS channels
    const ctx1 = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page1 = await ctx1.newPage();
    const wsErrors1 = [];
    page1.on('pageerror', (e) => wsErrors1.push(e.message));

    await loginAccount(page1, CENTRAL_URL, 'central-ws');
    await page1.waitForFunction(() => {
      return typeof supabaseClient !== 'undefined' &&
        supabaseClient &&
        typeof supabaseClient.getChannels === 'function' &&
        supabaseClient.getChannels().length >= 1;
    }, null, { timeout: 6000 }).catch(() => {});
    await page1.waitForTimeout(800);

    const centralWs = await page1.evaluate(() => {
      const capturedUrls = [];
      const origOpen = window.open;
      const origExt = window.openExternalLink;
      window.open = (u) => { capturedUrls.push(u); return null; };
      window.openExternalLink = (u) => { capturedUrls.push(u); };

      const comp = (typeof getActiveCompanyProfileForPdf === 'function')
        ? getActiveCompanyProfileForPdf()
        : (typeof getSettings === 'function' ? getSettings() : {});
      const activeCompany = comp.companyName || 'RECIMINSA, SRL';

      const sampleFactura = {
        id: 'FAC-WS-TEST-01',
        type: 'empresa',
        typeName: 'Factura de Crédito Fiscal',
        ncf: 'B0100000199',
        date: '2026-12-25',
        company: 'Industria Verde SRL',
        payMethod: 'Transferencia',
        collaborator: 'Juan Pérez | SUB:2026-12-31',
        subtotal: 10000,
        taxRate: 18,
        taxAmount: 1800,
        total: 11800,
        items: [
          { desc: 'Cartón Corrugado OCC', qty: 500, uprice: 12, subtotal: 6000 },
          { desc: 'Plástico PET Cristal', qty: 200, uprice: 20, subtotal: 4000 }
        ]
      };
      const sampleBitacora = {
        id: 'BIT-WS-TEST-02',
        type: 'basica',
        date: '2026-12-25',
        client: 'Punto Recolección Norte',
        payMethod: 'Efectivo',
        collaborator: 'Carlos Chofer | SUB:2026-12-31',
        totalCompra: 4500,
        total: 4500,
        items: [
          { name: 'Aluminio Limpio', qty: 100, peso: 100, unit: 'kg', priceBuy: 45, totalCompra: 4500 }
        ]
      };

      const msgFactura = window.buildWhatsAppMessageForRecord(sampleFactura);
      const msgBitacora = window.buildWhatsAppMessageForRecord(sampleBitacora);

      const origHist = window.getAllHistoryItems;
      window.getAllHistoryItems = () => [sampleFactura, sampleBitacora];
      window.shareInvoiceViaWhatsApp('FAC-WS-TEST-01');
      window.shareInvoiceViaWhatsApp('BIT-WS-TEST-02');
      window.getAllHistoryItems = origHist;
      window.open = origOpen;
      window.openExternalLink = origExt;

      const channels = (typeof supabaseClient !== 'undefined' && supabaseClient && typeof supabaseClient.getChannels === 'function')
        ? supabaseClient.getChannels().map((c) => ({ topic: c.topic, state: c.state }))
        : [];
      const usuarioNombre = typeof getUsuarioNombre === 'function' ? getUsuarioNombre() : null;

      return { activeCompany, msgFactura, msgBitacora, capturedUrls, channels, usuarioNombre };
    });

    check(
      'WS-1.1 Central Factura WhatsApp includes company, NCF, items, ITBIS & clean colab',
      centralWs.msgFactura.includes(centralWs.activeCompany) &&
      centralWs.msgFactura.includes('B0100000199') &&
      centralWs.msgFactura.includes('Cartón Corrugado OCC') &&
      centralWs.msgFactura.includes('ITBIS (18%)') &&
      centralWs.msgFactura.includes('Juan Pérez') &&
      !centralWs.msgFactura.includes('| SUB:') &&
      !centralWs.msgFactura.includes('NaN') &&
      !centralWs.msgFactura.includes('undefined'),
      `company="${centralWs.activeCompany}", len=${centralWs.msgFactura.length}`
    );

    check(
      'WS-1.2 Central Bitacora WhatsApp says Bitacora de Recogida (NOT factura), peso kg & clean colab',
      centralWs.msgBitacora.includes('Bitácora de Recogida') &&
      !centralWs.msgBitacora.toLowerCase().includes('tu factura') &&
      centralWs.msgBitacora.includes('100.00 kg') &&
      centralWs.msgBitacora.includes('Carlos Chofer') &&
      !centralWs.msgBitacora.includes('| SUB:'),
      `len=${centralWs.msgBitacora.length}`
    );

    check(
      'WS-1.3 shareInvoiceViaWhatsApp generates valid encoded api.whatsapp.com URLs',
      centralWs.capturedUrls.length === 2 &&
      centralWs.capturedUrls.every((u) => u.startsWith('https://api.whatsapp.com/send?text=')),
      `urls=${centralWs.capturedUrls.length}`
    );

    check(
      'WS-1.4 Central Supabase Realtime WebSocket channels active & 0 page errors',
      centralWs.channels.length >= 1 && wsErrors1.length === 0,
      JSON.stringify(centralWs.channels)
    );

    check(
      'WS-1.5 Excel getUsuarioNombre() reads live recim_session instead of literal Usuario',
      Boolean(centralWs.usuarioNombre && centralWs.usuarioNombre !== 'Usuario' && !centralWs.usuarioNombre.includes('| SUB:')),
      `usuarioNombre="${centralWs.usuarioNombre}"`
    );

    await ctx1.close();

    // 2. Reciminsa Ops (:3040) — WhatsApp Bitacora & Realtime WS channels
    const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page2 = await ctx2.newPage();
    const wsErrors2 = [];
    page2.on('pageerror', (e) => wsErrors2.push(e.message));

    await loginAccount(page2, VJS_URL, 'ops-ws');
    await page2.waitForFunction(() => {
      return typeof supabaseClient !== 'undefined' &&
        supabaseClient &&
        typeof supabaseClient.getChannels === 'function' &&
        supabaseClient.getChannels().length >= 1;
    }, null, { timeout: 6000 }).catch(() => {});
    await page2.waitForTimeout(800);

    const opsWs = await page2.evaluate(() => {
      const sampleBit = {
        id: 'BIT-OPS-WS-99',
        type: 'basica',
        date: '2026-12-25',
        client: 'Centro Acopio Sur',
        collaborator: 'Pedro Ops | SUB:2027-01-01',
        totalCompra: 8250,
        items: [{ name: 'Cobre Primera', qty: 30, peso: 30, unit: 'kg', priceBuy: 275, totalCompra: 8250 }]
      };
      const msg = window.buildWhatsAppMessageForRecord(sampleBit);
      const channels = (typeof supabaseClient !== 'undefined' && supabaseClient && typeof supabaseClient.getChannels === 'function')
        ? supabaseClient.getChannels().map((c) => ({ topic: c.topic, state: c.state }))
        : [];
      return { msg, channels };
    });

    check(
      'WS-2.1 Ops Bitacora WhatsApp formatted accurately without factura text or | SUB:',
      opsWs.msg.includes('Bitácora de Recogida') &&
      !opsWs.msg.toLowerCase().includes('tu factura') &&
      opsWs.msg.includes('30.00 kg') &&
      opsWs.msg.includes('Pedro Ops') &&
      !opsWs.msg.includes('| SUB:'),
      `len=${opsWs.msg.length}`
    );

    check(
      'WS-2.2 Ops Supabase Realtime WebSocket channels active & 0 page errors',
      opsWs.channels.length >= 1 && wsErrors2.length === 0,
      JSON.stringify(opsWs.channels)
    );
    await ctx2.close();

    // 3. Reciminsa Field (:3040/field/) — Confirm ZERO Supabase WebSockets (strict isolation)
    const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page3 = await ctx3.newPage();
    const fieldWsUrls = [];
    page3.on('websocket', (ws) => fieldWsUrls.push(ws.url()));
    await page3.goto(`${VJS_URL}/field/`, { waitUntil: 'networkidle', timeout: 30000 });
    await page3.waitForTimeout(1000);

    check(
      'WS-3.1 Reciminsa Field opens ZERO Supabase WebSockets (strict isolation)',
      fieldWsUrls.filter((u) => /supabase/i.test(u)).length === 0,
      `wsUrls=${JSON.stringify(fieldWsUrls)}`
    );
    await ctx3.close();

    const failed = results.filter((r) => !r.ok);
    console.log(`\nWS/WHATSAPP AUDIT SUMMARY: ${results.length - failed.length}/${results.length} PASSED`);
    return { ok: failed.length === 0, passed: results.length - failed.length, total: results.length, failed };
  } finally {
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  runWsWhatsappAudit()
    .then((res) => { if (!res.ok) process.exitCode = 1; })
    .catch((err) => {
      console.error('❌ WS/WhatsApp Audit failed:', err);
      process.exitCode = 1;
    });
}

module.exports = { runWsWhatsappAudit };

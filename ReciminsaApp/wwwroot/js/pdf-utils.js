/* =========================================================================
   PDF-UTILS.JS – Generación de PDF Global Mejorado (Versión Premium)
   Soporta Formato Corporativo (Carta) y Formato Ticket (POS 80mm)
   ========================================================================= */

function safeFormatMoney(amount) {
    if (typeof formatMoney === 'function') {
        return formatMoney(amount);
    }
    const num = parseFloat(amount) || 0;
    return 'RD$ ' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function base64ToBlob(base64, mimeType = 'application/pdf') {
    const byteCharacters = atob(base64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    return new Blob([byteArray], { type: mimeType });
}

function numeroALetras(num) {
    const currencyName = 'PESOS';
    const centavosName = 'DOP';

    const unidades = ['UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
    const decenas = ['DIEZ', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
    const especiales = {
        10: 'DIEZ', 11: 'ONCE', 12: 'DOCE', 13: 'TRECE', 14: 'CATORCE', 15: 'QUINCE',
        16: 'DIECISEIS', 17: 'DIECISIETE', 18: 'DIECIOCHO', 19: 'DIECINUEVE',
        20: 'VEINTE', 21: 'VEINTIÚN', 22: 'VEINTIDÓS', 23: 'VEINTITRÉS', 24: 'VEINTICUATRO',
        25: 'VEINTICINCO', 26: 'VEINTISÉIS', 27: 'VEINTISIETE', 28: 'VEINTIOCHO', 29: 'VEINTINUEVE'
    };
    const centenas = ['CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];
    
    function convCentena(n) {
        if (n === 0) return '';
        if (n === 100) return 'CIEN';
        const c = Math.floor(n / 100);
        const rest = n % 100;
        let s = '';
        if (c > 0) s += centenas[c - 1] + ' ';
        if (rest > 0) {
            if (rest < 10) {
                s += unidades[rest - 1];
            } else if (especiales[rest]) {
                s += especiales[rest];
            } else {
                const d = Math.floor(rest / 10);
                const u = rest % 10;
                s += decenas[d - 1];
                if (u > 0) s += ' Y ' + unidades[u - 1];
            }
        }
        return s.trim();
    }

    function convEntero(n) {
        if (n === 0) return '';
        if (n < 1000) return convCentena(n);
        if (n < 1000000) {
            const miles = Math.floor(n / 1000);
            const resto = n % 1000;
            const strMiles = miles === 1 ? 'MIL' : convCentena(miles) + ' MIL';
            const strResto = convCentena(resto);
            return (strMiles + ' ' + strResto).trim();
        }
        if (n < 1000000000000) {
            const millones = Math.floor(n / 1000000);
            const resto = n % 1000000;
            const strMillones = millones === 1 ? 'UN MILLÓN' : convEntero(millones) + ' MILLONES';
            const strResto = convEntero(resto);
            return (strMillones + ' ' + strResto).trim();
        }
        return 'MONTO MUY GRANDE';
    }

    if (num === 0) return `CERO ${currencyName}`;
    
    const entero = Math.floor(num);
    const centavos = Math.round((num - entero) * 100);
    
    const letras = convEntero(entero);
    const dePrefix = (entero >= 1000000 && entero % 1000000 === 0) ? 'DE ' : '';
    const centavosStr = String(centavos).padStart(2, '0');
    return `SON: ${letras.trim()} ${dePrefix}${currencyName} CON ${centavosStr}/100 ${centavosName}`;
}

// Obtener constructor jsPDF dinámicamente
function getJsPDFConstructor() {
    if (typeof window.html2pdf !== 'undefined' && typeof window.html2pdf.jsPDF === 'function') {
        return window.html2pdf.jsPDF;
    } else if (typeof window.jspdf !== 'undefined' && typeof window.jspdf.jsPDF === 'function') {
        return window.jspdf.jsPDF;
    } else if (typeof window.jsPDF === 'function') {
        return window.jsPDF;
    } else if (typeof jsPDF === 'function') {
        return jsPDF;
    }
    return null;
}

function getImageDimensions(base64Str) {
    return new Promise((resolve) => {
        let settled = false;
        const done = (dims) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(dims);
        };
        const timer = setTimeout(() => done({ width: 0, height: 0 }), 1500);
        const img = new Image();
        img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => done({ width: 0, height: 0 });
        img.src = base64Str;
    });
}

// Fuente única y oficial de identidad corporativa para TODOS los PDFs (Facturas, Cotizaciones, Conduces, NC, ND, Finanzas)
function getActiveCompanyProfileForPdf() {
    let settings = {};
    let shared = {};
    try {
        if (typeof getSettings === 'function') {
            settings = getSettings() || {};
        } else {
            const key = typeof userKey === 'function' ? userKey('recim_settings') : 'recim_settings';
            settings = JSON.parse(localStorage.getItem(key) || localStorage.getItem('recim_settings') || '{}');
        }
    } catch (_) {}
    try {
        const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
        shared = JSON.parse(localStorage.getItem(sharedKey) || localStorage.getItem('recim_company_shared_settings') || '{}');
    } catch (_) {}

    const pick = (...vals) => {
        for (const v of vals) {
            if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
        }
        return '';
    };

    return {
        companyName: pick(shared.companyName, settings.companyName, 'RECIMINSA, SRL'),
        companyRNC: pick(shared.companyRNC, shared.rnc, settings.companyRNC, settings.rnc, '133250233'),
        companyTel: pick(shared.companyPhone, shared.phone, settings.companyPhone, settings.userPhone, '+1 (849) 585-0386'),
        companyEmail: pick(shared.companyEmail, shared.email, settings.companyEmail, settings.userEmail, 'contacto@reciminsa.com'),
        companyAddr: pick(shared.companyAddress, shared.address, settings.companyAddress, 'Santo Domingo, República Dominicana'),
        companySlogan: pick(shared.companySlogan, settings.companySlogan, 'Un respiro al planeta, un residuo a la vez.'),
        companyLogo: pick(
            shared.companyLogo,
            shared.logo,
            settings.companyLogo,
            (typeof getCachedCompanyLogo === 'function' ? getCachedCompanyLogo() : ''),
            window.RECIMINSA_OFFICIAL_LOGO,
            window.DEFAULT_APP_LOGO
        )
    };
}
window.getActiveCompanyProfileForPdf = getActiveCompanyProfileForPdf;

// Calcular altura dinámica de ticket en milímetros
function calculateTicketHeight(invoice, jsPDFConstructor, logoHeight = 0) {
    let height = 5; // Margen superior
    const profile = getActiveCompanyProfileForPdf();
    const companyName = profile.companyName;
    const companyEmail = profile.companyEmail;
    const companyAddr = profile.companyAddr;
    const docMeasure = new jsPDFConstructor({ orientation: 'portrait', unit: 'mm', format: [80, 200] });

    if (logoHeight > 0) {
        height += logoHeight + 3;
    }
    docMeasure.setFont('Helvetica', 'bold');
    docMeasure.setFontSize(9.5);
    const nameLines = docMeasure.splitTextToSize(String(companyName || 'RECIMINSA, SRL'), 74);
    height += nameLines.length * 4 + 2;

    // Altura para información del emisor
    height += 7.5; // RNC + Tel
    if (companyEmail) height += 3.8;
    if (companyAddr) {
        docMeasure.setFont('Helvetica', 'normal');
        docMeasure.setFontSize(7.5);
        const splitAddr = docMeasure.splitTextToSize(companyAddr, 74);
        height += splitAddr.length * 3.5;
    }
    height += 4; // Separador
    
    // Título y metadatos
    height += 16; 
    if (invoice.ncf) {
        height += 3.5;
    }
    
    // Cliente y datos de pago
    height += 8;
    height += 4; // Separador
    
    // Encabezado de tabla
    height += 6.5;
    
    // Items (con wrapping de descripción)
    const docTemp = new jsPDFConstructor({ orientation: 'portrait', unit: 'mm', format: [80, 200] });
    docTemp.setFont('Helvetica', 'normal');
    docTemp.setFontSize(7.5);
    
    const items = invoice.items || [];
    items.forEach(item => {
        const desc = String(item.desc || item.name || '--');
        const splitDesc = docTemp.splitTextToSize(desc, 31); // 31mm para evitar colisión con Precio (x=60)
        const lines = splitDesc.length;
        height += Math.max(lines - 1, 0) * 3.5 + 4.5; 
    });
    
    height += 4; // Separador de totales
    
    // Totales
    let totalLines = 1; // Subtotal
    if (invoice.taxRate > 0 || invoice.ncfType === 'B14') totalLines++; // ITBIS
    if (invoice.iscAmount > 0) totalLines++;
    if (invoice.retIsrAmount > 0) totalLines++;
    if (invoice.retItbisAmount > 0) totalLines++;
    totalLines++; // Fila de Total a Pagar
    
    height += totalLines * 4;
    
    // Notas
    if (invoice.notes) {
        const splitNotes = docTemp.splitTextToSize(`Notas: ${invoice.notes}`, 74);
        height += splitNotes.length * 3.5 + 4;
    }
    
    // Pie de página (margen inferior generoso para evitar recorte en 80mm)
    height += 5; // Separador final
    height += 4; // Slogan ("un respiro al planeta...")
    height += 18; // Crédito app + margen inferior 14mm+
    
    return height;
}

function generateInvoicePDF(invoice, format = null) {
    if (!invoice) return;

    let determinedFormat = format;
    if (!determinedFormat) {
        if (invoice.type === 'basica') {
            determinedFormat = 'ticket'; // La factura básica es en realidad consumidor final B02
        } else if (invoice.ncfType === 'B01' || invoice.ncfType === 'B14' || invoice.ncfType === 'B15') {
            determinedFormat = 'letter';
        } else {
            // NCF B02 o Sin Comprobante van a formato Ticket
            determinedFormat = 'ticket';
        }
    }

    proceedWithPDF(invoice, determinedFormat);
}

async function proceedWithPDF(invoice, format) {
    // Normalizar factura básica de forma segura sin mutar el original (NCF opcional)
    if (invoice.type === 'basica') {
        invoice = {
            ...invoice,
            ncfType: invoice.ncfType || '',
            ncf: invoice.ncf || '',
            taxRate: (invoice.taxRate === undefined || invoice.taxRate === null || invoice.taxRate === 0) ? 18 : invoice.taxRate
        };
    }

    const jsPDFConstructor = getJsPDFConstructor();

    if (!jsPDFConstructor) {
        console.error('jsPDF NOT FOUND! Window state: ' + JSON.stringify({
            jspdf: typeof window.jspdf,
            jsPDF: typeof window.jsPDF,
            html2pdf: typeof window.html2pdf,
            html2pdf_jsPDF: window.html2pdf ? typeof window.html2pdf.jsPDF : 'undefined'
        }));
        if (typeof showToast === 'function') {
            showToast('Error: jsPDF no está cargado (ver consola)', 'error');
        }
        return;
    }

    // Configuración corporativa unificada (Registro de Empresa compartido para todos los usuarios)
    const {
        companyName,
        companyAddr,
        companyLogo,
        companyRNC,
        companyTel,
        companyEmail
    } = getActiveCompanyProfileForPdf();

    // Datos de factura
    const invoiceNum = String(invoice.id || '--');
    let emissionDate = String(invoice.date || new Date().toISOString().split('T')[0]);
    const parts = emissionDate.split('-');
    const emisionFmt = parts.length === 3 ? (parts[2] + '/' + parts[1] + '/' + parts[0]) : emissionDate;

    const clientName = String(invoice.company || invoice.client || 'CONSUMIDOR FINAL');
    const clientRNC  = String(invoice.nit     || '--');
    const clientAddr = String(invoice.address || '--');
    const clientContact = String(invoice.contact || '--');

    const items    = invoice.items || [];
    const taxRate  = parseFloat(invoice.taxRate) || 0;

    const isBasica = format === 'basica';
    const isLetter = format === 'letter' || isBasica;
    const isTicket = format === 'ticket';

    // Calculate logo dimensions if logo exists
    let computedLogoWidth = 0;
    let computedLogoHeight = 0;
    let logoFormat = 'PNG';
    if (companyLogo && (companyLogo.startsWith('data:image/') || companyLogo.includes('base64'))) {
        if (companyLogo.includes('image/jpeg') || companyLogo.includes('image/jpg')) {
            logoFormat = 'JPEG';
        }
        try {
            const dims = await getImageDimensions(companyLogo);
            if (dims.width > 0 && dims.height > 0) {
                const aspectRatio = dims.width / dims.height;
                if (isTicket) {
                    computedLogoWidth = 22;
                    computedLogoHeight = computedLogoWidth / aspectRatio;
                    if (computedLogoHeight > 22) {
                        computedLogoHeight = 22;
                        computedLogoWidth = computedLogoHeight * aspectRatio;
                    }
                } else {
                    computedLogoWidth = 35;
                    computedLogoHeight = computedLogoWidth / aspectRatio;
                    if (computedLogoHeight > 18) {
                        computedLogoHeight = 18;
                        computedLogoWidth = computedLogoHeight * aspectRatio;
                    }
                }
            }
        } catch (e) {
            console.error("Error calculating logo dimensions:", e);
        }
    }

    let doc;
    if (isTicket) {
        // === FORMATO TICKET (POS 80mm) ===
        const pageHeight = calculateTicketHeight(invoice, jsPDFConstructor, computedLogoHeight);
        doc = new jsPDFConstructor({
            orientation: 'portrait',
            unit: 'mm',
            format: [80, pageHeight]
        });

        let y = 5;

        // Logo centrado + Nombre oficial de la empresa SIEMPRE visible
        if (computedLogoHeight > 0) {
            try {
                const logoX = (80 - computedLogoWidth) / 2;
                doc.addImage(companyLogo, logoFormat, logoX, y, computedLogoWidth, computedLogoHeight);
                y += computedLogoHeight + 3;
            } catch (e) {
                console.error("Error drawing logo in ticket:", e);
            }
        }
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        const ticketCompLines = doc.splitTextToSize(String(companyName), 74);
        ticketCompLines.forEach(line => {
            doc.text(line, 40, y + 3, { align: 'center' });
            y += 4;
        });
        y += 2;

        // Datos del emisor centrados
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(30, 41, 59);
        doc.text(`RNC: ${companyRNC}`, 40, y, { align: 'center' });
        y += 3.5;
        doc.text(`Tel: ${companyTel}`, 40, y, { align: 'center' });
        y += 3.5;

        if (companyEmail) {
            doc.text(`Email: ${companyEmail}`, 40, y, { align: 'center' });
            y += 3.5;
        }
        
        if (companyAddr) {
            const addrLines = doc.splitTextToSize(companyAddr, 74);
            addrLines.forEach(l => {
                doc.text(l, 40, y, { align: 'center' });
                y += 3.5;
            });
        }

        // Separador punteado
        y += 1;
        doc.setLineWidth(0.15);
        doc.setDrawColor(150, 150, 150);
        doc.setLineDashPattern([1, 1], 0);
        doc.line(2, y, 78, y);
        doc.setLineDashPattern([], 0); // reset
        y += 4;

        // Título del documento destacado
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8.5);
        
        let ticketTitle = "RECIBO INTERNO";
        if (invoice.ncfType === 'B02') {
            ticketTitle = "FACTURA DE CONSUMIDOR FINAL";
        } else if (invoice.ncfType === 'B01') {
            ticketTitle = "FACTURA DE CRÉDITO FISCAL";
        } else if (invoice.ncfType === 'B14') {
            ticketTitle = "REGIMEN ESPECIAL";
        } else if (invoice.ncfType === 'B15') {
            ticketTitle = "GUBERNAMENTAL";
        } else if (invoice.notes && invoice.notes.toUpperCase().includes("COTIZACION")) {
            ticketTitle = "COTIZACIÓN";
        } else if (invoice.typeName) {
            if (invoice.typeName.toLowerCase() === 'empresarial') {
                ticketTitle = "FACTURA DE CRÉDITO FISCAL";
            } else {
                ticketTitle = invoice.typeName.toUpperCase();
            }
        }
        doc.text(ticketTitle, 40, y, { align: 'center' });
        y += 4.5;

        // Metadatos
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.text(`Factura: ${invoiceNum.replace('RICI ', '')}`, 2, y);
        doc.text(`Fecha: ${emisionFmt}`, 78, y, { align: 'right' });
        y += 3.5;

        if (invoice.ncf) {
            doc.setFont('Helvetica', 'bold');
            doc.text(`NCF: ${invoice.ncf}`, 2, y);
            doc.setFont('Helvetica', 'normal');
            doc.text("Vence: 31/12/2027", 78, y, { align: 'right' });
            y += 3.5;
        }

        // Cliente
        const displayClient = (clientName && clientName !== '--') ? clientName : "Cliente al Contado";
        doc.text(`Cliente: ${displayClient}`, 2, y);
        y += 3.5;

        const payDisplay = invoice.payMethod || invoice.paymentMethod || 'Efectivo';
        const cleanTicketColab = invoice.collaborator
            ? String(invoice.collaborator).replace(/\s*\|\s*(?:SUB|EXP|PLAN|ROLE):.*$/i, '').trim()
            : '';
        doc.text(`Pago: ${payDisplay}`, 2, y);
        if (cleanTicketColab) {
            const colabFit = doc.splitTextToSize(`Colab: ${cleanTicketColab}`, 42);
            doc.text(colabFit[0] || '', 78, y, { align: 'right' });
        }
        y += 4;

        // Separador punteado
        doc.setLineDashPattern([1, 1], 0);
        doc.line(2, y, 78, y);
        doc.setLineDashPattern([], 0);
        y += 3.5;

        // Cabecera tabla
        doc.setFont('Helvetica', 'bold');
        doc.text("Cant", 2, y);
        doc.text("Descripción", 11, y);
        doc.text("Precio", 60, y, { align: 'right' });
        doc.text("Importe", 78, y, { align: 'right' });
        y += 2.5;

        doc.setLineWidth(0.1);
        doc.line(2, y, 78, y);
        y += 4;

        // Ítems
        doc.setFont('Helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        
        let subtotal = 0;
        let totalITBIS = 0;

        items.forEach((item) => {
            const qty = parseFloat(item.qty) || 0;
            const uprice = parseFloat(item.uprice || item.priceSell || item.price || 0) || 0;
            const valor = qty * uprice;
            
            subtotal += valor;
            
            // ITBIS
            let itemTax = 0;
            if (invoice.ncfType !== 'B14') {
                itemTax = valor * (taxRate / 100);
            }
            totalITBIS += itemTax;

            let desc = String(item.desc || item.name || '--');
            const splitDesc = doc.splitTextToSize(desc, 31); // 31mm de ancho (x=11..42mm) para separación clara de Precio (x=60mm)

            // Primera línea
            doc.text(String(qty), 2, y);
            doc.text(splitDesc[0], 11, y);
            doc.text(safeFormatMoney(uprice).replace('RD$', '').trim(), 60, y, { align: 'right' });
            doc.text(safeFormatMoney(valor).replace('RD$', '').trim(), 78, y, { align: 'right' });
            
            // Líneas adicionales si el texto es largo
            if (splitDesc.length > 1) {
                for (let i = 1; i < splitDesc.length; i++) {
                    y += 3.5;
                    doc.text(splitDesc[i], 11, y);
                }
            }
            y += 4.5;
        });

        // Separador antes de totales
        y -= 1;
        doc.setLineWidth(0.1);
        doc.line(2, y, 78, y);
        y += 4.5;

        // Totales (etiquetas a la izquierda x=3, montos a la derecha x=77 para evitar colisiones)
        doc.setFont('Helvetica', 'normal');
        doc.text("Sub-Total:", 3, y);
        doc.text(safeFormatMoney(subtotal), 77, y, { align: 'right' });
        y += 4;

        // ITBIS desglosado
        if (invoice.ncfType === 'B14') {
            doc.text("ITBIS (0%):", 3, y);
            doc.text("RD$ 0.00", 77, y, { align: 'right' });
            y += 4;
        } else if (taxRate > 0) {
            doc.text(`ITBIS (${taxRate}%):`, 3, y);
            doc.text(safeFormatMoney(totalITBIS), 77, y, { align: 'right' });
            y += 4;
        }

        // ISC
        if (invoice.iscAmount > 0) {
            doc.text(`ISC (${invoice.iscRate}%):`, 3, y);
            doc.text(`+${safeFormatMoney(invoice.iscAmount)}`, 77, y, { align: 'right' });
            y += 4;
        }

        // Retenciones
        if (invoice.retIsrAmount > 0 && invoice.ncfType !== 'B14') {
            doc.text(`Ret. ISR (${invoice.retIsrRate}%):`, 3, y);
            doc.text(`-${safeFormatMoney(invoice.retIsrAmount)}`, 77, y, { align: 'right' });
            y += 4;
        }
        if (invoice.retItbisAmount > 0 && invoice.ncfType !== 'B14') {
            doc.text(`Ret. ITBIS (${invoice.retItbisRate}%):`, 3, y);
            doc.text(`-${safeFormatMoney(invoice.retItbisAmount)}`, 77, y, { align: 'right' });
            y += 4;
        }

        // Total Neto a Pagar
        const total = subtotal + (invoice.iscAmount || 0) + totalITBIS - (invoice.retIsrAmount || 0) - (invoice.retItbisAmount || 0);
        doc.setFont('Helvetica', 'bold');
        doc.text("Total a Pagar:", 3, y);
        doc.text(safeFormatMoney(total), 77, y, { align: 'right' });
        y += 6;

        // Notas
        if (invoice.notes) {
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(7);
            doc.setTextColor(100, 116, 139);
            const notesLines = doc.splitTextToSize(`Notas: ${invoice.notes}`, 74);
            notesLines.forEach(l => {
                doc.text(l, 2, y);
                y += 3.2;
            });
            y += 2;
        }

        // Pie de página de ticket
        y += 1;
        doc.setLineWidth(0.1);
        doc.setLineDashPattern([1, 1], 0);
        doc.line(2, y, 78, y);
        doc.setLineDashPattern([], 0);
        y += 4;

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.0);
        doc.setTextColor(30, 41, 59);
        doc.text("un respiro al planeta, un residuo a la vez", 40, y, { align: 'center' });
        y += 4;

        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(5.5);
        doc.setTextColor(140, 140, 140);
        doc.text("hecho con reciminsaapp: un respiro al planeta, un residuo a la vez", 40, y, { align: 'center' });

    } else {
        // === FORMATO CORPORATIVO (CARTA / LETTER) ===
        doc = new jsPDFConstructor({
            orientation: 'portrait',
            unit: 'mm',
            format: 'letter'
        });

        const accentColor = isBasica ? [59, 130, 246] : [22, 163, 74]; // Azul para Básica, Verde Reciminsa para Ventas NCF
        let y = 15;

        // 1. Cabecera - Logo proporcional + Nombre y Datos Emisor SIEMPRE visibles
        let issuerX = 15;
        let logoBottomY = y;
        if (companyLogo && (companyLogo.startsWith('data:image/') || companyLogo.includes('base64'))) {
            try {
                const maxLogoW = 20;
                const maxLogoH = 18;
                let drawW = computedLogoWidth || maxLogoW;
                let drawH = computedLogoHeight || maxLogoH;
                const ratio = Math.min(maxLogoW / Math.max(drawW, 1), maxLogoH / Math.max(drawH, 1), 1);
                drawW = +(drawW * ratio).toFixed(2);
                drawH = +(drawH * ratio).toFixed(2);
                doc.addImage(companyLogo, logoFormat, 15, y, drawW, drawH);
                issuerX = Math.max(36, 15 + drawW + 3.5);
                logoBottomY = y + drawH;
            } catch (e) {
                console.error("Error drawing logo in letter PDF:", e);
            }
        }

        const issuerMaxW = Math.max(55, 121 - issuerX);
        let emisorTextY = y + 4.5;
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(accentColor[0], accentColor[1], accentColor[2]);
        const compNameLines = doc.splitTextToSize(String(companyName), issuerMaxW);
        compNameLines.forEach(line => {
            doc.text(line, issuerX, emisorTextY);
            emisorTextY += 4.6;
        });

        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(71, 85, 105);
        emisorTextY += 0.4;
        doc.text(`RNC: ${companyRNC}`, issuerX, emisorTextY);
        emisorTextY += 3.8;
        doc.text(`Tel: ${companyTel}`, issuerX, emisorTextY);
        emisorTextY += 3.8;

        if (companyEmail) {
            const emailLines = doc.splitTextToSize(`Email: ${companyEmail}`, issuerMaxW);
            emailLines.forEach(l => {
                doc.text(l, issuerX, emisorTextY);
                emisorTextY += 3.8;
            });
        }

        if (companyAddr) {
            const addrLines = doc.splitTextToSize(companyAddr, issuerMaxW);
            addrLines.forEach(l => {
                doc.text(l, issuerX, emisorTextY);
                emisorTextY += 3.8;
            });
        }
        const headerBottomY = Math.max(logoBottomY, emisorTextY, y + 36);

        // Bloque del Comprobante (Ficha Derecha Destacada)
        let blockTitle = "FACTURA DE CRÉDITO FISCAL";
        if (isBasica) {
            blockTitle = "FACTURA BÁSICA";
        } else if (invoice.ncfType === 'B01') {
            blockTitle = "FACTURA DE CRÉDITO FISCAL";
        } else if (invoice.ncfType === 'B14') {
            blockTitle = "FACTURA DE RÉGIMEN ESPECIAL";
        } else if (invoice.ncfType === 'B15') {
            blockTitle = "FACTURA GUBERNAMENTAL";
        } else if (invoice.ncfType === 'B02') {
            blockTitle = "FACTURA DE CONSUMIDOR FINAL";
        } else if (invoice.typeName) {
            if (invoice.typeName.toLowerCase() === 'empresarial') {
                blockTitle = "FACTURA DE CRÉDITO FISCAL";
            } else {
                blockTitle = invoice.typeName.toUpperCase();
            }
        }

        // Tarjeta para metadatos del NCF
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(125, y, 75.9, 36, 1.5, 1.5, 'FD');

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(accentColor[0], accentColor[1], accentColor[2]);
        doc.text(blockTitle, 162.95, y + 5, { align: 'center' });

        // Divider interno en tarjeta
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.line(125, y + 8, 200.9, y + 8);

        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);

        let dataY = y + 13;
        doc.setFont('Helvetica', 'bold');
        doc.text(`Factura No:`, 128, dataY);
        doc.setFont('Helvetica', 'normal');
        doc.text(invoiceNum.replace('RICI ', ''), 155, dataY);
        dataY += 4.2;

        if (invoice.ncf) {
            doc.setFont('Helvetica', 'bold');
            doc.text(`NCF:`, 128, dataY);
            doc.text(invoice.ncf, 155, dataY);
            dataY += 4.2;

            doc.setFont('Helvetica', 'bold');
            doc.text(`Vence:`, 128, dataY);
            doc.setFont('Helvetica', 'normal');
            doc.text("31/12/2027", 155, dataY);
            dataY += 4.2;
        }

        doc.setFont('Helvetica', 'bold');
        doc.text(`Fecha:`, 128, dataY);
        doc.setFont('Helvetica', 'normal');
        doc.text(emisionFmt, 155, dataY);
        dataY += 4.2;
        
        doc.text(`Ciudad:`, 128, dataY);
        doc.text("Santo Domingo, R.D.", 155, dataY);

        // 2. Sección del Cliente (Aislado y Limpio, sin colisión con cabecera dinámica)
        y = Math.max(56, headerBottomY + 4);
        doc.setFillColor(250, 250, 250);
        doc.setDrawColor(230, 230, 230);
        doc.setLineWidth(0.25);
        doc.roundedRect(15, y, 185.9, 25, 1, 1, 'FD');

        // Borde verde/azul acentuado izquierdo
        doc.setFillColor(accentColor[0], accentColor[1], accentColor[2]);
        doc.rect(15, y, 1.5, 25, 'F');

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        
        let clientLabel = "FACTURAR A";
        if (isBasica) {
            clientLabel = "PROVEEDOR / CLIENTE";
        } else if (invoice.ncfType === 'B15') {
            clientLabel = "INSTITUCIÓN DEL ESTADO";
        } else if (invoice.ncfType === 'B02') {
            clientLabel = "DATOS DEL CLIENTE";
        }
        doc.text(clientLabel, 19, y + 4.5);

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(15, 23, 42);
        const clientNameFit = doc.splitTextToSize(clientName, 178);
        doc.text(clientNameFit[0] || clientName, 19, y + 9.5);

        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(71, 85, 105);

        // Grid de datos del cliente
        doc.text(`RNC/Cédula: ${clientRNC}`, 19, y + 14.5);
        const contactFit = doc.splitTextToSize(`Contacto: ${clientContact}`, 90);
        doc.text(contactFit[0] || '', 19, y + 19.5);

        const addrFit = doc.splitTextToSize(`Dirección: ${clientAddr}`, 82);
        doc.text(addrFit[0] || '', 115, y + 14.5);
        const letterPay = invoice.payMethod || invoice.paymentMethod || 'Efectivo';
        const cleanColab = invoice.collaborator ? String(invoice.collaborator).replace(/\s*\|\s*(?:SUB|EXP|PLAN|ROLE):.*$/i, '').trim() : '';
        const letterColab = cleanColab ? `  |  Vendedor: ${cleanColab}` : '';
        const payFit = doc.splitTextToSize(`Pago: ${letterPay}${letterColab}`, 82);
        doc.text(payFit[0] || '', 115, y + 19.5);

        // 3. Tabla de Artículos
        y = 88;
        doc.setFillColor(accentColor[0], accentColor[1], accentColor[2]);
        doc.rect(15, y, 185.9, 7.5, 'F');

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(255, 255, 255);
        
        if (isBasica) {
            doc.text("Descripción", 17, y + 5);
            doc.text("Cantidad", 115, y + 5);
            doc.text("P. Unitario", 150, y + 5);
            doc.text("Total", 199, y + 5, { align: 'right' });
        } else {
            doc.text("Cant", 17, y + 5);
            doc.text("Descripción del Producto / Servicio", 35, y + 5);
            doc.text("Precio Unitario", 155, y + 5, { align: 'right' });
            doc.text("Importe", 199, y + 5, { align: 'right' });
        }

        y += 7.5;

        let subtotal = 0;
        let totalITBIS = 0;

        // Paginación corporativa
        const checkPageBreakLetter = (lineHeight) => {
            if (y + lineHeight > 240) {
                doc.addPage();
                
                // Dibujar cabecera de tabla de nuevo en la siguiente página
                y = 20;
                doc.setFillColor(accentColor[0], accentColor[1], accentColor[2]);
                doc.rect(15, y, 185.9, 7.5, 'F');

                doc.setFont('Helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(255, 255, 255);

                if (isBasica) {
                    doc.text("Descripción", 17, y + 5);
                    doc.text("Cantidad", 115, y + 5);
                    doc.text("P. Unitario", 150, y + 5);
                    doc.text("Total", 199, y + 5, { align: 'right' });
                } else {
                    doc.text("Cant", 17, y + 5);
                    doc.text("Descripción del Producto / Servicio", 35, y + 5);
                    doc.text("Precio Unitario", 155, y + 5, { align: 'right' });
                    doc.text("Importe", 199, y + 5, { align: 'right' });
                }

                y += 7.5;
                doc.setFont('Helvetica', 'normal');
                doc.setFontSize(8.5);
                doc.setTextColor(30, 41, 59);
            }
        };

        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(30, 41, 59);

        items.forEach((item, idx) => {
            const qty = parseFloat(item.qty) || 0;
            const price = parseFloat(item.uprice || item.priceBuy || item.price || 0) || 0;
            const valor = qty * price;

            subtotal += valor;
            
            let itemTax = 0;
            if (!isBasica && invoice.ncfType !== 'B14') {
                itemTax = valor * (taxRate / 100);
            }
            totalITBIS += itemTax;

            let desc = String(item.desc || item.name || '--');
            const splitDesc = doc.splitTextToSize(desc, isBasica ? 90 : 92);
            const rowHeight = Math.max(splitDesc.length * 4.5 + 2.5, 7.5);

            checkPageBreakLetter(rowHeight);

            // Fondo alternado para filas
            if (idx % 2 === 1) {
                doc.setFillColor(250, 250, 250);
                doc.rect(15, y, 185.9, rowHeight, 'F');
            }

            // Borde inferior
            doc.setDrawColor(241, 245, 249);
            doc.setLineWidth(0.15);
            doc.line(15, y + rowHeight, 200.9, y + rowHeight);

            // Rellenar celdas
            if (isBasica) {
                doc.text(splitDesc, 17, y + 4.8);
                doc.text(`${qty} ${item.unit || ''}`, 115, y + 4.8);
                doc.text(safeFormatMoney(price).replace('RD$', '').trim(), 150, y + 4.8);
                
                doc.setFont('Helvetica', 'bold');
                doc.text(safeFormatMoney(valor).replace('RD$', '').trim(), 199, y + 4.8, { align: 'right' });
                doc.setFont('Helvetica', 'normal');
            } else {
                doc.text(String(qty), 17, y + 4.8);
                doc.text(splitDesc, 35, y + 4.8);
                doc.text(safeFormatMoney(price).replace('RD$', '').trim(), 155, y + 4.8, { align: 'right' });
                
                doc.setFont('Helvetica', 'bold');
                doc.text(safeFormatMoney(valor).replace('RD$', '').trim(), 199, y + 4.8, { align: 'right' });
                doc.setFont('Helvetica', 'normal');
            }

            y += rowHeight;
        });

        // Asegurar que la firma y los totales no queden huérfanos
        const spacingNeeded = isBasica ? 35 : 55;
        if (y + spacingNeeded > 245) {
            doc.addPage();
            y = 20;
        }

        // Totales y Notas
        y += 5;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.4);
        doc.line(15, y, 200.9, y);

        y += 5;
        
        // Bloque de Totales
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);

        let totalRowY = y;
        
        if (isBasica) {
            doc.text("Total Compra:", 145, totalRowY);
            doc.setTextColor(239, 68, 68);
            doc.text(`-${safeFormatMoney(subtotal)}`, 199, totalRowY, { align: 'right' });
            
            totalRowY += 5.5;
            doc.setFont('Helvetica', 'bold');
            doc.setTextColor(accentColor[0], accentColor[1], accentColor[2]);
            doc.text("Balance Neto:", 145, totalRowY);
            
            const bal = parseFloat(invoice.balance) || 0;
            const balColor = bal >= 0 ? [59, 130, 246] : [239, 68, 68];
            doc.setTextColor(balColor[0], balColor[1], balColor[2]);
            doc.text(safeFormatMoney(bal), 199, totalRowY, { align: 'right' });
        } else {
            doc.text("Sub-Total:", 145, totalRowY);
            doc.setTextColor(30, 41, 59);
            doc.text(safeFormatMoney(subtotal), 199, totalRowY, { align: 'right' });
            
            if (invoice.ncfType === 'B14') {
                totalRowY += 4.5;
                doc.setTextColor(71, 85, 105);
                doc.text("ITBIS (0%):", 145, totalRowY);
                doc.setTextColor(30, 41, 59);
                doc.text("RD$ 0.00", 199, totalRowY, { align: 'right' });
            } else if (taxRate > 0) {
                totalRowY += 4.5;
                doc.setTextColor(71, 85, 105);
                doc.text(`ITBIS (${taxRate}%):`, 145, totalRowY);
                doc.setTextColor(30, 41, 59);
                doc.text(safeFormatMoney(totalITBIS), 199, totalRowY, { align: 'right' });
            }
            
            // Retenciones/Otros
            if (invoice.ncfType !== 'B14') {
                if (invoice.retIsrAmount > 0) {
                    totalRowY += 4.5;
                    doc.setTextColor(71, 85, 105);
                    doc.text(`Retención ISR (${invoice.retIsrRate}%):`, 145, totalRowY);
                    doc.setTextColor(239, 68, 68);
                    doc.text(`-${safeFormatMoney(invoice.retIsrAmount)}`, 199, totalRowY, { align: 'right' });
                }
                if (invoice.retItbisAmount > 0) {
                    totalRowY += 4.5;
                    doc.setTextColor(71, 85, 105);
                    doc.text(`Retención ITBIS (${invoice.retItbisRate}%):`, 145, totalRowY);
                    doc.setTextColor(239, 68, 68);
                    doc.text(`-${safeFormatMoney(invoice.retItbisAmount)}`, 199, totalRowY, { align: 'right' });
                }
            }
            
            if (invoice.iscAmount > 0) {
                totalRowY += 4.5;
                doc.setTextColor(71, 85, 105);
                doc.text(`ISC (${invoice.iscRate}%):`, 145, totalRowY);
                doc.setTextColor(30, 41, 59);
                doc.text(`+${safeFormatMoney(invoice.iscAmount)}`, 199, totalRowY, { align: 'right' });
            }

            // Total Neto a Pagar
            const total = subtotal + (invoice.iscAmount || 0) + totalITBIS - (invoice.retIsrAmount || 0) - (invoice.retItbisAmount || 0);
            totalRowY += 5.5;
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(10.5);
            doc.setTextColor(accentColor[0], accentColor[1], accentColor[2]);
            doc.text("Total a Pagar:", 145, totalRowY);
            doc.text(safeFormatMoney(total), 199, totalRowY, { align: 'right' });
        }

        // Notas (Lado Izquierdo)
        let noteYOffset = y;
        if (invoice.notes) {
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100, 116, 139);
            const notesLines = doc.splitTextToSize(`Notas: ${invoice.notes}`, 120);
            
            notesLines.forEach(l => {
                if (noteYOffset > 250) {
                    doc.addPage();
                    noteYOffset = 20;
                }
                doc.text(l, 15, noteYOffset);
                noteYOffset += 4;
            });
        }

        // Firmas (Exclusivo de Facturas de Crédito Fiscal, Régimen Especial, Gubernamental o Básicas)
        // Las facturas de Consumidor Final (B02) NO llevan firma
        if (invoice.ncfType !== 'B02') {
            let sigY = Math.max(totalRowY, noteYOffset) + 15;
            if (sigY > 250) {
                doc.addPage();
                sigY = 40;
            }

            doc.setDrawColor(200, 200, 200);
            doc.setLineWidth(0.35);

            // Gerente de Turno
            doc.line(30, sigY, 90, sigY);
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(8.5);
            doc.setTextColor(30, 41, 59);
            doc.text("Gerente de Turno", 60, sigY + 5, { align: 'center' });

            // Recibido Conforme
            doc.line(125, sigY, 185, sigY);
            doc.text("Recibido Conforme", 155, sigY + 5, { align: 'center' });
        }

        // Numeración y Pie de página en todas las páginas corporativas
        const totalPages = doc.getNumberOfPages();
        for (let i = 1; i <= totalPages; i++) {
            doc.setPage(i);
            
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(8.5);
            doc.setTextColor(30, 41, 59);

            doc.setFont('Helvetica', 'bold');
            doc.text("un respiro al planeta, un residuo a la vez", 107.95, 267, { align: 'center' });

            doc.setFontSize(7.5);
            doc.setTextColor(150, 150, 150);
            doc.text("hecho con reciminsaapp: un respiro al planeta, un residuo a la vez", 107.95, 272, { align: 'center' });

            doc.text(
                `Página ${i} de ${totalPages}`, 
                200.9, 
                272, 
                { align: 'right' }
            );
        }
    }

    // === ENVIAR O DESCARGAR EL PDF GENERADO ===
    if (typeof showToast === 'function') {
        showToast('Generando y procesando PDF...', 'info');
    }

    const pdfBase64 = doc.output('datauristring');
    const base64Data = pdfBase64.split(',')[1];

    // --- PUENTE NATIVO MOBILE (Capacitor) ---
    if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.Plugins) {
        const { Filesystem, Share } = Capacitor.Plugins;
        if (Filesystem && Share) {
            try {
                if (typeof showToast === 'function') {
                    showToast('Generando archivo local...', 'info');
                }
                Filesystem.writeFile({
                    path: `Factura_${invoice.id}.pdf`,
                    data: base64Data,
                    directory: 'CACHE'
                }).then((res) => {
                    if (typeof showToast === 'function') {
                        showToast('📄 PDF generado con éxito', 'success');
                    }
                    Share.share({
                        title: `Factura_${invoice.id}.pdf`,
                        url: res.uri
                    }).catch(shareErr => {
                        console.error('Error al compartir PDF:', shareErr);
                    });
                }).catch(fileErr => {
                    console.error('Error al escribir archivo PDF:', fileErr);
                    if (typeof showToast === 'function') {
                        showToast('❌ Error al escribir archivo PDF local: ' + fileErr.message, 'error');
                    }
                });
                return;
            } catch (capErr) {
                console.warn('Error en Capacitor, intentando fallback de descarga...', capErr);
            }
        }
    }

    // --- PUENTE NATIVO DESKTOP (Electron IPC) ---
    if (window.electronAPI && typeof window.electronAPI.savePDF === 'function') {
        try {
            window.electronAPI.savePDF(base64Data, `Factura_${invoice.id}.pdf`);
            if (typeof showToast === 'function') {
                showToast('📄 Abriendo diálogo para guardar PDF...', 'success');
            }
            return;
        } catch (elecErr) {
            console.warn('Electron savePDF error, continuando con descarga...', elecErr);
        }
    }

    // --- PUENTE NATIVO ANDROID (MAUI BlazorWebView) ---
    if (window.AndroidNative && typeof window.AndroidNative.DownloadFile === 'function') {
        try {
            window.AndroidNative.DownloadFile(`Factura_${invoice.id}.pdf`, base64Data);
            if (typeof showToast === 'function') {
                showToast('📄 Factura guardada en Descargas', 'success');
            }
            return;
        } catch (androidErr) {
            console.warn('Android native bridge error, continuando...', androidErr);
        }
    }

    // --- PUENTE NATIVO .NET MAUI (HybridWebView SendRawMessage en Android y Windows) ---
    if (window.NativeBridge && typeof window.NativeBridge.post === 'function') {
        try {
            const posted = NativeBridge.post({
                action: 'download',
                filename: `Factura_${invoice.id}.pdf`,
                data: base64Data
            });
            if (posted) {
                if (typeof showToast === 'function') {
                    showToast('📄 Factura guardada en Descargas', 'success');
                }
                return;
            }
        } catch (bridgeErr) {
            console.warn('NativeBridge error, continuando con descarga...', bridgeErr);
        }
    }

    // --- NAVEGADORES WEB ESTÁNDAR ---
    try {
        doc.save(`Factura_${invoice.id}.pdf`);
        if (typeof showToast === 'function') {
            showToast('📄 Factura descargada con éxito', 'success');
        }
        return;
    } catch (saveErr) {
        console.warn('Error con doc.save, intentando fallback de subida...', saveErr);
    }

    // Subir y abrir en navegador (Fallback secundario si falla doc.save)
    try {
        const blob = base64ToBlob(base64Data, 'application/pdf');
        const formData = new FormData();
        formData.append('file', blob, `Factura_${invoice.id}.pdf`);

        fetch('https://tmpfiles.org/api/v1/upload', {
            method: 'POST',
            body: formData
        })
        .then(res => {
            if (!res.ok) throw new Error('Upload failed');
            return res.json();
        })
        .then(data => {
            if (data.status === 'success' && data.data && data.data.url) {
                const downloadUrl = data.data.url.replace('https://tmpfiles.org/', 'https://tmpfiles.org/dl/');
                if (typeof showToast === 'function') {
                    showToast('📄 Abriendo PDF en el navegador...', 'success');
                }
                if (typeof window.openExternalLink === 'function') {
                    window.openExternalLink(downloadUrl);
                } else {
                    window.open(downloadUrl, '_blank');
                }
            } else {
                throw new Error('Invalid response');
            }
        })
        .catch(uploadErr => {
            console.error('Error uploading PDF, falling back to local download:', uploadErr);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `Factura_${invoice.id}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 100);
        });
    } catch (err) {
        console.error('PDF native generation crash:', err);
        if (typeof showToast === 'function') {
            showToast('❌ Error al procesar PDF: ' + err.message, 'error');
        }
    }
}

// =============================================
// MOTOR DE ENTREGA UNIVERSAL DE PDF
// =============================================
async function deliverGenericPDF(doc, filename, label = 'Documento') {
    const base64Data = doc.output('datauristring').split(',')[1];

    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem) {
        try {
            const { Filesystem } = window.Capacitor.Plugins;
            await Filesystem.writeFile({
                path: filename,
                data: base64Data,
                directory: 'DOCUMENTS',
                recursive: true
            });
            if (window.Capacitor.Plugins.Share) {
                const uriRes = await Filesystem.getUri({ path: filename, directory: 'DOCUMENTS' });
                await window.Capacitor.Plugins.Share.share({
                    title: filename,
                    url: uriRes.uri,
                    dialogTitle: `Compartir ${label}`
                });
            } else if (typeof showToast === 'function') {
                showToast(`📄 ${label} guardado en Documentos`, 'success');
            }
            return;
        } catch (capErr) {
            console.warn('Capacitor error:', capErr);
        }
    }

    if (window.electronAPI && typeof window.electronAPI.savePDF === 'function') {
        try {
            window.electronAPI.savePDF(base64Data, filename);
            if (typeof showToast === 'function') showToast(`📄 Guardando ${label}...`, 'success');
            return;
        } catch (_) {}
    }

    // --- PUENTE NATIVO ANDROID (MAUI HybridWebView) ---
    if (window.AndroidNative && typeof window.AndroidNative.DownloadFile === 'function') {
        try {
            window.AndroidNative.DownloadFile(filename, base64Data);
            if (typeof showToast === 'function') {
                showToast(`📄 ${label} guardado en Descargas`, 'success');
            }
            return;
        } catch (androidErr) {
            console.warn('Android native bridge error:', androidErr);
        }
    }

    // --- PUENTE NATIVO .NET MAUI (HybridWebView SendRawMessage en Android y Windows) ---
    if (window.NativeBridge && typeof window.NativeBridge.post === 'function') {
        try {
            const posted = NativeBridge.post({ action: 'download', filename, data: base64Data });
            if (posted) {
                if (typeof showToast === 'function') showToast(`📄 ${label} guardado en Descargas`, 'success');
                return;
            }
        } catch (bridgeErr) {
            console.warn('NativeBridge error:', bridgeErr);
        }
    }

    try {
        doc.save(filename);
        if (typeof showToast === 'function') showToast(`📄 ${label} descargado con éxito`, 'success');
        return;
    } catch (_) {
        const blob = base64ToBlob(base64Data, 'application/pdf');
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

// =============================================
// PDF: COTIZACIÓN / PRESUPUESTO (MODELO OFICIAL RECIMINSA)
// =============================================
function generateQuotePDF(quote) {
    if (!quote) return;
    const jsPDFConstructor = getJsPDFConstructor();
    if (!jsPDFConstructor) {
        showToast('Error: jsPDF no está cargado', 'error');
        return;
    }

    const doc = new jsPDFConstructor({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    const pageWidth = 215.9;
    const pageCenter = pageWidth / 2; // 107.95 mm

    // Helper: Formato de Fecha en Español (ej: "26 octubre 2026")
    function formatSpanishDate(dateInput) {
        if (!dateInput) {
            const now = new Date();
            const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
            return `${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
        }
        let d;
        if (typeof dateInput === 'string' && dateInput.includes('-')) {
            const parts = dateInput.split('T')[0].split('-');
            if (parts.length === 3) {
                d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
            }
        } else if (typeof dateInput === 'string' && dateInput.includes('/')) {
            const parts = dateInput.split('/');
            if (parts.length === 3) {
                d = new Date(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
            }
        }
        if (!d || isNaN(d.getTime())) d = new Date(dateInput);
        if (isNaN(d.getTime())) return String(dateInput);
        const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
        return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    }

    // Helper: Formato numérico estándar RD (ej: "20,000.00")
    function formatNum(val) {
        const num = parseFloat(val) || 0;
        return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    // 1. Datos Emisor (Registro de Empresa unificado para todos los usuarios)
    const {
        companyName,
        companyAddr,
        companyRNC,
        companyTel,
        companyEmail,
        companySlogan,
        companyLogo
    } = getActiveCompanyProfileForPdf();

    // 2. Datos Receptor / Cliente (Dinámicos)
    const clientName = quote.client || quote.clientName || 'Cliente General';
    let clientAddress = quote.address || quote.direccion || '';
    let clientNit = quote.nit || quote.rnc || '';
    let clientContact = quote.contact || quote.telefono || '';

    if ((!clientAddress || !clientNit || !clientContact) && clientName) {
        try {
            const clients = JSON.parse(localStorage.getItem(userKey('recim_clients')) || '[]');
            const found = clients.find(c => 
                (c.name && c.name.trim().toLowerCase() === clientName.trim().toLowerCase()) ||
                (clientNit && c.nit && c.nit.trim() === clientNit.trim())
            );
            if (found) {
                if (!clientAddress) clientAddress = found.address || found.direccion || '';
                if (!clientNit) clientNit = found.nit || '';
                if (!clientContact) clientContact = found.contact || found.phone || '';
            }
        } catch (_) {}
    }

    // 3. Logo Oficial (Superior Izquierda, escalado proporcional)
    if (companyLogo && (companyLogo.startsWith('data:image/') || companyLogo.includes('base64'))) {
        try {
            let logoFormat = 'PNG';
            if (companyLogo.includes('image/jpeg') || companyLogo.includes('image/jpg')) {
                logoFormat = 'JPEG';
            }
            let imgW = 38;
            let imgH = 30;
            try {
                if (typeof doc.getImageProperties === 'function') {
                    const props = doc.getImageProperties(companyLogo);
                    if (props && props.width > 0 && props.height > 0) {
                        imgW = props.width;
                        imgH = props.height;
                    }
                }
            } catch (_) {}
            const ratio = Math.min(38 / imgW, 30 / imgH);
            const drawW = +(imgW * ratio).toFixed(2);
            const drawH = +(imgH * ratio).toFixed(2);
            const logoY = +(12 + (30 - drawH) / 2).toFixed(2);
            doc.addImage(companyLogo, logoFormat, 22, logoY, drawW, drawH);
        } catch (_) {}
    }

    // 4. Fecha (Superior Derecha, ej: "26 octubre 2026")
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(31, 41, 55);
    const dateStr = formatSpanishDate(quote.date);
    doc.text(dateStr, 194, 27, { align: 'right' });

    // 5. Título Central: "Cotización" (Negrita 17pt)
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(0, 0, 0);
    doc.text('Cotización', pageCenter, 40, { align: 'center' });

    // 6. Dos Columnas: Emisor (Izq) y Cliente (Der)
    let leftY = 47;
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    const compNameLines = doc.splitTextToSize(String(companyName), 80);
    doc.text(compNameLines, 22, leftY);
    leftY += compNameLines.length * 4.5 + 0.5;

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(55, 65, 81);
    const splitCompAddr = doc.splitTextToSize(companyAddr, 80);
    doc.text(splitCompAddr, 22, leftY);
    leftY += splitCompAddr.length * 3.8;

    doc.text(`RNC: ${companyRNC} Teléfono: ${companyTel}`, 22, leftY);
    leftY += 4;

    doc.setTextColor(37, 99, 235); // Azul enlace
    doc.text(companyEmail, 22, leftY);
    leftY += 5;

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(22, 163, 74); // Verde institucional
    const sloganLines = doc.splitTextToSize(String(companySlogan), 80);
    doc.text(sloganLines, 22, leftY);
    leftY += sloganLines.length * 3.8;

    // Columna Derecha: Cliente
    let rightY = 47;
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    const clientNameLines = doc.splitTextToSize(String(clientName), 86);
    doc.text(clientNameLines, 108, rightY);
    rightY += clientNameLines.length * 4.5 + 0.5;

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(55, 65, 81);
    if (clientAddress) {
        const splitClientAddr = doc.splitTextToSize(clientAddress, 86);
        doc.text(splitClientAddr, 108, rightY);
        rightY += splitClientAddr.length * 3.8;
    }
    if (clientNit) {
        doc.text(`RNC:${clientNit}`, 108, rightY);
        rightY += 4;
    }
    if (clientContact) {
        doc.text(`Atención: ${clientContact}`, 108, rightY);
        rightY += 4;
    }

    // 7. Estructura de la Tabla (Márgenes: x=22 a 194, Ancho total: 172mm)
    const tableX = 22;
    const tableW = 172;
    const colSplit1 = 39;  // Cantidad (17mm)
    const colSplit2 = 143; // Descripción (104mm)
    const colSplit3 = 171; // Costo (28mm)
    const tableRight = 194; // ITBIS (23mm)

    let tableY = Math.max(leftY, rightY) + 5;
    if (tableY < 78) tableY = 78;

    // Encabezado de Tabla (10mm alto)
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.25);
    doc.rect(tableX, tableY, tableW, 10);
    doc.line(colSplit1, tableY, colSplit1, tableY + 10);
    doc.line(colSplit2, tableY, colSplit2, tableY + 10);
    doc.line(colSplit3, tableY, colSplit3, tableY + 10);

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text('Cantidad', (tableX + colSplit1) / 2, tableY + 6, { align: 'center' });
    doc.text('Descripción', (colSplit1 + colSplit2) / 2, tableY + 6, { align: 'center' });
    doc.text('Costo del', (colSplit2 + colSplit3) / 2, tableY + 4, { align: 'center' });
    doc.text('servicio RD$', (colSplit2 + colSplit3) / 2, tableY + 7.5, { align: 'center' });
    doc.text('ITBIS', (colSplit3 + tableRight) / 2, tableY + 6, { align: 'center' });

    tableY += 10;

    // Cuerpo de Ítems
    const items = (quote.items && quote.items.length > 0) ? quote.items : [
        {
            qty: 1,
            desc: quote.desc || 'Servicio de gestión y reciclaje',
            uprice: quote.total || 0,
            subtotal: quote.total || 0,
            isService: true
        }
    ];

    let totalSubtotal = 0;
    let totalItbis = 0;

    items.forEach(item => {
        const qtyVal = item.qty !== undefined && item.qty !== null ? item.qty : 1;
        const subtotal = item.subtotal !== undefined ? parseFloat(item.subtotal) : ((parseFloat(item.uprice) || 0) * (parseFloat(item.qty) || 1));
        
        let itbisVal = 0;
        if (item.itbis !== undefined && item.itbis !== null) {
            itbisVal = parseFloat(item.itbis);
        } else if (item.taxRate !== undefined) {
            itbisVal = subtotal * parseFloat(item.taxRate);
        } else if (quote.taxRate !== undefined) {
            itbisVal = subtotal * parseFloat(quote.taxRate);
        } else if (quote.includeItbis !== false) {
            itbisVal = subtotal * 0.18;
        }

        totalSubtotal += subtotal;
        totalItbis += itbisVal;

        // Parsear líneas de descripción y posibles detalles de servicio
        const descText = String(item.desc || item.name || '').trim();
        const descLines = descText.split('\n').map(l => l.trim()).filter(Boolean);
        
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8.5);

        let descContentHeight = 6;
        let parsedSections = [];

        descLines.forEach(line => {
            const isHeader = line.toLowerCase().startsWith('servicio incluye') || line.toLowerCase().startsWith('incluye:');
            const isBullet = line.startsWith('-') || line.startsWith('*') || line.startsWith('•');
            
            if (isHeader) {
                parsedSections.push({ type: 'header', text: line });
                descContentHeight += 6;
            } else if (isBullet) {
                const cleanBullet = line.replace(/^[-*•]\s*/, '');
                const wrapped = doc.splitTextToSize(cleanBullet, 86);
                parsedSections.push({ type: 'bullet', lines: wrapped });
                descContentHeight += wrapped.length * 3.8 + 2;
            } else {
                const wrapped = doc.splitTextToSize(line, 98);
                parsedSections.push({ type: 'text', lines: wrapped });
                descContentHeight += wrapped.length * 4.0 + 1.5;
            }
        });

        // Para 1 solo ítem, mantener el balance visual expandiendo hasta cerca de y=188mm como en el modelo
        const naturalRowHeight = Math.max(8.5, descContentHeight + 4);
        const targetTableEndY = 188;
        const availableHeight = targetTableEndY - tableY;
        const rowHeight = (items.length === 1 && availableHeight > naturalRowHeight) ? availableHeight : naturalRowHeight;

        if (tableY + rowHeight > 236) {
            doc.addPage();
            tableY = 20;
            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.25);
            doc.rect(tableX, tableY, tableW, 10);
            doc.line(colSplit1, tableY, colSplit1, tableY + 10);
            doc.line(colSplit2, tableY, colSplit2, tableY + 10);
            doc.line(colSplit3, tableY, colSplit3, tableY + 10);
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.setTextColor(0, 0, 0);
            doc.text('Cantidad', (tableX + colSplit1) / 2, tableY + 6, { align: 'center' });
            doc.text('Descripción', (colSplit1 + colSplit2) / 2, tableY + 6, { align: 'center' });
            doc.text('Costo del', (colSplit2 + colSplit3) / 2, tableY + 4, { align: 'center' });
            doc.text('servicio RD$', (colSplit2 + colSplit3) / 2, tableY + 7.5, { align: 'center' });
            doc.text('ITBIS', (colSplit3 + tableRight) / 2, tableY + 6, { align: 'center' });
            tableY += 10;
        }

        // Bordes de la Fila
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.25);
        doc.rect(tableX, tableY, tableW, rowHeight);
        doc.line(colSplit1, tableY, colSplit1, tableY + rowHeight);
        doc.line(colSplit2, tableY, colSplit2, tableY + rowHeight);
        doc.line(colSplit3, tableY, colSplit3, tableY + rowHeight);

        // Col 0: Cantidad (Negrita 9pt)
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(0, 0, 0);
        doc.text(String(qtyVal), (tableX + colSplit1) / 2, tableY + 6.5, { align: 'center' });

        // Col 1: Descripción
        let curDescY = tableY + 6;
        parsedSections.forEach(sec => {
            if (sec.type === 'header') {
                doc.setFont('Helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(0, 0, 0);
                doc.text(sec.text, colSplit1 + 4, curDescY);
                curDescY += 5.5;
            } else if (sec.type === 'bullet') {
                doc.setFont('Helvetica', 'normal');
                doc.setFontSize(8.2);
                doc.setTextColor(0, 0, 0);
                doc.text('-', colSplit1 + 10, curDescY);
                doc.text(sec.lines, colSplit1 + 15, curDescY);
                curDescY += sec.lines.length * 3.8 + 2;
            } else {
                doc.setFont('Helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(0, 0, 0);
                doc.text(sec.lines, colSplit1 + 4, curDescY);
                curDescY += sec.lines.length * 4.0 + 2;
            }
        });

        // Col 2: Costo del servicio
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(0, 0, 0);
        doc.text(formatNum(subtotal), colSplit3 - 2, tableY + 6.5, { align: 'right' });

        // Col 3: ITBIS
        doc.text(formatNum(itbisVal), tableRight - 2, tableY + 6.5, { align: 'right' });

        tableY += rowHeight;
    });

    // 8. Fila Total (8.5mm alto)
    if (tableY + 14 > 240) {
        doc.addPage();
        tableY = 20;
    }
    const grandTotal = (quote.total !== undefined && quote.total > 0 && Math.abs(quote.total - (totalSubtotal + totalItbis)) > 1) 
        ? quote.total 
        : (totalSubtotal + totalItbis);

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.25);
    doc.rect(tableX, tableY, tableW, 8.5);
    doc.line(colSplit2, tableY, colSplit2, tableY + 8.5);

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(0, 0, 0);
    doc.text('Total', (colSplit1 + colSplit2) / 2, tableY + 5.5, { align: 'center' });
    doc.text(`RD$ ${formatNum(grandTotal)}`, (colSplit2 + tableRight) / 2, tableY + 5.5, { align: 'center' });

    tableY += 8.5;

    // 9. Sección "Importante :"
    let notesY = Math.max(tableY + 7, 203);
    if (notesY > 235) {
        doc.addPage();
        notesY = 20;
    }
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(220, 38, 38); // Rojo
    doc.text('Importante :', 22, notesY);
    notesY += 5;

    // Recolectar viñetas de términos y condiciones
    const bulletList = [];
    if (quote.notes) {
        quote.notes.split('\n').map(l => l.trim()).filter(Boolean).forEach(line => {
            bulletList.push(line.replace(/^[■•\-\*]\s*/, ''));
        });
    }

    const cond2 = 'La orden de servicio debe ser remitida vía correo electrónico con 48 horas de antelación por temas de logística de transportación.';
    const cond3 = 'Los pagos deberán ser realizados vía transferencia bancaria.';
    const cond4 = `Esta cotización es válida ${quote.validityDays || 15} días a partir de la fecha de elaboración.`;

    if (!bulletList.some(b => b.toLowerCase().includes('48 horas'))) bulletList.push(cond2);
    if (!bulletList.some(b => b.toLowerCase().includes('transferencia'))) bulletList.push(cond3);
    if (!bulletList.some(b => b.toLowerCase().includes('valida') || b.toLowerCase().includes('validad'))) bulletList.push(cond4);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);

    bulletList.forEach(bullet => {
        const splitB = doc.splitTextToSize(bullet, 162);
        const neededH = splitB.length * 3.6 + 2;
        if (notesY + neededH > 242) {
            doc.addPage();
            notesY = 20;
        }
        doc.setFillColor(0, 0, 0);
        doc.rect(25, notesY - 2.1, 1.2, 1.2, 'F');
        doc.text(splitB, 28, notesY);
        notesY += splitB.length * 3.6 + 1.2;
    });

    // 10. Pie de Página Centrado en todas las páginas (y = 250 a 272)
    const oneLineAddr = (companyAddr && companyAddr.trim())
        ? companyAddr.replace(/\n/g, ', ').replace(/\s+/g, ' ').trim()
        : 'Carretera Hato Nuevo #25, La Cienega, Los Alcarrizos, Santo Domingo, R.D.';
    const formattedRNC = companyRNC ? companyRNC.replace(/-/g, '').replace(/(\d{3})(\d{5})(\d{1})/, '$1-$2-$3') : '133-25023-3';
    const quoteTotalPages = doc.getNumberOfPages();
    for (let i = 1; i <= quoteTotalPages; i++) {
        doc.setPage(i);
        doc.setFont('Helvetica', 'italic');
        doc.setFontSize(8.5);
        doc.setTextColor(22, 163, 74); // Verde institucional
        doc.text(companySlogan, pageCenter, 250, { align: 'center' });

        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(55, 65, 81);
        const addrFit = doc.splitTextToSize(oneLineAddr, 178);
        doc.text(addrFit[0] || oneLineAddr, pageCenter, 256, { align: 'center' });
        doc.text(`Teléfono: ${companyTel} Correo: ${companyEmail}`, pageCenter, 261, { align: 'center' });
        doc.text(`RNC-${formattedRNC}`, pageCenter, 266, { align: 'center' });

        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('hecho con reciminsaapp: un respiro al planeta, un residuo a la vez', pageCenter, 272, { align: 'center' });
        doc.text(`Página ${i} de ${quoteTotalPages}`, 194, 272, { align: 'right' });
    }

    deliverGenericPDF(doc, `Cotizacion_${quote.id || 'borrador'}.pdf`, 'Cotización');
}

// =============================================
// PDF: CONDUCE DE DESPACHO Y ENTREGA
// =============================================
function generateDispatchPDF(dispatch) {
    if (!dispatch) return;
    const jsPDFConstructor = getJsPDFConstructor();
    if (!jsPDFConstructor) {
        showToast('Error: jsPDF no está cargado', 'error');
        return;
    }

    const doc = new jsPDFConstructor({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    let y = 15;

    // Header Emisor dinámico (Registro de Empresa)
    const {
        companyName: dispCompanyName,
        companyRNC: dispCompanyRNC,
        companyTel: dispCompanyTel,
        companyEmail: dispCompanyEmail,
        companyAddr: dispCompanyAddr,
        companyLogo: dispCompanyLogo
    } = getActiveCompanyProfileForPdf();

    let dispIssuerX = 15;
    if (dispCompanyLogo && (dispCompanyLogo.startsWith('data:image/') || dispCompanyLogo.includes('base64'))) {
        try {
            const fmt = (dispCompanyLogo.includes('image/jpeg') || dispCompanyLogo.includes('image/jpg')) ? 'JPEG' : 'PNG';
            let imgW = 18;
            let imgH = 18;
            try {
                if (typeof doc.getImageProperties === 'function') {
                    const props = doc.getImageProperties(dispCompanyLogo);
                    if (props && props.width > 0 && props.height > 0) {
                        imgW = props.width;
                        imgH = props.height;
                    }
                }
            } catch (_) {}
            const ratio = Math.min(18 / imgW, 18 / imgH);
            const drawW = +(imgW * ratio).toFixed(2);
            const drawH = +(imgH * ratio).toFixed(2);
            doc.addImage(dispCompanyLogo, fmt, 15, y, drawW, drawH);
            dispIssuerX = Math.max(35, 15 + drawW + 3);
        } catch (_) {}
    }

    const dispMaxW = Math.max(55, 121 - dispIssuerX);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(30, 41, 59);
    const dispNameLines = doc.splitTextToSize(String(dispCompanyName), dispMaxW);
    doc.text(dispNameLines[0] || 'RECIMINSA, SRL', dispIssuerX, y + 5.5);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`RNC: ${dispCompanyRNC} | Tel: ${dispCompanyTel}`, dispIssuerX, y + 10.5);
    if (dispCompanyAddr) {
        const dAddrLines = doc.splitTextToSize(String(dispCompanyAddr), dispMaxW);
        doc.text(dAddrLines[0] || '', dispIssuerX, y + 14.5);
    }
    if (dispCompanyEmail) {
        doc.text(`Email: ${dispCompanyEmail}`, dispIssuerX, y + 18.5);
    }

    // Tarjeta Conduce
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(125, y, 76, 26, 1.5, 1.5, 'FD');
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text("CONDUCE DE DESPACHO", 163, y + 6, { align: 'center' });
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`No. Conduce: ${dispatch.id || 'borrador'}`, 130, y + 12);
    doc.text(`Fecha Salida: ${dispatch.date || '—'}`, 130, y + 16.5);
    doc.text(`Factura Ref: ${dispatch.invoiceRef || 'Sin Factura'}`, 130, y + 21);

    y += 32;

    // Destinatario y Transporte (altura dinámica sin recorte de Chofer/Cédula)
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.5);
    const dispDestLines = doc.splitTextToSize(`Destinatario: ${dispatch.destination || '—'}`, 178).slice(0, 2);
    const dispAddrLines = doc.splitTextToSize(`Dirección Entrega: ${dispatch.address || '—'}`, 178).slice(0, 2);
    const dispDriverLines = doc.splitTextToSize(`Chofer / Conductor: ${dispatch.driver || '—'} (Cédula: ${dispatch.driverId || '—'})`, 112).slice(0, 2);
    const dispPlateLines = doc.splitTextToSize(`Vehículo / Placa: ${dispatch.plate || '—'}`, 60).slice(0, 2);
    const destH = dispDestLines.length * 4.2;
    const addrH = dispAddrLines.length * 4.2;
    const bottomRowH = Math.max(dispDriverLines.length, dispPlateLines.length) * 4.2;
    const cardH = 8 + destH + addrH + bottomRowH + 3.5;

    doc.setFillColor(241, 245, 249);
    doc.roundedRect(15, y, 186, cardH, 1.5, 1.5, 'F');
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text("DESTINATARIO Y TRANSPORTE", 19, y + 5);
    doc.setFont('Helvetica', 'normal');
    let curCardY = y + 9.8;
    doc.text(dispDestLines, 19, curCardY);
    curCardY += destH + 0.8;
    doc.text(dispAddrLines, 19, curCardY);
    curCardY += addrH + 0.8;
    doc.text(dispDriverLines, 19, curCardY);
    doc.text(dispPlateLines, 136, curCardY);

    y += cardH + 6;

    // Tabla de Carga
    const drawDispatchTableHeader = () => {
        doc.setFillColor(51, 65, 85);
        doc.rect(15, y, 186, 7, 'F');
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(255, 255, 255);
        doc.text("DESCRIPCIÓN DEL MATERIAL DESPACHADO", 18, y + 5);
        doc.text("PESO / CANTIDAD", 120, y + 5);
        doc.text("UNIDAD", 150, y + 5);
        doc.text("BULTOS / SACOS", 172, y + 5);
        y += 7;
        doc.setFont('Helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
    };
    drawDispatchTableHeader();

    const items = dispatch.items || [];
    items.forEach((item, idx) => {
        const descLines = doc.splitTextToSize(String(item.desc || item.name || '--'), 96);
        const rowH = Math.max(descLines.length * 4.2 + 2.5, 6.5);
        if (y + rowH > 245) {
            doc.addPage();
            y = 20;
            drawDispatchTableHeader();
        }
        if (idx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(15, y, 186, rowH, 'F');
        }
        doc.text(descLines, 18, y + 4.5);
        doc.text(String(item.qty || 0), 120, y + 4.5);
        doc.text(String(item.unit || 'lb'), 150, y + 4.5);
        doc.text(String(item.packages || '—'), 172, y + 4.5);
        y += rowH;
    });

    if (dispatch.notes) {
        y += 8;
        if (y > 245) {
            doc.addPage();
            y = 20;
        }
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.text("Observaciones de Despacho:", 15, y);
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        const notesWrapped = doc.splitTextToSize(String(dispatch.notes), 180);
        doc.text(notesWrapped, 15, y + 4.5);
        y += notesWrapped.length * 4 + 4;
    }

    // Firmas Legales de Entrega y Recepción
    y = Math.max(y + 25, 220);
    if (y > 255) {
        doc.addPage();
        y = 35;
    }
    doc.setDrawColor(148, 163, 184);
    doc.line(25, y, 90, y);
    doc.line(125, y, 190, y);

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`DESPACHADO POR (${String(dispCompanyName).toUpperCase().slice(0, 26)})`, 57.5, y + 5, { align: 'center' });
    doc.text("RECIBIDO CONFORME (CLIENTE)", 157.5, y + 5, { align: 'center' });

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Firma y Sello del Despachador", 57.5, y + 9, { align: 'center' });
    doc.text("Firma, Cédula y Sello de Recibido", 157.5, y + 9, { align: 'center' });

    const dispTotalPages = doc.getNumberOfPages();
    for (let i = 1; i <= dispTotalPages; i++) {
        doc.setPage(i);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        doc.text('un respiro al planeta, un residuo a la vez', 107.95, 267, { align: 'center' });
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('hecho con reciminsaapp: gestión integral de reciclaje', 107.95, 272, { align: 'center' });
        doc.text(`Página ${i} de ${dispTotalPages}`, 200.9, 272, { align: 'right' });
    }

    deliverGenericPDF(doc, `Conduce_${dispatch.id || 'borrador'}.pdf`, 'Conduce de Despacho');
}

// =============================================
// HELPERS ERP / DGII: NOTAS DE CRÉDITO Y DÉBITO
// =============================================
function _formatIsoToDmy(isoStr) {
    if (!isoStr) return '—';
    const clean = String(isoStr).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
        const [yr, mo, da] = clean.split('-');
        return `${da}/${mo}/${yr}`;
    }
    return clean;
}

function _resolveNoteClientNitForPdf(note) {
    const direct = String(note?.nit || note?.rnc || '').trim();
    if (direct && direct !== '—') return direct;
    try {
        const key = typeof userKey === 'function' ? userKey('recim_clients') : 'recim_clients';
        const clients = JSON.parse(localStorage.getItem(key) || localStorage.getItem('recim_clients') || '[]');
        if (note?.clientId) {
            const byId = clients.find(c => String(c.id) === String(note.clientId));
            if (byId && byId.nit) return String(byId.nit).trim();
        }
        if (note?.client) {
            const norm = String(note.client).trim().toLowerCase();
            const byName = clients.find(c => c.name && String(c.name).trim().toLowerCase() === norm);
            if (byName && byName.nit) return String(byName.nit).trim();
        }
    } catch (_) {}
    return '';
}

function _normalizeAdjustmentNoteItemsForPdf(note, forceAllExempt) {
    if (Array.isArray(note.items) && note.items.length > 0) {
        return note.items.map((it, idx) => {
            const qty = parseFloat(it.qty ?? it.peso ?? 1) || 1;
            const rawSub = it.subtotal !== undefined
                ? (parseFloat(it.subtotal) || 0)
                : Math.round(qty * (parseFloat(it.unitPrice ?? it.price ?? 0) || 0) * 100) / 100;
            const unitPrice = it.unitPrice !== undefined
                ? (parseFloat(it.unitPrice) || 0)
                : (qty > 0 ? Math.round((rawSub / qty) * 100) / 100 : rawSub);
            const isExempt = !!forceAllExempt || !!it.exempt;
            const itbis = isExempt
                ? 0
                : (it.itbis !== undefined ? (parseFloat(it.itbis) || 0) : Math.round(rawSub * 0.18 * 100) / 100);
            return {
                code: String(it.code || it.lote || `Lote-${String(idx + 1).padStart(2, '0')}`),
                description: String(it.description || it.name || 'Ajuste de material'),
                qty,
                unit: String(it.unit || 'kg'),
                unitPrice,
                exempt: isExempt,
                itbis: Math.round(itbis * 100) / 100,
                subtotal: Math.round(rawSub * 100) / 100
            };
        });
    }

    // Respaldo inteligente para notas heredadas con concepto en bloque de texto
    const rawConcept = String(note.concept || '').trim();
    const lines = rawConcept
        .split(/\r?\n|;\s*|(?=(?:Ítem|Item|Cargo)\s+(?:NC|ND)(?:\s+Ops)?\s*#\d+\s*:)/i)
        .map(s => s.trim())
        .filter(Boolean);

    const subTotal = parseFloat(note.subtotal) || 0;
    const totalItbis = forceAllExempt ? 0 : (parseFloat(note.itbis) || 0);

    if (lines.length <= 1) {
        const singleText = lines[0] || 'Ajuste comercial sobre documento de referencia';
        const isExempt = !!forceAllExempt || totalItbis <= 0;
        return [{
            code: 'AJ-01',
            description: singleText,
            qty: 1,
            unit: 'kg',
            unitPrice: subTotal,
            exempt: isExempt,
            itbis: totalItbis,
            subtotal: subTotal
        }];
    }

    const parsed = lines.map((line, idx) => {
        const lotMatch = line.match(/\b(Lote[-_\s]?[A-Za-z0-9]+|LOT[-_\s]?[A-Za-z0-9]+|[A-Z]{2,5}-\d{2,6})\b/i);
        const weightMatch = line.match(/\(?\s*(\d+(?:[.,]\d+)?)\s*(kg|lb|und|u|sacos?|pacas?)\b\s*\)?/i);
        const code = lotMatch ? lotMatch[1].replace(/\s+/g, '-') : `Lote-${String(idx + 1).padStart(2, '0')}`;
        const qty = weightMatch ? (parseFloat(weightMatch[1].replace(',', '.')) || 1) : 1;
        const unit = weightMatch ? weightMatch[2].toLowerCase() : 'kg';
        let desc = line
            .replace(/^(?:Ítem|Item|Cargo)\s+(?:NC|ND)(?:\s+Ops)?\s*#\d+\s*:\s*/i, '')
            .replace(/\b(?:Lote[-_\s]?[A-Za-z0-9]+|LOT[-_\s]?[A-Za-z0-9]+)\b/i, '')
            .replace(/\(\s*\d+(?:[.,]\d+)?\s*(?:kg|lb|und|u|sacos?|pacas?)\s*\)/i, '')
            .replace(/\s{2,}/g, ' ')
            .replace(/^[\s\-–:,]+|[\s\-–:,]+$/g, '')
            .trim();
        if (!desc) desc = line;
        return { code, description: desc, qty, unit };
    });

    const totalQty = parsed.reduce((acc, it) => acc + (it.qty > 0 ? it.qty : 1), 0) || 1;
    let accSub = 0;
    let accItbis = 0;
    const isExemptAll = !!forceAllExempt || totalItbis <= 0;

    return parsed.map((it, idx) => {
        const isLast = idx === parsed.length - 1;
        const itemSub = isLast
            ? Math.max(0, Math.round((subTotal - accSub) * 100) / 100)
            : Math.round((subTotal * (it.qty / totalQty)) * 100) / 100;
        accSub += itemSub;

        const itemItbis = isExemptAll
            ? 0
            : (isLast
                ? Math.max(0, Math.round((totalItbis - accItbis) * 100) / 100)
                : Math.round((totalItbis * (it.qty / totalQty)) * 100) / 100);
        accItbis += itemItbis;

        const unitPrice = it.qty > 0 ? Math.round((itemSub / it.qty) * 100) / 100 : itemSub;
        return {
            code: it.code,
            description: it.description,
            qty: it.qty,
            unit: it.unit,
            unitPrice,
            exempt: isExemptAll,
            itbis: itemItbis,
            subtotal: itemSub
        };
    });
}

function _renderAdjustmentNotePDF(note, kind, appBrandLabel) {
    if (!note) return;
    const jsPDFConstructor = getJsPDFConstructor();
    if (!jsPDFConstructor) {
        showToast('Error: jsPDF no está cargado', 'error');
        return;
    }

    const isCredit = kind === 'credit';
    const accent = isCredit ? [220, 38, 38] : [22, 163, 74];
    const cardFill = isCredit ? [254, 242, 242] : [240, 253, 244];
    const cardBorder = isCredit ? [252, 165, 165] : [187, 247, 208];

    // Configuración real de la empresa emisora (unificada para todos los usuarios)
    const {
        companyName,
        companyRNC,
        companyTel,
        companyEmail,
        companyAddr,
        companyLogo
    } = getActiveCompanyProfileForPdf();

    // Detección estricta Fiscal vs Interna (cero contradicción DGII)
    const rawNcf = String(note.ncf || '').trim().toUpperCase();
    const fiscalRegex = isCredit ? /^(B04|E34)\d{8,10}$/ : /^(B03|E33)\d{8,10}$/;
    const isFiscal = fiscalRegex.test(rawNcf);
    const ncfPrefix = isFiscal ? rawNcf.slice(0, 3) : '';
    const isEcf = ncfPrefix === 'E34' || ncfPrefix === 'E33';

    let docTitle = '';
    if (isCredit) {
        docTitle = isFiscal
            ? (isEcf ? 'NOTA DE CRÉDITO ELECTRÓNICA (E34)' : 'NOTA DE CRÉDITO (B04)')
            : 'NOTA DE CRÉDITO INTERNA';
    } else {
        docTitle = isFiscal
            ? (isEcf ? 'NOTA DE DÉBITO ELECTRÓNICA (E33)' : 'NOTA DE DÉBITO (B03)')
            : 'NOTA DE DÉBITO INTERNA';
    }

    // Reglas fiscales DGII: 30 días en Crédito y Motivo Exento en Débito
    const issueDate = String(note.date || new Date().toISOString().split('T')[0]).slice(0, 10);
    const invDate = String(note.invoiceDate || '').slice(0, 10);
    let daysDiff = typeof note.daysSinceInvoice === 'number' ? note.daysSinceInvoice : null;
    if (daysDiff === null && invDate && issueDate) {
        const d1 = new Date(`${invDate}T00:00:00`);
        const d2 = new Date(`${issueDate}T00:00:00`);
        if (!isNaN(d1.getTime()) && !isNaN(d2.getTime())) {
            daysDiff = Math.floor((d2.getTime() - d1.getTime()) / 86400000);
        }
    }
    const over30Days = isCredit && (note.over30Days === true || (daysDiff !== null && daysDiff > 30));
    const reasonStr = String(note.reason || (isCredit ? 'Ajuste comercial' : 'Recargo adicional'));
    const isExemptDebit = !isCredit && (
        note.isExemptReason === true ||
        reasonStr.toLowerCase().startsWith('01:') ||
        reasonStr.toLowerCase().includes('mora') ||
        reasonStr.toLowerCase().includes('exento')
    );

    // Vigencia del comprobante (obligatoria en B03 fiscal)
    let ncfExpiry = String(note.ncfExpiry || '').trim();
    if (!ncfExpiry && isFiscal && !isCredit) {
        try {
            if (typeof getNextNcfInfo === 'function') {
                const info = getNextNcfInfo(ncfPrefix);
                if (info && info.seq && info.seq.dueDate) ncfExpiry = info.seq.dueDate;
            }
        } catch (_) {}
        if (!ncfExpiry) ncfExpiry = `${issueDate.slice(0, 4)}-12-31`;
    }

    // NCF Modificado y referencia exacta de factura
    const rawNcfMod = String(note.ncfModified || note.ncfMod || '').trim().toUpperCase();
    const hasRealModifiedNcf = /^[BE]\d{10,12}$/.test(rawNcfMod);
    const invRef = String(note.invoiceRef || '').trim();

    // RNC/Cédula del cliente (auto-resuelto del catálogo si faltaba)
    const resolvedNit = _resolveNoteClientNitForPdf(note);

    // Normalizar filas de ítems / lotes (1 fila por ítem, nunca párrafo concatenado)
    const items = _normalizeAdjustmentNoteItemsForPdf(note, over30Days || isExemptDebit);

    let subtotalGravado = 0;
    let subtotalExento = 0;
    let totalItbis = 0;
    let totalWeight = 0;

    items.forEach(it => {
        if (it.exempt || over30Days || isExemptDebit) {
            subtotalExento += it.subtotal;
        } else {
            subtotalGravado += it.subtotal;
            totalItbis += it.itbis;
        }
        totalWeight += (parseFloat(it.qty) || 0);
    });

    subtotalGravado = Math.round(subtotalGravado * 100) / 100;
    subtotalExento = Math.round(subtotalExento * 100) / 100;
    totalItbis = (over30Days || isExemptDebit) ? 0 : Math.round(totalItbis * 100) / 100;

    // Respetar ajuste manual explícito de ITBIS cuando no aplica exención obligatoria
    if (!over30Days && !isExemptDebit && note.itbis !== undefined && Math.abs((parseFloat(note.itbis) || 0) - totalItbis) > 0.02 && (!Array.isArray(note.items) || note.items.length === 0)) {
        totalItbis = Math.round((parseFloat(note.itbis) || 0) * 100) / 100;
    }

    const grandTotal = Math.round((subtotalGravado + subtotalExento + totalItbis) * 100) / 100;

    const doc = new jsPDFConstructor({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    let y = 14;

    // --- 1. ENCABEZADO EMISOR (IZQUIERDA) ---
    let issuerX = 15;
    try {
        const logoData = companyLogo || null;
        if (logoData && typeof logoData === 'string' && (logoData.startsWith('data:image') || logoData.includes('base64'))) {
            const fmt = (logoData.includes('image/jpeg') || logoData.includes('image/jpg')) ? 'JPEG' : 'PNG';
            let imgW = 18;
            let imgH = 18;
            try {
                if (typeof doc.getImageProperties === 'function') {
                    const props = doc.getImageProperties(logoData);
                    if (props && props.width > 0 && props.height > 0) {
                        imgW = props.width;
                        imgH = props.height;
                    }
                }
            } catch (_) {}
            const ratio = Math.min(18 / imgW, 18 / imgH);
            const drawW = +(imgW * ratio).toFixed(2);
            const drawH = +(imgH * ratio).toFixed(2);
            const drawY = +(y + (18 - drawH) / 2).toFixed(2);
            doc.addImage(logoData, fmt, 15, drawY, drawW, drawH);
            issuerX = Math.max(35, 17 + drawW + 2);
        }
    } catch (_) {}

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    const compLines = doc.splitTextToSize(String(companyName), 110 - issuerX);
    doc.text(compLines[0] || 'RECIMINSA, SRL', issuerX, y + 5.5);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`RNC: ${companyRNC} | Tel: ${companyTel}`, issuerX, y + 10.5);
    const addrLines = doc.splitTextToSize(String(companyAddr), 110 - issuerX);
    doc.text(addrLines[0] || '', issuerX, y + 14.5);
    if (companyEmail) doc.text(`Email: ${companyEmail}`, issuerX, y + 18.5);

    // --- 2. TARJETA DOCUMENTO FISCAL / INTERNO (DERECHA) ---
    const metaLines = [];
    metaLines.push({ text: `${isCredit ? 'NC #' : 'ND #'}: ${note.id || 'borrador'}`, bold: false });
    if (isFiscal) {
        metaLines.push({ text: `NCF: ${rawNcf}`, bold: true });
    } else {
        metaLines.push({ text: 'Tipo: Ajuste Interno (Sin valor fiscal)', bold: false });
    }
    metaLines.push({ text: `Fecha Emisión: ${_formatIsoToDmy(issueDate)}`, bold: false });

    if (isFiscal && !isCredit && ncfExpiry) {
        metaLines.push({ text: `Válida hasta: ${_formatIsoToDmy(ncfExpiry)}`, bold: true });
    } else if (isFiscal && isCredit) {
        metaLines.push({ text: isEcf ? 'Modalidad: e-CF Electrónico DGII' : 'Vigencia: Sin vencimiento (Serie B04)', bold: false });
    }

    if (hasRealModifiedNcf) {
        metaLines.push({ text: `NCF Modificado: ${rawNcfMod}`, bold: true });
        if (invRef || invDate) {
            const refSuffix = `${invRef ? '#' + invRef : ''}${invDate ? ` del ${_formatIsoToDmy(invDate)}` : ''}`.trim();
            metaLines.push({ text: `Ref. Factura: ${refSuffix}`, bold: false });
        }
    } else if (invRef || rawNcfMod) {
        const refText = `${rawNcfMod || invRef}${invDate ? ` (${_formatIsoToDmy(invDate)})` : ''}`;
        metaLines.push({ text: `Ref. Documento: ${refText}`, bold: true });
    } else {
        metaLines.push({ text: 'Ref. Documento: Ajuste directo', bold: false });
    }

    const boxW = 87;
    const boxX = 114;
    const boxH = Math.max(32, 11 + metaLines.length * 4.3 + 2.5);

    doc.setFillColor(cardFill[0], cardFill[1], cardFill[2]);
    doc.setDrawColor(cardBorder[0], cardBorder[1], cardBorder[2]);
    doc.setLineWidth(0.35);
    doc.roundedRect(boxX, y, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(isEcf ? 8.6 : 9.5);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.text(docTitle, boxX + boxW / 2, y + 6, { align: 'center' });

    let metaY = y + 11.2;
    metaLines.forEach(ml => {
        doc.setFont('Helvetica', ml.bold ? 'bold' : 'normal');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        const wrapped = doc.splitTextToSize(ml.text, boxW - 7);
        doc.text(wrapped[0] || '', boxX + 3.5, metaY);
        metaY += 4.3;
    });

    y += Math.max(24, boxH) + 5;

    // --- 3. DATOS DEL CLIENTE Y MOTIVO LEGAL ---
    const clientNameLines = doc.splitTextToSize(`Cliente: ${note.client || 'Cliente General'}`, 87);
    const nitDisplay = resolvedNit || (isFiscal && /^(B01|E31)/.test(rawNcfMod) ? 'PENDIENTE (Obligatorio B01/E31)' : 'No especificado');
    const reasonPrefix = isFiscal ? 'Motivo DGII' : 'Motivo';
    const reasonLines = doc.splitTextToSize(`${reasonPrefix}: ${reasonStr}`, 86);
    const leftBlockH = 7 + clientNameLines.length * 4 + 4.5;
    const rightBlockH = 7 + reasonLines.length * 4 + (invDate ? 4.5 : 0);
    const clientBoxH = Math.max(19, leftBlockH, rightBlockH) + 2;

    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(15, y, 186, clientBoxH, 1.5, 1.5, 'FD');

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(isCredit ? 'DATOS DEL CLIENTE Y MOTIVO LEGAL' : 'DATOS DEL CLIENTE Y CONCEPTO LEGAL', 19, y + 5);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.text(clientNameLines, 19, y + 9.8);
    doc.text(`RNC / Cédula: ${nitDisplay}`, 19, y + 9.8 + clientNameLines.length * 4 + 0.5);

    doc.text(reasonLines, 110, y + 9.8);
    if (invDate) {
        const daysTxt = daysDiff !== null ? ` (${daysDiff} días)` : '';
        doc.text(`Factura Original: ${_formatIsoToDmy(invDate)}${daysTxt}`, 110, y + 9.8 + reasonLines.length * 4 + 0.5);
    }

    y += clientBoxH + 3.5;

    // Banner condicional DGII (>30 días Crédito o Motivo Exento Débito)
    if (over30Days) {
        doc.setFillColor(254, 243, 199);
        doc.setDrawColor(245, 158, 11);
        doc.roundedRect(15, y, 186, 8, 1.2, 1.2, 'FD');
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(146, 64, 14);
        doc.text(`Aviso DGII (>30 días — ${daysDiff} días): Acredita únicamente la base imponible; sin devolución de ITBIS (Norma 06-2018).`, 18, y + 5.2);
        y += 11;
    } else if (isExemptDebit) {
        doc.setFillColor(239, 246, 255);
        doc.setDrawColor(147, 197, 253);
        doc.roundedRect(15, y, 186, 8, 1.2, 1.2, 'FD');
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(30, 64, 175);
        doc.text('Tratamiento Fiscal DGII: Cargo financiero / concepto exento de ITBIS (0%) según motivo legal seleccionado.', 18, y + 5.2);
        y += 11;
    } else {
        y += 1.5;
    }

    // --- 4. TABLA ERP ESTRUCTURADA POR FILA (LOTE / CONCEPTO / CANT / PRECIO / ITBIS / SUBTOTAL) ---
    const drawTableHeader = () => {
        doc.setFillColor(accent[0], accent[1], accent[2]);
        doc.rect(15, y, 186, 7.5, 'F');
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(7.4);
        doc.setTextColor(255, 255, 255);
        doc.text('CÓDIGO / LOTE', 17, y + 5);
        doc.text('CONCEPTO / DESCRIPCIÓN', 40, y + 5);
        doc.text('CANT. (KG)', 125, y + 5, { align: 'right' });
        doc.text('PRECIO/KG', 149.5, y + 5, { align: 'right' });
        doc.text('ITBIS', 174, y + 5, { align: 'right' });
        doc.text('SUBTOTAL', 199.5, y + 5, { align: 'right' });
        y += 7.5;
    };
    drawTableHeader();

    items.forEach((it, idx) => {
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.8);
        const codeLines = doc.splitTextToSize(String(it.code || '—'), 21);
        const descLines = doc.splitTextToSize(String(it.description || '—'), 65);
        const maxLines = Math.max(codeLines.length, descLines.length, 1);
        const rowH = Math.max(6.2, maxLines * 3.8 + 2.4);

        if (y + rowH > 248) {
            doc.addPage();
            y = 18;
            drawTableHeader();
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(7.8);
        }

        if (idx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(15, y, 186, rowH, 'F');
        }

        doc.setTextColor(51, 65, 85);
        doc.setFont('Helvetica', 'bold');
        doc.text(codeLines, 17, y + 4.3);

        doc.setFont('Helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
        doc.text(descLines, 40, y + 4.3);

        const qtyText = (parseFloat(it.qty) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const priceText = safeFormatMoney(it.unitPrice || 0);
        const itbisText = (it.exempt || over30Days || isExemptDebit) ? 'Exento' : safeFormatMoney(it.itbis || 0);
        const subText = safeFormatMoney(it.subtotal || 0);

        doc.text(qtyText, 125, y + 4.3, { align: 'right' });
        doc.text(priceText, 149.5, y + 4.3, { align: 'right' });
        doc.setTextColor((it.exempt || over30Days || isExemptDebit) ? 100 : 30, 41, 59);
        doc.text(itbisText, 174, y + 4.3, { align: 'right' });
        doc.setFont('Helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(subText, 199.5, y + 4.3, { align: 'right' });

        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.15);
        doc.line(15, y + rowH, 201, y + rowH);
        y += rowH;
    });

    // --- 5. BLOQUE RESUMEN DE TOTALES + FIRMAS JUNTOS (evita página huérfana de solo firmas) ---
    if (y + 68 > 258) {
        doc.addPage();
        y = 20;
    } else {
        y += 6;
    }

    // Resumen operativo izquierda
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.roundedRect(15, y, 94, 29, 1.5, 1.5, 'FD');
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text('RESUMEN OPERATIVO DEL AJUSTE', 18.5, y + 5.5);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Total de Lotes / Ítems: ${items.length}`, 18.5, y + 11);
    doc.text(`Peso / Cantidad Total: ${totalWeight.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`, 18.5, y + 15.8);
    doc.text(`Condición Fiscal: ${isFiscal ? `Comprobante DGII (${ncfPrefix})` : 'Ajuste Interno (Sin NCF)'}`, 18.5, y + 20.6);
    const obsClean = String(note.concept || '').trim();
    if (obsClean && obsClean.length <= 120 && !obsClean.includes('\n') && !/^(?:Ítem|Item|Cargo)\s+(?:NC|ND)/i.test(obsClean)) {
        const obsLines = doc.splitTextToSize(`Obs: ${obsClean}`, 87);
        const obsLine = obsLines.length > 1 ? `${String(obsLines[0]).slice(0, -3).trimEnd()}...` : (obsLines[0] || '');
        doc.text(obsLine, 18.5, y + 25.4);
    }

    // Cuadro resumen financiero derecha (ancho 87mm — el signo -RD$/+RD$ jamás se parte)
    const sumX = 114;
    const sumW = 87;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(sumX, y, sumW, 29, 1.5, 1.5, 'FD');

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(51, 65, 85);
    doc.text('Subtotal Gravado:', sumX + 4, y + 5.8);
    doc.text(safeFormatMoney(subtotalGravado), sumX + sumW - 4, y + 5.8, { align: 'right' });

    doc.text('Subtotal Exento:', sumX + 4, y + 10.8);
    doc.text(safeFormatMoney(subtotalExento), sumX + sumW - 4, y + 10.8, { align: 'right' });

    doc.text('ITBIS (18%):', sumX + 4, y + 15.8);
    doc.text(safeFormatMoney(totalItbis), sumX + sumW - 4, y + 15.8, { align: 'right' });

    // Barra total final destacada en una sola línea
    doc.setFillColor(cardFill[0], cardFill[1], cardFill[2]);
    doc.setDrawColor(cardBorder[0], cardBorder[1], cardBorder[2]);
    doc.roundedRect(sumX, y + 19.2, sumW, 9.8, 1.2, 1.2, 'FD');

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.text(isCredit ? 'TOTAL ACREDITADO:' : 'TOTAL CARGADO:', sumX + 4, y + 25.4);
    doc.setFontSize(9.5);
    const signedTotal = `${isCredit ? '-' : '+'}${safeFormatMoney(grandTotal)}`;
    doc.text(signedTotal, sumX + sumW - 4, y + 25.4, { align: 'right' });

    y += 38;

    // --- 6. FIRMAS Y NOTA LEGAL CONDICIONAL ---
    if (y + 22 > 258) {
        doc.addPage();
        y = 24;
    }

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(22, y + 6, 86, y + 6);
    doc.line(128, y + 6, 194, y + 6);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Autorizado por (${String(companyName).slice(0, 26)})`, 54, y + 10.5, { align: 'center' });
    doc.text('Recibido Conforme (Cliente)', 161, y + 10.5, { align: 'center' });

    y += 16;
    doc.setFont('Helvetica', 'italic');
    doc.setFontSize(7.6);
    doc.setTextColor(100, 116, 139);
    const legalText = isFiscal
        ? (isCredit
            ? `Nota legal DGII: Este Comprobante Fiscal (${ncfPrefix}) modifica el monto facturado originalmente conforme al Decreto 254-06 y la Norma General 06-2018 de la DGII.${over30Days ? ' Emitido fuera del plazo de 30 días sin devolución de ITBIS.' : ''}`
            : `Nota legal DGII: Este Comprobante Fiscal (${ncfPrefix}) incrementa el valor de la factura de referencia conforme a las disposiciones vigentes de la DGII.`)
        : 'Nota administrativa: Documento de ajuste interno sin valor fiscal. No sustituye un Comprobante Fiscal (B04/B03/e-CF) autorizado por la DGII.';

    const legalLines = doc.splitTextToSize(legalText, 186);
    legalLines.forEach(line => {
        if (y + 4 > 261) {
            doc.addPage();
            y = 20;
        }
        doc.text(line, 15, y);
        y += 3.8;
    });

    // --- 7. PIE DE PÁGINA EN TODAS LAS PÁGINAS ---
    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        doc.text('un respiro al planeta, un residuo a la vez', 107.95, 267, { align: 'center' });
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(appBrandLabel, 107.95, 272, { align: 'center' });
        doc.text(`Página ${i} de ${totalPages}`, 200.9, 272, { align: 'right' });
    }

    const filePrefix = isCredit ? 'Nota_Credito' : 'Nota_Debito';
    const docLabel = isCredit ? 'Nota de Crédito' : 'Nota de Débito';
    deliverGenericPDF(doc, `${filePrefix}_${note.id || 'borrador'}.pdf`, docLabel);
}

// =============================================
// PDF: NOTA DE CRÉDITO (B04 / E34 / INTERNA - DGII)
// =============================================
function generateCreditNotePDF(creditNote) {
    _renderAdjustmentNotePDF(creditNote, 'credit', 'hecho con reciminsaapp: gestión integral de reciclaje');
}

// =============================================
// PDF: NOTA DE DÉBITO (B03 / E33 / INTERNA - DGII)
// =============================================
function generateDebitNotePDF(debitNote) {
    _renderAdjustmentNotePDF(debitNote, 'debit', 'hecho con reciminsaapp: gestión integral de reciclaje');
}

// =============================================
// PDF: REPORTE DE INGRESOS Y EGRESOS (FINANZAS)
// =============================================
function generateFinancePDF(type = 'ingreso', entriesInput = null) {
    const jsPDFConstructor = getJsPDFConstructor();
    if (!jsPDFConstructor) {
        if (typeof showToast === 'function') showToast('Error: jsPDF no está cargado', 'error');
        return;
    }

    const isIncome = type === 'ingreso';
    const baseKey = isIncome ? 'recim_ingresos' : 'recim_egresos';
    const storageKey = typeof userKey === 'function' ? userKey(baseKey) : baseKey;
    const entries = Array.isArray(entriesInput)
        ? entriesInput
        : JSON.parse(localStorage.getItem(storageKey) || '[]');

    const {
        companyName,
        companyRNC,
        companyTel,
        companyEmail,
        companyAddr,
        companyLogo
    } = getActiveCompanyProfileForPdf();

    const doc = new jsPDFConstructor({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    const accent = isIncome ? [22, 163, 74] : [220, 38, 38];
    const titleLabel = isIncome ? 'REPORTE DE INGRESOS' : 'REPORTE DE EGRESOS';
    const todayIso = new Date().toISOString().split('T')[0];

    let y = 15;

    // Header Emisor dinámico (Logo + Nombre + RNC + Tel + Dirección + Email)
    let finIssuerX = 15;
    if (companyLogo && (companyLogo.startsWith('data:image/') || companyLogo.includes('base64'))) {
        try {
            const fmt = (companyLogo.includes('image/jpeg') || companyLogo.includes('image/jpg')) ? 'JPEG' : 'PNG';
            let imgW = 18;
            let imgH = 18;
            try {
                if (typeof doc.getImageProperties === 'function') {
                    const props = doc.getImageProperties(companyLogo);
                    if (props && props.width > 0 && props.height > 0) {
                        imgW = props.width;
                        imgH = props.height;
                    }
                }
            } catch (_) {}
            const ratio = Math.min(18 / imgW, 18 / imgH);
            const drawW = +(imgW * ratio).toFixed(2);
            const drawH = +(imgH * ratio).toFixed(2);
            doc.addImage(companyLogo, fmt, 15, y, drawW, drawH);
            finIssuerX = Math.max(35, 15 + drawW + 3);
        } catch (_) {}
    }

    const finMaxW = Math.max(55, 118 - finIssuerX);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    const finCompLines = doc.splitTextToSize(String(companyName), finMaxW);
    doc.text(finCompLines[0] || 'RECIMINSA, SRL', finIssuerX, y + 5);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`RNC: ${companyRNC} | Tel: ${companyTel}`, finIssuerX, y + 10);
    if (companyAddr) {
        const finAddrLines = doc.splitTextToSize(String(companyAddr), finMaxW);
        doc.text(finAddrLines[0] || '', finIssuerX, y + 14.2);
    }
    if (companyEmail) doc.text(`Email: ${companyEmail}`, finIssuerX, y + 18.4);

    // Tarjeta de resumen superior derecha
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(122, y, 78.9, 24, 1.5, 1.5, 'FD');

    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.text(titleLabel, 161.45, y + 6, { align: 'center' });

    const grandTotal = entries.reduce((sum, e) => {
        const amt = typeof getConvertedAmount === 'function' ? getConvertedAmount(e.amount, e.currency) : (Number(e.amount) || 0);
        return sum + amt;
    }, 0);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(`Fecha de Emisión: ${todayIso}`, 126, y + 12.5);
    doc.text(`Registros: ${entries.length}`, 126, y + 17);
    doc.setFont('Helvetica', 'bold');
    doc.text(`Total: ${safeFormatMoney(grandTotal)}`, 126, y + 21.5);

    y += 32;

    const drawFinanceTableHeader = () => {
        doc.setFillColor(accent[0], accent[1], accent[2]);
        doc.rect(15, y, 185.9, 7.5, 'F');
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(255, 255, 255);
        doc.text('FECHA', 17, y + 5);
        doc.text('CATEGORÍA', 41, y + 5);
        doc.text('CONCEPTO', 71, y + 5);
        doc.text('NOTAS', 142, y + 5);
        doc.text('MONTO', 199, y + 5, { align: 'right' });
        y += 7.5;
    };

    drawFinanceTableHeader();

    if (entries.length === 0) {
        doc.setFont('Helvetica', 'italic');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`No hay registros de ${isIncome ? 'ingresos' : 'egresos'} almacenados hasta la fecha.`, 107.95, y + 12, { align: 'center' });
        y += 20;
    } else {
        entries.forEach((e, idx) => {
            const dateStr = String(e.date || todayIso).split('T')[0];
            const catStr = String(e.category || 'General');
            const conceptStr = String(e.concept || '—');
            const notesStr = String(e.notes || '—');
            const amtVal = Number(e.amount) || 0;
            const amtStr = `${isIncome ? '+' : '-'}${safeFormatMoney(amtVal)}`;

            const catLines = doc.splitTextToSize(catStr, 27);
            const conceptLines = doc.splitTextToSize(conceptStr, 68);
            const notesLines = doc.splitTextToSize(notesStr, 26);
            const maxLines = Math.max(catLines.length, conceptLines.length, notesLines.length, 1);
            const rowH = Math.max(maxLines * 4 + 3, 7.5);

            if (y + rowH > 248) {
                doc.addPage();
                y = 20;
                drawFinanceTableHeader();
            }

            if (idx % 2 === 1) {
                doc.setFillColor(248, 250, 252);
                doc.rect(15, y, 185.9, rowH, 'F');
            }
            doc.setDrawColor(241, 245, 249);
            doc.setLineWidth(0.15);
            doc.line(15, y + rowH, 200.9, y + rowH);

            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(7.8);
            doc.setTextColor(30, 41, 59);
            doc.text(dateStr, 17, y + 4.8);
            doc.text(catLines, 41, y + 4.8);
            doc.text(conceptLines, 71, y + 4.8);
            doc.setTextColor(100, 116, 139);
            doc.text(notesLines, 142, y + 4.8);

            doc.setFont('Helvetica', 'bold');
            doc.setTextColor(accent[0], accent[1], accent[2]);
            doc.text(amtStr, 199, y + 4.8, { align: 'right' });

            y += rowH;
        });
    }

    // Fila de Total General
    if (y + 18 > 252) {
        doc.addPage();
        y = 20;
    }
    y += 4;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.4);
    doc.line(15, y, 200.9, y);
    y += 6;
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.text(`TOTAL ${isIncome ? 'INGRESOS' : 'EGRESOS'}:`, 138, y, { align: 'right' });
    doc.text(safeFormatMoney(grandTotal), 199, y, { align: 'right' });

    // Pie de página con numeración en todas las páginas
    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        doc.text('un respiro al planeta, un residuo a la vez', 107.95, 267, { align: 'center' });
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('hecho con reciminsaapp: gestión integral de reciclaje', 107.95, 272, { align: 'center' });
        doc.text(`Página ${i} de ${totalPages}`, 200.9, 272, { align: 'right' });
    }

    const filePrefix = isIncome ? 'Ingresos' : 'Egresos';
    deliverGenericPDF(doc, `${filePrefix}_Reciminsa_${todayIso}.pdf`, filePrefix);
}

// Exportar globalmente
window.generateQuotePDF = generateQuotePDF;
window.generateDispatchPDF = generateDispatchPDF;
window.generateCreditNotePDF = generateCreditNotePDF;
window.generateDebitNotePDF = generateDebitNotePDF;
window.generateFinancePDF = generateFinancePDF;


/* ============================================================================
   COMPANY-LOOKUP.JS – Enriquecimiento Multi-Fuente para Empresas en RD
   Combina:
   1. Padrón Oficial DGII (Megaplus -> DirectorioRNC -> DominicanTech):
      RNC/Cédula, Razón Social, Nombre Comercial, Estado, RST, Actividad, Admin Local.
   2. OpenStreetMap Nominatim (countrycodes=do, extratags=1, addressdetails=1):
      Dirección física, Coordenadas GPS (lat/lng), Teléfono y Correo electrónico
      cuando la empresa tiene ficha pública registrada en OpenStreetMap.
   ============================================================================ */

const https = require('https');

const DGII_FALLBACK_TOKEN = 'dgii_41346f9633e04c1287001ec8aa0fde4b';
const NOMINATIM_UA = 'ReciminsaApp/1.18.0 (soporte@reciminsa.do)';

const LEGAL_STOPWORDS = new Set([
  'srl', 'sa', 'eirl', 'cxa', 'sas', 'inc', 'ltd', 'llc', 'cia', 'por', 'de', 'del',
  'la', 'las', 'el', 'los', 'y', 'en', 'con', 'para', 'rd', 'do', 'republica', 'dominicana'
]);

function httpsGetJson(urlStr, headers = {}, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    try {
      const u = new URL(urlStr);
      const req = https.get(
        {
          hostname: u.hostname,
          port: u.port || 443,
          path: u.pathname + u.search,
          timeout: timeoutMs,
          headers: {
            Accept: 'application/json',
            'User-Agent': NOMINATIM_UA,
            ...headers
          }
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => {
            raw += c;
            if (raw.length > 2 * 1024 * 1024) {
              req.destroy();
              finish({ ok: false, status: 413, data: null });
            }
          });
          res.on('end', () => {
            let parsed = null;
            try { parsed = raw ? JSON.parse(raw) : null; } catch (_) {}
            finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: parsed });
          });
        }
      );
      req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 408, data: null }); });
      req.on('error', () => finish({ ok: false, status: 0, data: null }));
    } catch (_) {
      finish({ ok: false, status: 0, data: null });
    }
  });
}

function normalizeTokens(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !LEGAL_STOPWORDS.has(tok));
}

function cleanCompanyNameForGeo(name) {
  const tokens = normalizeTokens(name);
  return tokens.join(' ').trim();
}

function formatOsmAddress(item) {
  if (!item) return '';
  const addr = item.address || {};
  const parts = [];
  if (addr.road) {
    parts.push(addr.house_number ? `${addr.road} #${addr.house_number}` : addr.road);
  }
  const barrio = addr.neighbourhood || addr.suburb || addr.quarter || addr.residential;
  if (barrio) parts.push(barrio);
  const city = addr.city || addr.town || addr.municipality || addr.village || addr.state_district;
  if (city && !parts.includes(city)) parts.push(city);
  if (addr.state && addr.state !== city) parts.push(addr.state);
  if (parts.length >= 2) return parts.join(', ');
  return String(item.display_name || '').trim();
}

async function queryDgiiMegaplus(query, cleanId, isDirect) {
  const url = isDirect
    ? `https://rnc.megaplus.com.do/api/consulta?rnc=${encodeURIComponent(cleanId)}`
    : `https://rnc.megaplus.com.do/api/consulta/nombres?buscar=${encodeURIComponent(query)}`;
  const r = await httpsGetJson(url, {}, 5500);
  if (!r.ok || !r.data || r.data.error) return null;

  const item = isDirect
    ? r.data
    : (Array.isArray(r.data.resultados) && r.data.resultados.length > 0 ? r.data.resultados[0] : null);
  if (!item || !(item.nombre_razon_social || item.nombre_comercial)) return null;

  return {
    rnc: String(item.cedula_rnc || cleanId || '').replace(/\D/g, ''),
    formattedRnc: item.cedula_rnc || cleanId || '',
    name: String(item.nombre_razon_social || item.nombre_comercial || '').trim(),
    tradeName: String(item.nombre_comercial || '').trim(),
    activity: String(item.actividad_economica || '').trim(),
    adminLocal: String(item.administracion_local || '').trim(),
    isRST: String(item.regimen_de_pagos || '').toUpperCase().includes('RST'),
    status: String(item.estado || 'ACTIVO').trim(),
    isElectronic: String(item.facturador_electronico || '').toUpperCase() === 'SI',
    dgiiSource: 'DGII:Megaplus'
  };
}

async function queryDgiiDirectorioRnc(cleanId) {
  if (!cleanId || (cleanId.length !== 9 && cleanId.length !== 11)) return null;
  const r = await httpsGetJson(`https://api.directoriornc.com/api/DGII/${encodeURIComponent(cleanId)}`, {}, 5000);
  if (!r.ok || !r.data || !(r.data.nombreCompleto || r.data.nombreComercial)) return null;
  return {
    rnc: String(r.data.rnc || cleanId).replace(/\D/g, ''),
    formattedRnc: String(r.data.rnc || cleanId),
    name: String(r.data.nombreCompleto || r.data.nombreComercial || '').trim(),
    tradeName: String(r.data.nombreComercial || '').trim(),
    activity: String(r.data.actividad || '').trim(),
    adminLocal: '',
    isRST: String(r.data.categoria || '').toUpperCase().includes('RST'),
    status: String(r.data.estado || 'ACTIVO').trim(),
    isElectronic: false,
    dgiiSource: 'DGII:DirectorioRNC'
  };
}

async function queryDgiiDominicanTech(query, cleanId, isDirect) {
  const url = isDirect
    ? `https://api-dgii.dominicantechnology.com/api/v1/rnc/${encodeURIComponent(cleanId)}`
    : `https://api-dgii.dominicantechnology.com/api/v1/buscardgi?q=${encodeURIComponent(query)}`;
  const r = await httpsGetJson(url, { Authorization: `Bearer ${DGII_FALLBACK_TOKEN}` }, 5500);
  if (!r.ok || !r.data || !r.data.exito || !r.data.data) return null;
  const item = Array.isArray(r.data.data) ? r.data.data[0] : r.data.data;
  if (!item || !(item.razon_social || item.nombre || item.nombre_comercial)) return null;
  return {
    rnc: String(item.rnc || cleanId || '').replace(/\D/g, ''),
    formattedRnc: String(item.rnc || cleanId || ''),
    name: String(item.razon_social || item.nombre || item.nombre_comercial || '').trim(),
    tradeName: String(item.nombre_comercial || '').trim(),
    activity: String(item.actividad_economica || '').trim(),
    adminLocal: '',
    isRST: String(item.regimen_pago || '').toUpperCase().includes('RST'),
    status: String(item.estado || 'ACTIVO').trim(),
    isElectronic: false,
    dgiiSource: 'DGII:DominicanTech'
  };
}

function formatPhotonAddress(props) {
  if (!props) return '';
  const parts = [];
  if (props.street) {
    parts.push(props.housenumber ? `${props.street} #${props.housenumber}` : props.street);
  }
  const barrio = props.locality || props.district;
  if (barrio && !parts.includes(barrio)) parts.push(barrio);
  if (props.city && !parts.includes(props.city)) parts.push(props.city);
  if (props.state && props.state !== props.city && !parts.includes(props.state)) parts.push(props.state);
  return parts.join(', ').trim();
}

async function fetchOsmObjectTags(osmType, osmId) {
  const kind = osmType === 'W' ? 'way' : (osmType === 'R' ? 'relation' : 'node');
  if (!osmId) return {};
  const r = await httpsGetJson(`https://api.openstreetmap.org/api/0.6/${kind}/${encodeURIComponent(osmId)}.json`, {}, 3500);
  if (!r.ok || !r.data || !Array.isArray(r.data.elements) || !r.data.elements[0]) return {};
  return r.data.elements[0].tags && typeof r.data.elements[0].tags === 'object' ? r.data.elements[0].tags : {};
}

async function enrichViaPhotonAndOsmApi(term, targetTokens) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(term)}&lat=18.486&lon=-69.931&limit=8`;
  const r = await httpsGetJson(url, {}, 5000);
  if (!r.ok || !r.data || !Array.isArray(r.data.features) || r.data.features.length === 0) return null;

  const matched = r.data.features.filter((f) => {
    const props = f && f.properties ? f.properties : {};
    if (String(props.countrycode || '').toUpperCase() !== 'DO') return false;
    const placeTokens = new Set(normalizeTokens(props.name || ''));
    if (placeTokens.size === 0) return false;
    let hits = 0;
    for (const tok of targetTokens) {
      if (placeTokens.has(tok)) hits++;
    }
    const ratio = hits / targetTokens.length;
    return hits >= Math.min(2, targetTokens.length) || ratio >= 0.65;
  });

  if (matched.length === 0) return null;

  let bestAddress = '';
  let bestPhone = '';
  let bestEmail = '';
  let bestWebsite = '';
  let bestLat = null;
  let bestLng = null;

  for (const f of matched) {
    const props = f.properties || {};
    const coords = Array.isArray(f.geometry && f.geometry.coordinates) ? f.geometry.coordinates : null;
    if (!bestAddress) bestAddress = formatPhotonAddress(props);
    if (bestLat === null && coords && coords.length >= 2) {
      bestLng = Number(coords[0]);
      bestLat = Number(coords[1]);
    }
  }

  // Enriquecer teléfono, correo y sitio web consultando etiquetas OSM v0.6 en paralelo (máx 6 coincidencias)
  const tagList = await Promise.all(
    matched.slice(0, 6).map((f) => fetchOsmObjectTags(f.properties?.osm_type, f.properties?.osm_id))
  );

  for (const tags of tagList) {
    if (!bestPhone) {
      bestPhone = String(tags.phone || tags['contact:phone'] || tags['phone:mobile'] || tags['contact:mobile'] || '').trim();
    }
    if (!bestEmail) {
      bestEmail = String(tags.email || tags['contact:email'] || '').trim();
    }
    if (!bestWebsite) {
      bestWebsite = String(tags.website || tags['contact:website'] || '').trim();
    }
    if (!bestAddress && (tags['addr:street'] || tags['addr:full'])) {
      const p = [tags['addr:street'] ? (tags['addr:housenumber'] ? `${tags['addr:street']} #${tags['addr:housenumber']}` : tags['addr:street']) : tags['addr:full'], tags['addr:city']].filter(Boolean);
      if (p.length) bestAddress = p.join(', ');
    }
  }

  if (bestAddress || bestPhone || bestEmail || bestLat !== null) {
    return {
      address: bestAddress,
      phone: bestPhone,
      email: bestEmail,
      website: bestWebsite,
      lat: Number.isFinite(bestLat) ? bestLat : null,
      lng: Number.isFinite(bestLng) ? bestLng : null,
      osmSource: 'OSM:Photon+API'
    };
  }
  return null;
}

async function enrichFromOpenStreetMapDR(searchNames = []) {
  const candidates = Array.from(
    new Set(
      searchNames
        .map((n) => cleanCompanyNameForGeo(n))
        .filter((s) => s && s.length >= 3)
    )
  ).slice(0, 2);

  for (const term of candidates) {
    const targetTokens = normalizeTokens(term);
    if (targetTokens.length === 0) continue;

    // 1) Photon + OSM v0.6 API (amigable con servidores en la nube como Render)
    const photonRes = await enrichViaPhotonAndOsmApi(term, targetTokens);
    if (photonRes) return photonRes;

    // 2) Fallback directo Nominatim RD
    const url =
      `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=do` +
      `&addressdetails=1&extratags=1&limit=5&q=${encodeURIComponent(term)}`;
    const r = await httpsGetJson(url, {}, 4500);
    if (!r.ok || !Array.isArray(r.data) || r.data.length === 0) continue;

    // Score matches strictly so we never bind an unrelated street/POI
    const matched = r.data.filter((place) => {
      const placeTokens = new Set([
        ...normalizeTokens(place.name || ''),
        ...normalizeTokens((place.display_name || '').split(',')[0] || '')
      ]);
      if (placeTokens.size === 0) return false;
      let hits = 0;
      for (const tok of targetTokens) {
        if (placeTokens.has(tok)) hits++;
      }
      const ratio = hits / targetTokens.length;
      return hits >= Math.min(2, targetTokens.length) || ratio >= 0.65;
    });

    if (matched.length === 0) continue;

    let bestAddress = '';
    let bestPhone = '';
    let bestEmail = '';
    let bestWebsite = '';
    let bestLat = null;
    let bestLng = null;

    for (const m of matched) {
      const tags = m.extratags && typeof m.extratags === 'object' ? m.extratags : {};
      if (!bestAddress) bestAddress = formatOsmAddress(m);
      if (bestLat === null && m.lat && m.lon) {
        bestLat = Number(m.lat);
        bestLng = Number(m.lon);
      }
      if (!bestPhone) {
        bestPhone = String(tags.phone || tags['contact:phone'] || tags['phone:mobile'] || tags['contact:mobile'] || '').trim();
      }
      if (!bestEmail) {
        bestEmail = String(tags.email || tags['contact:email'] || '').trim();
      }
      if (!bestWebsite) {
        bestWebsite = String(tags.website || tags['contact:website'] || '').trim();
      }
    }

    if (bestAddress || bestPhone || bestEmail || bestLat !== null) {
      return {
        address: bestAddress,
        phone: bestPhone,
        email: bestEmail,
        website: bestWebsite,
        lat: Number.isFinite(bestLat) ? bestLat : null,
        lng: Number.isFinite(bestLng) ? bestLng : null,
        osmSource: 'OSM:Nominatim'
      };
    }
  }

  return null;
}

async function lookupCompanyFullInfo(rawQuery, opts = {}) {
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed) {
    return { ok: false, found: false, error: 'Parámetro rnc o q requerido' };
  }

  const cleanId = trimmed.replace(/\D/g, '');
  const isDirect = cleanId.length === 9 || cleanId.length === 11;

  // 1. Padrón Oficial DGII (3 proveedores con failover)
  let dgii = await queryDgiiMegaplus(trimmed, cleanId, isDirect);
  if (!dgii && isDirect) {
    dgii = await queryDgiiDirectorioRnc(cleanId);
  }
  if (!dgii) {
    dgii = await queryDgiiDominicanTech(trimmed, cleanId, isDirect);
  }

  // 2. Enriquecimiento público (Dirección, Teléfono, Correo y Coordenadas GPS) vía OpenStreetMap RD
  const namesToEnrich = [];
  if (dgii && dgii.tradeName && dgii.tradeName.length >= 3) namesToEnrich.push(dgii.tradeName);
  if (dgii && dgii.name) namesToEnrich.push(dgii.name);
  if (!isDirect) namesToEnrich.push(trimmed);

  const osm = opts.skipEnrich ? null : await enrichFromOpenStreetMapDR(namesToEnrich);

  if (!dgii && !osm) {
    return { ok: true, found: false, query: trimmed };
  }

  const sources = [];
  if (dgii && dgii.dgiiSource) sources.push(dgii.dgiiSource);
  if (osm && osm.osmSource) sources.push(osm.osmSource);

  return {
    ok: true,
    found: true,
    rnc: (dgii && dgii.rnc) || (isDirect ? cleanId : ''),
    formattedRnc: (dgii && dgii.formattedRnc) || (isDirect ? cleanId : ''),
    name: (dgii && dgii.name) || (!isDirect ? trimmed : ''),
    tradeName: (dgii && dgii.tradeName) || '',
    address: (osm && osm.address) || '',
    phone: (osm && osm.phone) || '',
    email: (osm && osm.email) || '',
    website: (osm && osm.website) || '',
    lat: osm ? osm.lat : null,
    lng: osm ? osm.lng : null,
    activity: (dgii && dgii.activity) || '',
    adminLocal: (dgii && dgii.adminLocal) || '',
    isRST: Boolean(dgii && dgii.isRST),
    status: (dgii && dgii.status) || 'ACTIVO',
    isElectronic: Boolean(dgii && dgii.isElectronic),
    source: sources.join(' + ') || 'API',
    sources
  };
}

/**
 * Geocodificador rápido de direcciones o lugares en República Dominicana (para Puntos de Recolección)
 */
async function geocodeAddressDR(rawAddress) {
  const q = String(rawAddress || '').trim();
  if (q.length < 3) return [];

  // 1) Photon (Komoot OSM mirror) primero para evitar bloqueos por IP en servidores cloud
  const pUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=18.486&lon=-69.931&limit=6`;
  const pr = await httpsGetJson(pUrl, {}, 4500);
  if (pr.ok && pr.data && Array.isArray(pr.data.features)) {
    const doFeats = pr.data.features.filter((f) => String(f?.properties?.countrycode || '').toUpperCase() === 'DO');
    if (doFeats.length > 0) {
      return doFeats.map((f) => {
        const props = f.properties || {};
        const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [];
        return {
          name: props.name || props.street || q,
          address: formatPhotonAddress(props) || props.name || q,
          lat: Number(coords[1]),
          lng: Number(coords[0]),
          phone: '',
          email: ''
        };
      }).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
    }
  }

  // 2) Fallback Nominatim RD
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=do` +
    `&addressdetails=1&extratags=1&limit=5&q=${encodeURIComponent(q)}`;
  const r = await httpsGetJson(url, {}, 5000);
  if (!r.ok || !Array.isArray(r.data)) return [];
  return r.data.map((m) => {
    const tags = m.extratags && typeof m.extratags === 'object' ? m.extratags : {};
    return {
      name: m.name || (m.display_name || '').split(',')[0] || q,
      address: formatOsmAddress(m),
      lat: Number(m.lat),
      lng: Number(m.lon),
      phone: String(tags.phone || tags['contact:phone'] || '').trim(),
      email: String(tags.email || tags['contact:email'] || '').trim()
    };
  }).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
}

module.exports = {
  lookupCompanyFullInfo,
  geocodeAddressDR
};

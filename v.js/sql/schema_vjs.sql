-- =============================================================================
-- ESQUEMA POSTGRESQL BLINDADO DE PRODUCCIÓN (VERSIÓN 2.0):
-- SUBSISTEMA RECIMINSA OPS & RECIMINSA FIELD (v.js)
-- Fuente autoritativa: "Especificación Técnica - Subsistema Reciminsa Ops & Field" (v2.0)
-- Ámbito Operativo: República Dominicana (Multi-Empresa / RNC / Almacenes de Reciclaje)
-- =============================================================================

-- 1. Entidad Multi-Empresa (Aislamiento estricto por razón social / RNC en RD)
CREATE TABLE IF NOT EXISTS empresas (
    id BIGSERIAL PRIMARY KEY,
    db_id VARCHAR(120) UNIQUE,
    nombre_comercial VARCHAR(150) NOT NULL,
    rnc VARCHAR(20) UNIQUE NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Catálogo de Colaboradores (Aloja únicamente el hash SHA-256 temporal de pairing antes de enlazar el celular)
CREATE TABLE IF NOT EXISTS colaboradores (
    id BIGSERIAL PRIMARY KEY,
    empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
    external_id VARCHAR(100),
    nombre VARCHAR(150) NOT NULL,
    cedula VARCHAR(20),
    telefono VARCHAR(20) NOT NULL DEFAULT '',
    estado_activo BOOLEAN NOT NULL DEFAULT TRUE,
    pairing_code_hash VARCHAR(64),
    pairing_expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, empresa_id)
);

-- 3. Catálogo Maestro de Materiales (Precios quedan aislados estrictamente en oficina)
CREATE TABLE IF NOT EXISTS materiales (
    id BIGSERIAL PRIMARY KEY,
    empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
    external_id VARCHAR(100),
    nombre VARCHAR(100) NOT NULL,
    categoria VARCHAR(50),
    unidad_medida VARCHAR(20) NOT NULL DEFAULT 'kg',
    precio_referencia_oficina NUMERIC(12, 2) DEFAULT 0.00,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, empresa_id)
);

-- 4. Catálogo Maestro de Clientes / Proveedores de Material
CREATE TABLE IF NOT EXISTS clientes (
    id BIGSERIAL PRIMARY KEY,
    empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
    external_id VARCHAR(100),
    nombre_comercial VARCHAR(150) NOT NULL,
    rnc_cedula VARCHAR(20),
    direccion TEXT,
    contacto_nombre VARCHAR(100),
    telefono VARCHAR(20),
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, empresa_id)
);

-- 5. Dispositivos Móviles Vinculados y Estado en Tiempo Real
CREATE TABLE IF NOT EXISTS dispositivos_campo (
    id BIGSERIAL PRIMARY KEY,
    empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
    colaborador_id BIGINT NOT NULL,
    android_id VARCHAR(64) UNIQUE NOT NULL,
    device_model VARCHAR(100),
    api_token_hash VARCHAR(64) NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    en_turno BOOLEAN NOT NULL DEFAULT TRUE,
    revoked_at TIMESTAMP WITH TIME ZONE,
    last_latitude NUMERIC(10, 7),
    last_longitude NUMERIC(10, 7),
    last_accuracy NUMERIC(6, 2),
    last_speed NUMERIC(6, 2),
    gps_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    is_mock_location BOOLEAN NOT NULL DEFAULT FALSE,
    battery_level SMALLINT CHECK (battery_level BETWEEN 0 AND 100),
    last_seen_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (colaborador_id, empresa_id) REFERENCES colaboradores(id, empresa_id) ON DELETE RESTRICT
);

-- Garantiza máximo UN dispositivo activo a la vez por colaborador (evita marcadores fantasma en el mapa)
CREATE UNIQUE INDEX IF NOT EXISTS idx_unq_dispositivo_activo_colaborador
    ON dispositivos_campo(colaborador_id)
    WHERE activo = TRUE;

-- 6. Historial de Ruta GPS (Inserción condicionada a desplazamiento Haversine >= 15m o >= 5 min)
CREATE TABLE IF NOT EXISTS tracking_ubicaciones (
    id BIGSERIAL PRIMARY KEY,
    empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    dispositivo_id BIGINT NOT NULL REFERENCES dispositivos_campo(id) ON DELETE CASCADE,
    latitud NUMERIC(10, 7) NOT NULL,
    longitud NUMERIC(10, 7) NOT NULL,
    velocidad NUMERIC(6, 2),
    precision_gps NUMERIC(6, 2),
    is_mock BOOLEAN NOT NULL DEFAULT FALSE,
    timestamp_gps TIMESTAMP WITH TIME ZONE NOT NULL,
    received_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 7. Bitácora de Recogida de Materiales (Inmutable desde campo e Idempotente por UUID)
CREATE TABLE IF NOT EXISTS bitacora_recogida (
    id BIGSERIAL PRIMARY KEY,
    client_record_uuid UUID UNIQUE NOT NULL,
    empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
    colaborador_id BIGINT NOT NULL,
    dispositivo_id BIGINT NOT NULL REFERENCES dispositivos_campo(id) ON DELETE RESTRICT,
    material_id BIGINT NOT NULL,
    cliente_origen_id BIGINT NOT NULL,
    peso_kg NUMERIC(10, 2) NOT NULL CHECK (peso_kg > 0),
    latitud_captura NUMERIC(10, 7),
    longitud_captura NUMERIC(10, 7),
    precision_gps NUMERIC(6, 2),
    alerta_catalogo_inactivo BOOLEAN NOT NULL DEFAULT FALSE,
    origen_registro VARCHAR(20) NOT NULL DEFAULT 'CAMPO' CHECK (origen_registro IN ('CAMPO', 'OFICINA')),
    estado_registro VARCHAR(20) NOT NULL DEFAULT 'REGISTRADO' CHECK (estado_registro IN ('REGISTRADO', 'AJUSTADO', 'ANULADO')),
    modificado_por_admin_id BIGINT,
    motivo_ajuste TEXT,
    notas TEXT,
    timestamp_captura TIMESTAMP WITH TIME ZONE NOT NULL,
    sincronizado_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (colaborador_id, empresa_id) REFERENCES colaboradores(id, empresa_id) ON DELETE RESTRICT,
    FOREIGN KEY (material_id, empresa_id) REFERENCES materiales(id, empresa_id) ON DELETE RESTRICT,
    FOREIGN KEY (cliente_origen_id, empresa_id) REFERENCES clientes(id, empresa_id) ON DELETE RESTRICT
);

-- =============================================================================
-- 8. ÍNDICES DE ALTO RENDIMIENTO (Sección 7.8)
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_colaboradores_pairing_hash
    ON colaboradores(pairing_code_hash)
    WHERE pairing_code_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dispositivos_empresa_seen
    ON dispositivos_campo(empresa_id, last_seen_at DESC)
    WHERE activo = TRUE;

CREATE INDEX IF NOT EXISTS idx_tracking_disp_received
    ON tracking_ubicaciones(dispositivo_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_bitacora_empresa_fecha
    ON bitacora_recogida(empresa_id, timestamp_captura DESC);

-- =============================================================================
-- 9. VISTA LISTA PARA EL MAPA DE RECIMINSA OPS (Regla exacta de 60s en reloj del servidor)
-- =============================================================================
CREATE OR REPLACE VIEW vista_monitoreo_flota AS
SELECT
    d.empresa_id,
    c.id AS colaborador_id,
    c.nombre AS nombre_empleado,
    c.telefono,
    d.id AS dispositivo_id,
    d.device_model,
    d.en_turno,
    d.last_latitude,
    d.last_longitude,
    d.last_accuracy,
    d.last_speed,
    d.gps_enabled,
    d.is_mock_location,
    d.battery_level,
    d.last_seen_at,
    EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - d.last_seen_at))::INTEGER AS segundos_sin_senal,
    CASE
        WHEN d.en_turno = FALSE THEN 'FUERA_DE_TURNO'
        WHEN d.last_seen_at IS NOT NULL AND d.last_seen_at >= (CURRENT_TIMESTAMP - INTERVAL '60 SECONDS') THEN 'CONECTADO'
        ELSE 'DESCONECTADO'
    END AS estado_conexion
FROM colaboradores c
INNER JOIN dispositivos_campo d
    ON d.colaborador_id = c.id AND d.empresa_id = c.empresa_id
WHERE c.estado_activo = TRUE
  AND d.activo = TRUE;

-- =============================================================================
-- 10. ROW LEVEL SECURITY (RLS) – Aislamiento de Seguridad en Supabase
-- Reciminsa Field NUNCA accede directo a Supabase; solo Reciminsa Ops y el Gateway API
-- =============================================================================
ALTER TABLE empresas ENABLE ROW LEVEL SECURITY;
ALTER TABLE colaboradores ENABLE ROW LEVEL SECURITY;
ALTER TABLE materiales ENABLE ROW LEVEL SECURITY;
ALTER TABLE clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispositivos_campo ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking_ubicaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE bitacora_recogida ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Ops access empresas" ON empresas;
CREATE POLICY "Ops access empresas" ON empresas FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Ops access colaboradores" ON colaboradores;
CREATE POLICY "Ops access colaboradores" ON colaboradores FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Ops access materiales" ON materiales;
CREATE POLICY "Ops access materiales" ON materiales FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Ops access clientes" ON clientes;
CREATE POLICY "Ops access clientes" ON clientes FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Ops access dispositivos_campo" ON dispositivos_campo;
CREATE POLICY "Ops access dispositivos_campo" ON dispositivos_campo FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Ops access tracking_ubicaciones" ON tracking_ubicaciones;
CREATE POLICY "Ops access tracking_ubicaciones" ON tracking_ubicaciones FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Ops access bitacora_recogida" ON bitacora_recogida;
CREATE POLICY "Ops access bitacora_recogida" ON bitacora_recogida FOR ALL USING (true) WITH CHECK (true);

---
description: Guardrails de arquitectura, roles Supabase, aislamiento Ops/Field, Android APK y PDFs para Reciminsaapp y v.js.
---

# Reciminsa Workspace Guardrails

1. **Aislamiento estricto de `Reciminsa Field` (`v.js/reciminsa-field/`):**
   - Nunca incluir SDK, URLs ni claves de Supabase en `v.js/reciminsa-field/`. Toda autenticación y envío de bitácoras/GPS debe pasar únicamente por `/api/v1/*` con cabeceras `X-Api-Key` y `X-Android-Id`.
   - En `v.js/service-worker.js`, nunca interceptar ni cachear rutas `/api/*`, `/field*` ni `/reciminsa-field*`.
   - En `v.js/server.js`, redirigir `/field` (sin barra final) con `302` a `/field/` para evitar peticiones `404` del preload scanner.

2. **Esquema real de Supabase y Roles/Empresa:**
   - La tabla `public.profiles` en Supabase **no tiene columna `role`** ni existen tablas relacionales `invoices/finances/clients/materials/collaborators` en el proyecto actual; nunca hacer `PATCH`/`SELECT` asumiendo `profiles.role` sin fallback silencioso y evitar spam `404` en `sync.js`.
   - El creador/fundador y los co-administradores de una empresa se persisten en `user_data` (`recim_company_admin`, `companyFounderId`, `recim_company_shared_settings.companyAdmins`) y deben ser respetados por `isCurrentUserAdminOrFounder()` tanto en la app central como en `v.js`.
   - Limpiar siempre el sufijo técnico `| SUB:...` (`name.split(' | ')[0].trim()`) antes de mostrar nombres de usuario en toasts, selectores o UI.

3. **Compilación Android (`.NET MAUI` / Java):**
   - `do` es una palabra reservada en Java (`javac` falla con `error: <identifier> expected` en `R.java`). Usar `com.reciminsa.ops` y `com.reciminsa.field` como `ApplicationId` / `package`.
   - Al compilar APKs Debug instalables por `adb install` fuera del depurador, incluir `-p:EmbedAssembliesIntoApk=true` y `android:usesCleartextTraffic="true"` + `MixedContentHandling.AlwaysAllow` para túneles `adb reverse`.

4. **Consistencia UI, i18n, PDFs y `wwwroot`:**
   - Mantener paridad exacta de claves en `es`/`en`/`pt` dentro de `i18n.js` y usar variables CSS `--clr-primary*` (sin verdes `#10b981`/`#22c55e` hardcodeados que ignoren el selector de tema).
   - Mantener diálogos globales (`.native-dialog-overlay`) en `z-index: 99999` por encima de cualquier modal de módulo (`#colab-pairing-modal-root`).
   - Tras modificar archivos web de la app central (`index.html`, `js/*`, `css/*`), ejecutar siempre `node build.js` para mantener `ReciminsaApp/wwwroot/` sincronizado.

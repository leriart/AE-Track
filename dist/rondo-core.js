
/* ============================================================================
   Rondo — arquitectura

   - Una sola IIFE, modo estricto.
   - El estado vive en un objeto APP (auditable y consistente).
   - Las funciones se declaran una sola vez; cero warnings de ESLint.
   - Sin emojis: solo Unicode (◉ ◎ × △ ◆ ◇ ✓ ⚑ ⌖ ⧗ ↻ ⇩ ⌂ ↦ ↤ ⓘ ▂▄▆█ ☾ ☼ ⎘ ⌫ ⤢ ⤡ ⚙).
   - Reentrante: si la API de Wialon no está lista, avisa y reintenta.
   ============================================================================ */

'use strict';
    /* ============================== SECTOR BASE ==============================
     * Contexto/peticiones, migracion, iconos, idioma, version, almacenamiento,
     * valores por defecto, utilidades, estado (APP), helpers de DOM y API de
     * Wialon.
     *
     * Todo el script comparte un UNICO ambito (los @require se concatenan),
     * asi que estos identificadores estan disponibles para el resto de partes.
     * No renombrar ni eliminar sin revisar quien los usa.
     * ====================================================================== */
    /* ====================== CONTEXTO Y PETICIONES ======================
     * Desde la 5.12.2 el script declara @grant GM_xmlhttpRequest para poder
     * llamar a las APIs de IA (que no mandan cabeceras CORS) sin que el
     * navegador corte la peticion. Con ese grant el script corre en el
     * sandbox del gestor de userscripts, asi que:
     *
     *   - La API de Wialon (global `wialon`) vive en el window REAL de la
     *     pagina. La tomamos de `unsafeWindow` cuando exista (Tampermonkey y
     *     Violentmonkey lo exponen con grants) y caemos a `window`.
     *   - `window.localStorage`/`document`/etc. siguen funcionando porque el
     *     sandbox los proxea.
     *
     * `httpRequest()` usa GM_xmlhttpRequest si esta disponible (salta CORS y
     * CSP) y cae a `fetch` si no (por ejemplo con @grant none en algun
     * gestor que no lo exponga).
     */
    const PAGE = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

    // v6.0.14: metadatos de la plataforma (Wialon / AE-Track). El CMS publica
    // un objeto global cuyo nombre lleva un hash que cambia entre instalaciones
    // (p. ej. window._c59ac2e84d82e8bffef6), asi que lo localizamos por su
    // FORMA y no por su nombre. De ahi salen el nombre del sitio, la URL de la
    // API, el idioma y las variables del skin (colores): asi Rondo puede
    // heredar la identidad visual de la plataforma.
    let _rxMeta = null;
    function rxPlataformaMeta() {
        // No se cachea el fallo: con @run-at document-end la plataforma puede
        // publicar su objeto global un instante despues. Antes se guardaba
        // "no existe" para siempre y se perdian skin, acento, idioma y API
        // hasta recargar la pagina.
        if (_rxMeta) return _rxMeta;
        try {
            const claves = Object.keys(PAGE);
            for (let i = 0; i < claves.length; i++) {
                const k = claves[i];
                if (k.charAt(0) !== '_') continue;
                let o = null;
                try { o = PAGE[k]; } catch (_) { continue; }
                if (o && typeof o === 'object' && (o.api_url || o.wialon_sdk_url) && o._skin_data) { _rxMeta = o; break; }
            }
        } catch (_) { /* noop */ }
        return _rxMeta || null;
    }
    function rxPlatVar(nombre) {
        try {
            const m = rxPlataformaMeta();
            const v = m && m._skin_data && m._skin_data.major && m._skin_data.major.data && m._skin_data.major.data.variables;
            return (v && v[nombre]) ? String(v[nombre]) : '';
        } catch (_) { return ''; }
    }
    // Acento del skin de la plataforma (barra activa, pestaña activa o boton).
    function rxPlatAcento() {
        const cand = ['horizontal-bar-item-active-background', 'tabs-item-text-color', 'button-color', 'execute-button-background'];
        for (let i = 0; i < cand.length; i++) {
            const v = rxPlatVar(cand[i]);
            if (/^#[0-9a-fA-F]{6}$/.test(v)) return v;
        }
        return '';
    }
    function rxPlatNombre() {
        const m = rxPlataformaMeta();
        return (m && (m.title || m.site_name || m.copyright_text)) || '';
    }
    function rxPlatApiUrl() {
        const m = rxPlataformaMeta();
        return (m && (m.api_url || m.wialon_sdk_url)) || '';
    }
    function rxPlatIdioma() {
        const m = rxPlataformaMeta();
        return (m && (m.http_lang || '')) || '';
    }
    function rxPlatSkin() {
        const m = rxPlataformaMeta();
        return (m && (m.skin || m.site_name || '')) || '';
    }
    function rxPlatWebgis() {
        const m = rxPlataformaMeta();
        return (m && m.allow_webgis != null) ? String(m.allow_webgis) : '';
    }
    function rxPlatPosDefecto() {
        const m = rxPlataformaMeta();
        return (m && m.default_pos) || '';
    }
    // true si la pantalla de login de la plataforma esta visible (la app aun
    // no esta montada). Sirve para avisar "inicia sesion" en vez de
    // "no se encontro la API".
    function rxEnLogin() {
        try {
            const lb = document.getElementById('login_body');
            if (!lb) return false;
            const comp = (typeof getComputedStyle === 'function') ? getComputedStyle(lb) : null;
            const visLogin = !comp || comp.display !== 'none';
            const mb = document.getElementById('monitoring_body');
            const mbComp = (mb && typeof getComputedStyle === 'function') ? getComputedStyle(mb) : null;
            const visApp = !!(mb && mb.children.length && (!mbComp || mbComp.display !== 'none'));
            return visLogin && !visApp;
        } catch (_) { return false; }
    }
    // Idioma de voz sugerido por el idioma del sitio (http_lang).
    function rxVoiceLangPlataforma() {
        const l = String(rxPlatIdioma() || '').toLowerCase().slice(0, 2);
        return ({ es: 'es-MX', en: 'en-US', ru: 'ru-RU', pt: 'pt-BR' })[l] || '';
    }

    function gmXhr() {
        try {
            if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
            if (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function') return GM.xmlHttpRequest.bind(GM);
        } catch (_) { /* noop */ }
        return null;
    }
    // Peticion HTTP unificada. Devuelve Promise<{ok, status, texto, red?}>.
    // `red:true` marca fallo de red/CORS (sin respuesta del servidor) y
    // `timeout:true` distingue el corte por tiempo del resto de fallos.
    function httpRequest(opts) {
        const url = opts && opts.url;
        // Sin URL no hay peticion posible. Resolver como fallo en vez de
        // dejar que `opts.url` lance y rompa el `await` del llamador.
        if (!url) return Promise.resolve({ ok: false, status: 0, texto: 'URL vacia', red: true });
        const metodo = (opts && opts.method) || 'GET';
        const headers = (opts && opts.headers) || {};
        const body = opts && opts.body;
        const timeoutMs = Math.max(2000, (opts && opts.timeoutMs) || 25000);
        const gm = gmXhr();
        if (gm) {
            return new Promise((resolve) => {
                let listo = false;
                let safety = null;
                // Resolucion unica: el callback del gestor y el temporizador
                // de seguridad pueden competir; gana el primero y el timer
                // se limpia para no dejar trabajo colgando.
                const terminar = (res) => {
                    if (listo) return;
                    listo = true;
                    if (safety) clearTimeout(safety);
                    resolve(res);
                };
                // Red de seguridad: si el gestor no soporta la opcion
                // `timeout` no dispara ontimeout y la promesa quedaria
                // pendiente para siempre. Preferimos resolver como timeout.
                try {
                    safety = setTimeout(() => terminar({ ok: false, status: 0, texto: '', red: true, timeout: true }), timeoutMs + 2000);
                } catch (_) { safety = null; }
                try {
                    gm({
                        method: metodo,
                        url: url,
                        headers: headers,
                        data: body,
                        timeout: timeoutMs,
                        onload: (r) => terminar({
                            ok: r.status >= 200 && r.status < 300,
                            status: r.status,
                            texto: r.responseText || ''
                        }),
                        onerror: () => terminar({ ok: false, status: 0, texto: '', red: true }),
                        ontimeout: () => terminar({ ok: false, status: 0, texto: '', red: true, timeout: true })
                    });
                } catch (e) {
                    terminar({ ok: false, status: 0, texto: String((e && e.message) || e), red: true });
                }
            });
        }
        if (typeof fetch !== 'function') {
            return Promise.resolve({ ok: false, status: 0, texto: 'fetch no disponible', red: true });
        }
        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        let peticion;
        try {
            // fetch() lanza SINCRONAMENTE ante una URL malformada o un scheme
            // no soportado. Sin este try/catch el throw escaparia de
            // httpRequest y romperia a quien hace `await httpRequest(...)`.
            peticion = fetch(url, {
                method: metodo,
                headers: headers,
                body: body,
                signal: ctrl ? ctrl.signal : undefined
            });
        } catch (e) {
            if (timer) clearTimeout(timer);
            return Promise.resolve({ ok: false, status: 0, texto: String((e && e.message) || e), red: true });
        }
        return peticion.then((r) => r.text().then((t) => {
            if (timer) clearTimeout(timer);
            return { ok: r.ok, status: r.status, texto: t };
        })).catch((e) => {
            if (timer) clearTimeout(timer);
            return { ok: false, status: 0, texto: String((e && e.message) || e), red: true };
        });
    }

    /* ====================== MIGRACION DESDE HJP WIALON ======================
     * Rondo es un proyecto nuevo (namespace/nombre distinto). Para que los
     * usuarios existentes conserven su configuracion, lista vigilada, rutas,
     * odometro y perfiles, copiamos las claves antiguas hjp.api.* -> rondo.api.*
     * y hjp.api.s.* -> rondo.api.s.* la primera vez que arranca el script.
     * COPIAMOS, no movemos: asi el script "HJP · Wialon" (si alguien conserva
     * la version anterior instalada) sigue funcionando con sus propios datos.
     * La marca de migracion evita repetir el trabajo en arranques sucesivos.
     */
    (function migrarDesdeHjp() {
        try {
            if (window.localStorage.getItem('rondo.api.migrated')) return;
            const pares = [
                ['hjp.api.cfg',      'rondo.api.cfg'],
                ['hjp.api.watch',    'rondo.api.watch'],
                ['hjp.api.memo',     'rondo.api.memo'],
                ['hjp.api.dismissed','rondo.api.dismissed'],
                ['hjp.api.hist',     'rondo.api.hist'],
                ['hjp.api.geo',      'rondo.api.geo'],
                ['hjp.api.barra',    'rondo.api.barra'],
                ['hjp.api.panelsize','rondo.api.panelsize'],
                ['hjp.api.nmolestar','rondo.api.nmolestar'],
                ['hjp.api.limites',  'rondo.api.limites'],
                ['hjp.api.perfiles', 'rondo.api.perfiles'],
                ['hjp.api.filtEstado','rondo.api.filtEstado'],
                ['hjp.api.sortCol',  'rondo.api.sortCol'],
                ['hjp.api.sortDir',  'rondo.api.sortDir'],
                ['hjp.api.rutas',    'rondo.api.rutas'],
                ['hjp.api.odometro', 'rondo.api.odometro'],
                ['hjp.api.s.watch',  'rondo.api.s.watch'],
                ['hjp.api.s.memo',   'rondo.api.s.memo'],
                ['hjp.api.s.dismissed','rondo.api.s.dismissed'],
                ['hjp.api.s.hist',   'rondo.api.s.hist'],
                ['hjp.api.s.geo',    'rondo.api.s.geo'],
                ['hjp.api.s.seleccion','rondo.api.s.seleccion'],
                ['hjp.api.s.kpi',    'rondo.api.s.kpi'],
                ['hjp.api.s.limites', 'rondo.api.s.limites'],
                ['hjp.api.s.orden',  'rondo.api.s.orden'],
                ['hjp.api.s.viajes', 'rondo.api.s.viajes'],
                ['hjp.api.s.filtEstado','rondo.api.s.filtEstado']
            ];
            for (let i = 0; i < pares.length; i++) {
                const from = pares[i][0], to = pares[i][1];
                const v = window.localStorage.getItem(from);
                if (v == null) continue;
                if (window.localStorage.getItem(to) == null) window.localStorage.setItem(to, v);
                // No borramos la clave antigua para no romper la version vieja.
            }
            window.localStorage.setItem('rondo.api.migrated', '1');
        } catch (_) { /* sin localStorage o bloqueado: continuar */ }
    })();

    /* ====================== ICONOS ====================== 
     * Se usan los MISMOS iconos que la plataforma (@wialon/ui -> Ant Design),
     * como SVG inline (NA_ICONS + naSvg + UIS). No dependen de ninguna fuente. */

    /* (Documentacion) Los iconos se resuelven con NA_ICONS (Ant Design SVG).
     * Aqui va el resto de la documentacion previa:
     * no este disponible. Todos son caracteres estandar que cualquier
     * fuente sans-serif moderna sabe dibujar. */
    /* Iconos de ANT DESIGN (@ant-design/icons), el mismo set que usa la
     * plataforma (@wialon/ui). Son SVG inline: no dependen de ninguna fuente
     * y se ven identicos a la UI de AE-Track. Cada entrada es la lista de
     * paths (d) del icono. */
    const NA_ICONS = Object.freeze({
        dashboard: ['M924.8 385.6a446.7 446.7 0 00-96-142.4 446.7 446.7 0 00-142.4-96C631.1 123.8 572.5 112 512 112s-119.1 11.8-174.4 35.2a446.7 446.7 0 00-142.4 96 446.7 446.7 0 00-96 142.4C75.8 440.9 64 499.5 64 560c0 132.7 58.3 257.7 159.9 343.1l1.7 1.4c5.8 4.8 13.1 7.5 20.6 7.5h531.7c7.5 0 14.8-2.7 20.6-7.5l1.7-1.4C901.7 817.7 960 692.7 960 560c0-60.5-11.9-119.1-35.2-174.4zM761.4 836H262.6A371.12 371.12 0 01140 560c0-99.4 38.7-192.8 109-263 70.3-70.3 163.7-109 263-109 99.4 0 192.8 38.7 263 109 70.3 70.3 109 163.7 109 263 0 105.6-44.5 205.5-122.6 276zM623.5 421.5a8.03 8.03 0 00-11.3 0L527.7 506c-18.7-5-39.4-.2-54.1 14.5a55.95 55.95 0 000 79.2 55.95 55.95 0 0079.2 0 55.87 55.87 0 0014.5-54.1l84.5-84.5c3.1-3.1 3.1-8.2 0-11.3l-28.3-28.3zM490 320h44c4.4 0 8-3.6 8-8v-80c0-4.4-3.6-8-8-8h-44c-4.4 0-8 3.6-8 8v80c0 4.4 3.6 8 8 8zm260 218v44c0 4.4 3.6 8 8 8h80c4.4 0 8-3.6 8-8v-44c0-4.4-3.6-8-8-8h-80c-4.4 0-8 3.6-8 8zm12.7-197.2l-31.1-31.1a8.03 8.03 0 00-11.3 0l-56.6 56.6a8.03 8.03 0 000 11.3l31.1 31.1c3.1 3.1 8.2 3.1 11.3 0l56.6-56.6c3.1-3.1 3.1-8.2 0-11.3zm-458.6-31.1a8.03 8.03 0 00-11.3 0l-31.1 31.1a8.03 8.03 0 000 11.3l56.6 56.6c3.1 3.1 8.2 3.1 11.3 0l31.1-31.1c3.1-3.1 3.1-8.2 0-11.3l-56.6-56.6zM262 530h-80c-4.4 0-8 3.6-8 8v44c0 4.4 3.6 8 8 8h80c4.4 0 8-3.6 8-8v-44c0-4.4-3.6-8-8-8z'],
        panel: ['M912 192H328c-4.4 0-8 3.6-8 8v56c0 4.4 3.6 8 8 8h584c4.4 0 8-3.6 8-8v-56c0-4.4-3.6-8-8-8zm0 284H328c-4.4 0-8 3.6-8 8v56c0 4.4 3.6 8 8 8h584c4.4 0 8-3.6 8-8v-56c0-4.4-3.6-8-8-8zm0 284H328c-4.4 0-8 3.6-8 8v56c0 4.4 3.6 8 8 8h584c4.4 0 8-3.6 8-8v-56c0-4.4-3.6-8-8-8zM104 228a56 56 0 10112 0 56 56 0 10-112 0zm0 284a56 56 0 10112 0 56 56 0 10-112 0zm0 284a56 56 0 10112 0 56 56 0 10-112 0z'],
        online: ['M699 353h-46.9c-10.2 0-19.9 4.9-25.9 13.3L469 584.3l-71.2-98.8c-6-8.3-15.6-13.3-25.9-13.3H325c-6.5 0-10.3 7.4-6.5 12.7l124.6 172.8a31.8 31.8 0 0051.7 0l210.6-292c3.9-5.3.1-12.7-6.4-12.7z', 'M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372z'],
        offline: ['M832.6 191.4c-84.6-84.6-221.5-84.6-306 0l-96.9 96.9 51 51 96.9-96.9c53.8-53.8 144.6-59.5 204 0 59.5 59.5 53.8 150.2 0 204l-96.9 96.9 51.1 51.1 96.9-96.9c84.4-84.6 84.4-221.5-.1-306.1zM446.5 781.6c-53.8 53.8-144.6 59.5-204 0-59.5-59.5-53.8-150.2 0-204l96.9-96.9-51.1-51.1-96.9 96.9c-84.6 84.6-84.6 221.5 0 306s221.5 84.6 306 0l96.9-96.9-51-51-96.8 97zM260.3 209.4a8.03 8.03 0 00-11.3 0L209.4 249a8.03 8.03 0 000 11.3l554.4 554.4c3.1 3.1 8.2 3.1 11.3 0l39.6-39.6c3.1-3.1 3.1-8.2 0-11.3L260.3 209.4z'],
        moving: ['M380 704h264c4.4 0 8-3.6 8-8v-84c0-4.4-3.6-8-8-8h-40c-4.4 0-8 3.6-8 8v36H428v-36c0-4.4-3.6-8-8-8h-40c-4.4 0-8 3.6-8 8v84c0 4.4 3.6 8 8 8zm340-123a40 40 0 1080 0 40 40 0 10-80 0zm239-167.6L935.3 372a8 8 0 00-10.9-2.9l-50.7 29.6-78.3-216.2a63.9 63.9 0 00-60.9-44.4H301.2c-34.7 0-65.5 22.4-76.2 55.5l-74.6 205.2-50.8-29.6a8 8 0 00-10.9 2.9L65 413.4c-2.2 3.8-.9 8.6 2.9 10.8l60.4 35.2-14.5 40c-1.2 3.2-1.8 6.6-1.8 10v348.2c0 15.7 11.8 28.4 26.3 28.4h67.6c12.3 0 23-9.3 25.6-22.3l7.7-37.7h545.6l7.7 37.7c2.7 13 13.3 22.3 25.6 22.3h67.6c14.5 0 26.3-12.7 26.3-28.4V509.4c0-3.4-.6-6.8-1.8-10l-14.5-40 60.3-35.2a8 8 0 003-10.8zM840 517v237H184V517l15.6-43h624.8l15.6 43zM292.7 218.1l.5-1.3.4-1.3c1.1-3.3 4.1-5.5 7.6-5.5h427.6l75.4 208H220l72.7-199.9zM224 581a40 40 0 1080 0 40 40 0 10-80 0z'],
        // v6.9.1: controles de reproduccion (replay). Play/Pause de Ant Design
        // (CaretRightOutlined / PauseOutlined) para el boton Play/Pausa.
        play: ['M765.7 486.8L314.9 134.7A7.97 7.97 0 00302 141v77.3c0 4.9 2.3 9.6 6.1 12.6l360 281.1-360 281.1c-3.9 3-6.1 7.7-6.1 12.6V883c0 6.7 7.7 10.4 12.9 6.3l450.8-352.1a31.96 31.96 0 000-50.4z'],
        pause: ['M304 176h80v672h-80zm408 0h-80v672h80z'],
        stopped: ['M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372zm-88-532h-48c-4.4 0-8 3.6-8 8v304c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8V360c0-4.4-3.6-8-8-8zm224 0h-48c-4.4 0-8 3.6-8 8v304c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8V360c0-4.4-3.6-8-8-8z'],
        zone: ['M854.6 289.1a362.49 362.49 0 00-79.9-115.7 370.83 370.83 0 00-118.2-77.8C610.7 76.6 562.1 67 512 67c-50.1 0-98.7 9.6-144.5 28.5-44.3 18.3-84 44.5-118.2 77.8A363.6 363.6 0 00169.4 289c-19.5 45-29.4 92.8-29.4 142 0 70.6 16.9 140.9 50.1 208.7 26.7 54.5 64 107.6 111 158.1 80.3 86.2 164.5 138.9 188.4 153a43.9 43.9 0 0022.4 6.1c7.8 0 15.5-2 22.4-6.1 23.9-14.1 108.1-66.8 188.4-153 47-50.4 84.3-103.6 111-158.1C867.1 572 884 501.8 884 431.1c0-49.2-9.9-97-29.4-142zM512 880.2c-65.9-41.9-300-207.8-300-449.1 0-77.9 31.1-151.1 87.6-206.3C356.3 169.5 431.7 139 512 139s155.7 30.5 212.4 85.9C780.9 280 812 353.2 812 431.1c0 241.3-234.1 407.2-300 449.1zm0-617.2c-97.2 0-176 78.8-176 176s78.8 176 176 176 176-78.8 176-176-78.8-176-176-176zm79.2 255.2A111.6 111.6 0 01512 551c-29.9 0-58-11.7-79.2-32.8A111.6 111.6 0 01400 439c0-29.9 11.7-58 32.8-79.2C454 338.6 482.1 327 512 327c29.9 0 58 11.6 79.2 32.8C612.4 381 624 409.1 624 439c0 29.9-11.6 58-32.8 79.2z'],
        map: ['M854.4 800.9c.2-.3.5-.6.7-.9C920.6 722.1 960 621.7 960 512s-39.4-210.1-104.8-288c-.2-.3-.5-.5-.7-.8-1.1-1.3-2.1-2.5-3.2-3.7-.4-.5-.8-.9-1.2-1.4l-4.1-4.7-.1-.1c-1.5-1.7-3.1-3.4-4.6-5.1l-.1-.1c-3.2-3.4-6.4-6.8-9.7-10.1l-.1-.1-4.8-4.8-.3-.3c-1.5-1.5-3-2.9-4.5-4.3-.5-.5-1-1-1.6-1.5-1-1-2-1.9-3-2.8-.3-.3-.7-.6-1-1C736.4 109.2 629.5 64 512 64s-224.4 45.2-304.3 119.2c-.3.3-.7.6-1 1-1 .9-2 1.9-3 2.9-.5.5-1 1-1.6 1.5-1.5 1.4-3 2.9-4.5 4.3l-.3.3-4.8 4.8-.1.1c-3.3 3.3-6.5 6.7-9.7 10.1l-.1.1c-1.6 1.7-3.1 3.4-4.6 5.1l-.1.1c-1.4 1.5-2.8 3.1-4.1 4.7-.4.5-.8.9-1.2 1.4-1.1 1.2-2.1 2.5-3.2 3.7-.2.3-.5.5-.7.8C103.4 301.9 64 402.3 64 512s39.4 210.1 104.8 288c.2.3.5.6.7.9l3.1 3.7c.4.5.8.9 1.2 1.4l4.1 4.7c0 .1.1.1.1.2 1.5 1.7 3 3.4 4.6 5l.1.1c3.2 3.4 6.4 6.8 9.6 10.1l.1.1c1.6 1.6 3.1 3.2 4.7 4.7l.3.3c3.3 3.3 6.7 6.5 10.1 9.6 80.1 74 187 119.2 304.5 119.2s224.4-45.2 304.3-119.2a300 300 0 0010-9.6l.3-.3c1.6-1.6 3.2-3.1 4.7-4.7l.1-.1c3.3-3.3 6.5-6.7 9.6-10.1l.1-.1c1.5-1.7 3.1-3.3 4.6-5 0-.1.1-.1.1-.2 1.4-1.5 2.8-3.1 4.1-4.7.4-.5.8-.9 1.2-1.4a99 99 0 003.3-3.7zm4.1-142.6c-13.8 32.6-32 62.8-54.2 90.2a444.07 444.07 0 00-81.5-55.9c11.6-46.9 18.8-98.4 20.7-152.6H887c-3 40.9-12.6 80.6-28.5 118.3zM887 484H743.5c-1.9-54.2-9.1-105.7-20.7-152.6 29.3-15.6 56.6-34.4 81.5-55.9A373.86 373.86 0 01887 484zM658.3 165.5c39.7 16.8 75.8 40 107.6 69.2a394.72 394.72 0 01-59.4 41.8c-15.7-45-35.8-84.1-59.2-115.4 3.7 1.4 7.4 2.9 11 4.4zm-90.6 700.6c-9.2 7.2-18.4 12.7-27.7 16.4V697a389.1 389.1 0 01115.7 26.2c-8.3 24.6-17.9 47.3-29 67.8-17.4 32.4-37.8 58.3-59 75.1zm59-633.1c11 20.6 20.7 43.3 29 67.8A389.1 389.1 0 01540 327V141.6c9.2 3.7 18.5 9.1 27.7 16.4 21.2 16.7 41.6 42.6 59 75zM540 640.9V540h147.5c-1.6 44.2-7.1 87.1-16.3 127.8l-.3 1.2A445.02 445.02 0 00540 640.9zm0-156.9V383.1c45.8-2.8 89.8-12.5 130.9-28.1l.3 1.2c9.2 40.7 14.7 83.5 16.3 127.8H540zm-56 56v100.9c-45.8 2.8-89.8 12.5-130.9 28.1l-.3-1.2c-9.2-40.7-14.7-83.5-16.3-127.8H484zm-147.5-56c1.6-44.2 7.1-87.1 16.3-127.8l.3-1.2c41.1 15.6 85 25.3 130.9 28.1V484H336.5zM484 697v185.4c-9.2-3.7-18.5-9.1-27.7-16.4-21.2-16.7-41.7-42.7-59.1-75.1-11-20.6-20.7-43.3-29-67.8 37.2-14.6 75.9-23.3 115.8-26.1zm0-370a389.1 389.1 0 01-115.7-26.2c8.3-24.6 17.9-47.3 29-67.8 17.4-32.4 37.8-58.4 59.1-75.1 9.2-7.2 18.4-12.7 27.7-16.4V327zM365.7 165.5c3.7-1.5 7.3-3 11-4.4-23.4 31.3-43.5 70.4-59.2 115.4-21-12-40.9-26-59.4-41.8 31.8-29.2 67.9-52.4 107.6-69.2zM165.5 365.7c13.8-32.6 32-62.8 54.2-90.2 24.9 21.5 52.2 40.3 81.5 55.9-11.6 46.9-18.8 98.4-20.7 152.6H137c3-40.9 12.6-80.6 28.5-118.3zM137 540h143.5c1.9 54.2 9.1 105.7 20.7 152.6a444.07 444.07 0 00-81.5 55.9A373.86 373.86 0 01137 540zm228.7 318.5c-39.7-16.8-75.8-40-107.6-69.2 18.5-15.8 38.4-29.7 59.4-41.8 15.7 45 35.8 84.1 59.2 115.4-3.7-1.4-7.4-2.9-11-4.4zm292.6 0c-3.7 1.5-7.3 3-11 4.4 23.4-31.3 43.5-70.4 59.2-115.4 21 12 40.9 26 59.4 41.8a373.81 373.81 0 01-107.6 69.2z'],
        // Riesgo (zonas de alto riesgo): FireOutlined. Llama que indica peligro
        // y se diferencia claramente del triangulo WarningOutlined de 'warn'.
        riesgo: ['M834.1 469.2A347.49 347.49 0 00751.2 354l-29.1-26.7a8.09 8.09 0 00-13 3.3l-13 37.3c-8.1 23.4-23 47.3-44.1 70.8-1.4 1.5-3 1.9-4.1 2-1.1.1-2.8-.1-4.3-1.5-1.4-1.2-2.1-3-2-4.8 3.7-60.2-14.3-128.1-53.7-202C555.3 171 510 123.1 453.4 89.7l-41.3-24.3c-5.4-3.2-12.3 1-12 7.3l2.2 48c1.5 32.8-2.3 61.8-11.3 85.9-11 29.5-26.8 56.9-47 81.5a295.64 295.64 0 01-47.5 46.1 352.6 352.6 0 00-100.3 121.5A347.75 347.75 0 00160 610c0 47.2 9.3 92.9 27.7 136a349.4 349.4 0 0075.5 110.9c32.4 32 70 57.2 111.9 74.7C418.5 949.8 464.5 959 512 959s93.5-9.2 136.9-27.3A348.6 348.6 0 00760.8 857c32.4-32 57.8-69.4 75.5-110.9a344.2 344.2 0 0027.7-136c0-48.8-10-96.2-29.9-140.9zM713 808.5c-53.7 53.2-125 82.4-201 82.4s-147.3-29.2-201-82.4c-53.5-53.1-83-123.5-83-198.4 0-43.5 9.8-85.2 29.1-124 18.8-37.9 46.8-71.8 80.8-97.9a349.6 349.6 0 0058.6-56.8c25-30.5 44.6-64.5 58.2-101a240 240 0 0012.1-46.5c24.1 22.2 44.3 49 61.2 80.4 33.4 62.6 48.8 118.3 45.8 165.7a74.01 74.01 0 0024.4 59.8 73.36 73.36 0 0053.4 18.8c19.7-1 37.8-9.7 51-24.4 13.3-14.9 24.8-30.1 34.4-45.6 14 17.9 25.7 37.4 35 58.4 15.9 35.8 24 73.9 24 113.1 0 74.9-29.5 145.4-83 198.4z'],
        // Alertas (campana de avisos): BellOutlined. Version con el contorno
        // visible para distinguirla del BellFilled de 'mute' (No molestar).
        alertas: ['M816 768h-24V428c0-141.1-104.3-257.7-240-277.1V112c0-22.1-17.9-40-40-40s-40 17.9-40 40v38.9c-135.7 19.4-240 136-240 277.1v340h-24c-17.7 0-32 14.3-32 32v32c0 4.4 3.6 8 8 8h216c0 61.8 50.2 112 112 112s112-50.2 112-112h216c4.4 0 8-3.6 8-8v-32c0-17.7-14.3-32-32-32zM512 888c-26.5 0-48-21.5-48-48h96c0 26.5-21.5 48-48 48zM304 768V428c0-55.6 21.6-107.8 60.9-147.1S456.4 220 512 220c55.6 0 107.8 21.6 147.1 60.9S720 372.4 720 428v340H304z'],
        info: ['M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372z', 'M464 336a48 48 0 1096 0 48 48 0 10-96 0zm72 112h-48c-4.4 0-8 3.6-8 8v272c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8V456c0-4.4-3.6-8-8-8z'],
        warn: ['M464 720a48 48 0 1096 0 48 48 0 10-96 0zm16-304v184c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8V416c0-4.4-3.6-8-8-8h-48c-4.4 0-8 3.6-8 8zm475.7 440l-416-720c-6.2-10.7-16.9-16-27.7-16s-21.6 5.3-27.7 16l-416 720C56 877.4 71.4 904 96 904h832c24.6 0 40-26.6 27.7-48zm-783.5-27.9L512 239.9l339.8 588.2H172.2z'],
        ok: ['M699 353h-46.9c-10.2 0-19.9 4.9-25.9 13.3L469 584.3l-71.2-98.8c-6-8.3-15.6-13.3-25.9-13.3H325c-6.5 0-10.3 7.4-6.5 12.7l124.6 172.8a31.8 31.8 0 0051.7 0l210.6-292c3.9-5.3.1-12.7-6.4-12.7z', 'M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372z'],
        error: ['M512 64c247.4 0 448 200.6 448 448S759.4 960 512 960 64 759.4 64 512 264.6 64 512 64zm0 76c-205.4 0-372 166.6-372 372s166.6 372 372 372 372-166.6 372-372-166.6-372-372-372zm128.01 198.83c.03 0 .05.01.09.06l45.02 45.01a.2.2 0 01.05.09.12.12 0 010 .07c0 .02-.01.04-.05.08L557.25 512l127.87 127.86a.27.27 0 01.05.06v.02a.12.12 0 010 .07c0 .03-.01.05-.05.09l-45.02 45.02a.2.2 0 01-.09.05.12.12 0 01-.07 0c-.02 0-.04-.01-.08-.05L512 557.25 384.14 685.12c-.04.04-.06.05-.08.05a.12.12 0 01-.07 0c-.03 0-.05-.01-.09-.05l-45.02-45.02a.2.2 0 01-.05-.09.12.12 0 010-.07c0-.02.01-.04.06-.08L466.75 512 338.88 384.14a.27.27 0 01-.05-.06l-.01-.02a.12.12 0 010-.07c0-.03.01-.05.05-.09l45.02-45.02a.2.2 0 01.09-.05.12.12 0 01.07 0c.02 0 .04.01.08.06L512 466.75l127.86-127.86c.04-.05.06-.06.08-.06a.12.12 0 01.07 0z'],
        refresh: ['M909.1 209.3l-56.4 44.1C775.8 155.1 656.2 92 521.9 92 290 92 102.3 279.5 102 511.5 101.7 743.7 289.8 932 521.9 932c181.3 0 335.8-115 394.6-276.1 1.5-4.2-.7-8.9-4.9-10.3l-56.7-19.5a8 8 0 00-10.1 4.8c-1.8 5-3.8 10-5.9 14.9-17.3 41-42.1 77.8-73.7 109.4A344.77 344.77 0 01655.9 829c-42.3 17.9-87.4 27-133.8 27-46.5 0-91.5-9.1-133.8-27A341.5 341.5 0 01279 755.2a342.16 342.16 0 01-73.7-109.4c-17.9-42.4-27-87.4-27-133.9s9.1-91.5 27-133.9c17.3-41 42.1-77.8 73.7-109.4 31.6-31.6 68.4-56.4 109.3-73.8 42.3-17.9 87.4-27 133.8-27 46.5 0 91.5 9.1 133.8 27a341.5 341.5 0 01109.3 73.8c9.9 9.9 19.2 20.4 27.8 31.4l-60.2 47a8 8 0 003 14.1l175.6 43c5 1.2 9.9-2.6 9.9-7.7l.8-180.9c-.1-6.6-7.8-10.3-13-6.2z'],
        load: ['M988 548c-19.9 0-36-16.1-36-36 0-59.4-11.6-117-34.6-171.3a440.45 440.45 0 00-94.3-139.9 437.71 437.71 0 00-139.9-94.3C629 83.6 571.4 72 512 72c-19.9 0-36-16.1-36-36s16.1-36 36-36c69.1 0 136.2 13.5 199.3 40.3C772.3 66 827 103 874 150c47 47 83.9 101.8 109.7 162.7 26.7 63.1 40.2 130.2 40.2 199.3.1 19.9-16 36-35.9 36z'],
        clear: ['M360 184h-8c4.4 0 8-3.6 8-8v8h304v-8c0 4.4 3.6 8 8 8h-8v72h72v-80c0-35.3-28.7-64-64-64H352c-35.3 0-64 28.7-64 64v80h72v-72zm504 72H160c-17.7 0-32 14.3-32 32v32c0 4.4 3.6 8 8 8h60.4l24.7 523c1.6 34.1 29.8 61 63.9 61h454c34.2 0 62.3-26.8 63.9-61l24.7-523H888c4.4 0 8-3.6 8-8v-32c0-17.7-14.3-32-32-32zM731.3 840H292.7l-24.2-512h487l-24.2 512z'],
        gear: ['M924.8 625.7l-65.5-56c3.1-19 4.7-38.4 4.7-57.8s-1.6-38.8-4.7-57.8l65.5-56a32.03 32.03 0 009.3-35.2l-.9-2.6a443.74 443.74 0 00-79.7-137.9l-1.8-2.1a32.12 32.12 0 00-35.1-9.5l-81.3 28.9c-30-24.6-63.5-44-99.7-57.6l-15.7-85a32.05 32.05 0 00-25.8-25.7l-2.7-.5c-52.1-9.4-106.9-9.4-159 0l-2.7.5a32.05 32.05 0 00-25.8 25.7l-15.8 85.4a351.86 351.86 0 00-99 57.4l-81.9-29.1a32 32 0 00-35.1 9.5l-1.8 2.1a446.02 446.02 0 00-79.7 137.9l-.9 2.6c-4.5 12.5-.8 26.5 9.3 35.2l66.3 56.6c-3.1 18.8-4.6 38-4.6 57.1 0 19.2 1.5 38.4 4.6 57.1L99 625.5a32.03 32.03 0 00-9.3 35.2l.9 2.6c18.1 50.4 44.9 96.9 79.7 137.9l1.8 2.1a32.12 32.12 0 0035.1 9.5l81.9-29.1c29.8 24.5 63.1 43.9 99 57.4l15.8 85.4a32.05 32.05 0 0025.8 25.7l2.7.5a449.4 449.4 0 00159 0l2.7-.5a32.05 32.05 0 0025.8-25.7l15.7-85a350 350 0 0099.7-57.6l81.3 28.9a32 32 0 0035.1-9.5l1.8-2.1c34.8-41.1 61.6-87.5 79.7-137.9l.9-2.6c4.5-12.3.8-26.3-9.3-35zM788.3 465.9c2.5 15.1 3.8 30.6 3.8 46.1s-1.3 31-3.8 46.1l-6.6 40.1 74.7 63.9a370.03 370.03 0 01-42.6 73.6L721 702.8l-31.4 25.8c-23.9 19.6-50.5 35-79.3 45.8l-38.1 14.3-17.9 97a377.5 377.5 0 01-85 0l-17.9-97.2-37.8-14.5c-28.5-10.8-55-26.2-78.7-45.7l-31.4-25.9-93.4 33.2c-17-22.9-31.2-47.6-42.6-73.6l75.5-64.5-6.5-40c-2.4-14.9-3.7-30.3-3.7-45.5 0-15.3 1.2-30.6 3.7-45.5l6.5-40-75.5-64.5c11.3-26.1 25.6-50.7 42.6-73.6l93.4 33.2 31.4-25.9c23.7-19.5 50.2-34.9 78.7-45.7l37.9-14.3 17.9-97.2c28.1-3.2 56.8-3.2 85 0l17.9 97 38.1 14.3c28.7 10.8 55.4 26.2 79.3 45.8l31.4 25.8 92.8-32.9c17 22.9 31.2 47.6 42.6 73.6L781.8 426l6.5 39.9zM512 326c-97.2 0-176 78.8-176 176s78.8 176 176 176 176-78.8 176-176-78.8-176-176-176zm79.2 255.2A111.6 111.6 0 01512 614c-29.9 0-58-11.7-79.2-32.8A111.6 111.6 0 01400 502c0-29.9 11.7-58 32.8-79.2C454 401.6 482.1 390 512 390c29.9 0 58 11.6 79.2 32.8A111.6 111.6 0 01624 502c0 29.9-11.7 58-32.8 79.2z'],
        filter: ['M880.1 154H143.9c-24.5 0-39.8 26.7-27.5 48L349 597.4V838c0 17.7 14.2 32 31.8 32h262.4c17.6 0 31.8-14.3 31.8-32V597.4L907.7 202c12.2-21.3-3.1-48-27.6-48zM603.4 798H420.6V642h182.9v156zm9.6-236.6l-9.5 16.6h-183l-9.5-16.6L212.7 226h598.6L613 561.4z'],
        drop: ['M505.7 661a8 8 0 0012.6 0l112-141.7c4.1-5.2.4-12.9-6.3-12.9h-74.1V168c0-4.4-3.6-8-8-8h-60c-4.4 0-8 3.6-8 8v338.3H400c-6.7 0-10.4 7.7-6.3 12.9l112 141.8zM878 626h-60c-4.4 0-8 3.6-8 8v154H214V634c0-4.4-3.6-8-8-8h-60c-4.4 0-8 3.6-8 8v198c0 17.7 14.3 32 32 32h684c17.7 0 32-14.3 32-32V634c0-4.4-3.6-8-8-8z'],
        csv: ['M854.6 288.6L639.4 73.4c-6-6-14.1-9.4-22.6-9.4H192c-17.7 0-32 14.3-32 32v832c0 17.7 14.3 32 32 32h640c17.7 0 32-14.3 32-32V311.3c0-8.5-3.4-16.7-9.4-22.7zM790.2 326H602V137.8L790.2 326zm1.8 562H232V136h302v216a42 42 0 0042 42h216v494zM504 618H320c-4.4 0-8 3.6-8 8v48c0 4.4 3.6 8 8 8h184c4.4 0 8-3.6 8-8v-48c0-4.4-3.6-8-8-8zM312 490v48c0 4.4 3.6 8 8 8h384c4.4 0 8-3.6 8-8v-48c0-4.4-3.6-8-8-8H320c-4.4 0-8 3.6-8 8z'],
        export: ['M400 317.7h73.9V656c0 4.4 3.6 8 8 8h60c4.4 0 8-3.6 8-8V317.7H624c6.7 0 10.4-7.7 6.3-12.9L518.3 163a8 8 0 00-12.6 0l-112 141.7c-4.1 5.3-.4 13 6.3 13zM878 626h-60c-4.4 0-8 3.6-8 8v154H214V634c0-4.4-3.6-8-8-8h-60c-4.4 0-8 3.6-8 8v198c0 17.7 14.3 32 32 32h684c17.7 0 32-14.3 32-32V634c0-4.4-3.6-8-8-8z'],
        copy: ['M832 64H296c-4.4 0-8 3.6-8 8v56c0 4.4 3.6 8 8 8h496v688c0 4.4 3.6 8 8 8h56c4.4 0 8-3.6 8-8V96c0-17.7-14.3-32-32-32zM704 192H192c-17.7 0-32 14.3-32 32v530.7c0 8.5 3.4 16.6 9.4 22.6l173.3 173.3c2.2 2.2 4.7 4 7.4 5.5v1.9h4.2c3.5 1.3 7.2 2 11 2H704c17.7 0 32-14.3 32-32V224c0-17.7-14.3-32-32-32zM350 856.2L263.9 770H350v86.2zM664 888H414V746c0-22.1-17.9-40-40-40H232V264h432v624z'],
        expand: ['M328 544h152v152c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8V544h152c4.4 0 8-3.6 8-8v-48c0-4.4-3.6-8-8-8H544V328c0-4.4-3.6-8-8-8h-48c-4.4 0-8 3.6-8 8v152H328c-4.4 0-8 3.6-8 8v48c0 4.4 3.6 8 8 8z', 'M880 112H144c-17.7 0-32 14.3-32 32v736c0 17.7 14.3 32 32 32h736c17.7 0 32-14.3 32-32V144c0-17.7-14.3-32-32-32zm-40 728H184V184h656v656z'],
        collapse: ['M328 544h368c4.4 0 8-3.6 8-8v-48c0-4.4-3.6-8-8-8H328c-4.4 0-8 3.6-8 8v48c0 4.4 3.6 8 8 8z', 'M880 112H144c-17.7 0-32 14.3-32 32v736c0 17.7 14.3 32 32 32h736c17.7 0 32-14.3 32-32V144c0-17.7-14.3-32-32-32zm-40 728H184V184h656v656z'],
        mas: ['M482 152h60q8 0 8 8v704q0 8-8 8h-60q-8 0-8-8V160q0-8 8-8z', 'M176 474h672q8 0 8 8v60q0 8-8 8H176q-8 0-8-8v-60q0-8 8-8z'],
        menos: ['M176 474h672q8 0 8 8v60q0 8-8 8H176q-8 0-8-8v-60q0-8 8-8z'],
        down: ['M884 256h-75c-5.1 0-9.9 2.5-12.9 6.6L512 654.2 227.9 262.6c-3-4.1-7.8-6.6-12.9-6.6h-75c-6.5 0-10.3 7.4-6.5 12.7l352.6 486.1c12.8 17.6 39 17.6 51.7 0l352.6-486.1c3.9-5.3.1-12.7-6.4-12.7z'],
        up: ['M890.5 755.3L537.9 269.2c-12.8-17.6-39-17.6-51.7 0L133.5 755.3A8 8 0 00140 768h75c5.1 0 9.9-2.5 12.9-6.6L512 369.8l284.1 391.6c3 4.1 7.8 6.6 12.9 6.6h75c6.5 0 10.3-7.4 6.5-12.7z'],
        smallDown: ['M884 256h-75c-5.1 0-9.9 2.5-12.9 6.6L512 654.2 227.9 262.6c-3-4.1-7.8-6.6-12.9-6.6h-75c-6.5 0-10.3 7.4-6.5 12.7l352.6 486.1c12.8 17.6 39 17.6 51.7 0l352.6-486.1c3.9-5.3.1-12.7-6.4-12.7z'],
        // Pin (punto individual sobre el mapa): EnvironmentFilled. Pin macizo
        // (el circulo central esta relleno) para diferenciarlo de 'zone'
        // (EnvironmentOutlined, pin con el circulo vacio).
        pin: ['M512 327c-29.9 0-58 11.6-79.2 32.8A111.6 111.6 0 00400 439c0 29.9 11.7 58 32.8 79.2A111.6 111.6 0 00512 551c29.9 0 58-11.7 79.2-32.8C612.4 497 624 468.9 624 439c0-29.9-11.6-58-32.8-79.2S541.9 327 512 327zm342.6-37.9a362.49 362.49 0 00-79.9-115.7 370.83 370.83 0 00-118.2-77.8C610.7 76.6 562.1 67 512 67c-50.1 0-98.7 9.6-144.5 28.5-44.3 18.3-84 44.5-118.2 77.8A363.6 363.6 0 00169.4 289c-19.5 45-29.4 92.8-29.4 142 0 70.6 16.9 140.9 50.1 208.7 26.7 54.5 64 107.6 111 158.1 80.3 86.2 164.5 138.9 188.4 153a43.9 43.9 0 0022.4 6.1c7.8 0 15.5-2 22.4-6.1 23.9-14.1 108.1-66.8 188.4-153 47-50.4 84.3-103.6 111-158.1C867.1 572 884 501.8 884 431.1c0-49.2-9.9-97-29.4-142zM512 615c-97.2 0-176-78.8-176-176s78.8-176 176-176 176 78.8 176 176-78.8 176-176 176z'],
        route: ['M952 474H829.8C812.5 327.6 696.4 211.5 550 194.2V72c0-4.4-3.6-8-8-8h-60c-4.4 0-8 3.6-8 8v122.2C327.6 211.5 211.5 327.6 194.2 474H72c-4.4 0-8 3.6-8 8v60c0 4.4 3.6 8 8 8h122.2C211.5 696.4 327.6 812.5 474 829.8V952c0 4.4 3.6 8 8 8h60c4.4 0 8-3.6 8-8V829.8C696.4 812.5 812.5 696.4 829.8 550H952c4.4 0 8-3.6 8-8v-60c0-4.4-3.6-8-8-8zM512 756c-134.8 0-244-109.2-244-244s109.2-244 244-244 244 109.2 244 244-109.2 244-244 244z', 'M512 392c-32.1 0-62.1 12.4-84.8 35.2-22.7 22.7-35.2 52.7-35.2 84.8s12.5 62.1 35.2 84.8C449.9 619.4 480 632 512 632s62.1-12.5 84.8-35.2C619.4 574.1 632 544 632 512s-12.5-62.1-35.2-84.8A118.57 118.57 0 00512 392z'],
        clock: ['M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372z', 'M686.7 638.6L544.1 535.5V288c0-4.4-3.6-8-8-8H488c-4.4 0-8 3.6-8 8v275.4c0 2.6 1.2 5 3.3 6.5l165.4 120.6c3.6 2.6 8.6 1.8 11.2-1.7l28.6-39c2.6-3.7 1.8-8.7-1.8-11.2z'],
        speed: ['M848 359.3H627.7L825.8 109c4.1-5.3.4-13-6.3-13H436c-2.8 0-5.5 1.5-6.9 4L170 547.5c-3.1 5.3.7 12 6.9 12h174.4l-89.4 357.6c-1.9 7.8 7.5 13.3 13.3 7.7L853.5 373c5.2-4.9 1.7-13.7-5.5-13.7zM378.2 732.5l60.3-241H281.1l189.6-327.4h224.6L487 427.4h211L378.2 732.5z'],
        check: ['M912 190h-69.9c-9.8 0-19.1 4.5-25.1 12.2L404.7 724.5 207 474a32 32 0 00-25.1-12.2H112c-6.7 0-10.4 7.7-6.3 12.9l273.9 347c12.8 16.2 37.4 16.2 50.3 0l488.4-618.9c4.1-5.1.4-12.8-6.3-12.8z'],
        right: ['M765.7 486.8L314.9 134.7A7.97 7.97 0 00302 141v77.3c0 4.9 2.3 9.6 6.1 12.6l360 281.1-360 281.1c-3.9 3-6.1 7.7-6.1 12.6V883c0 6.7 7.7 10.4 12.9 6.3l450.8-352.1a31.96 31.96 0 000-50.4z'],
        left: ['M724 218.3V141c0-6.7-7.7-10.4-12.9-6.3L260.3 486.8a31.86 31.86 0 000 50.3l450.8 352.1c5.3 4.1 12.9.4 12.9-6.3v-77.3c0-4.9-2.3-9.6-6.1-12.6l-360-281 360-281.1c3.8-3 6.1-7.7 6.1-12.6z'],
        theme: ['M632 888H392c-4.4 0-8 3.6-8 8v32c0 17.7 14.3 32 32 32h192c17.7 0 32-14.3 32-32v-32c0-4.4-3.6-8-8-8zM512 64c-181.1 0-328 146.9-328 328 0 121.4 66 227.4 164 284.1V792c0 17.7 14.3 32 32 32h264c17.7 0 32-14.3 32-32V676.1c98-56.7 164-162.7 164-284.1 0-181.1-146.9-328-328-328zm127.9 549.8L604 634.6V752H420V634.6l-35.9-20.8C305.4 568.3 256 484.5 256 392c0-141.4 114.6-256 256-256s256 114.6 256 256c0 92.5-49.4 176.3-128.1 221.8z'],
        // Mute (No molestar): BellFilled. Campana rellena (sin la curva interior
        // del BellOutlined) para distinguirla visualmente de 'alertas'.
        mute: ['M816 768h-24V428c0-141.1-104.3-257.8-240-277.2V112c0-22.1-17.9-40-40-40s-40 17.9-40 40v38.8C336.3 170.2 232 286.9 232 428v340h-24c-17.7 0-32 14.3-32 32v32c0 4.4 3.6 8 8 8h216c0 61.8 50.2 112 112 112s112-50.2 112-112h216c4.4 0 8-3.6 8-8v-32c0-17.7-14.3-32-32-32zM512 888c-26.5 0-48-21.5-48-48h96c0 26.5-21.5 48-48 48z'],
        close: ['M799.86 166.31c.02 0 .04.02.08.06l57.69 57.7c.04.03.05.05.06.08a.12.12 0 010 .06c0 .03-.02.05-.06.09L569.93 512l287.7 287.7c.04.04.05.06.06.09a.12.12 0 010 .07c0 .02-.02.04-.06.08l-57.7 57.69c-.03.04-.05.05-.07.06a.12.12 0 01-.07 0c-.03 0-.05-.02-.09-.06L512 569.93l-287.7 287.7c-.04.04-.06.05-.09.06a.12.12 0 01-.07 0c-.02 0-.04-.02-.08-.06l-57.69-57.7c-.04-.03-.05-.05-.06-.07a.12.12 0 010-.07c0-.03.02-.05.06-.09L454.07 512l-287.7-287.7c-.04-.04-.05-.06-.06-.09a.12.12 0 010-.07c0-.02.02-.04.06-.08l57.7-57.69c.03-.04.05-.05.07-.06a.12.12 0 01.07 0c.03 0 .05.02.09.06L512 454.07l287.7-287.7c.04-.04.06-.05.09-.06a.12.12 0 01.07 0z'],
        help: ['M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm0 820c-205.4 0-372-166.6-372-372s166.6-372 372-372 372 166.6 372 372-166.6 372-372 372z', 'M623.6 316.7C593.6 290.4 554 276 512 276s-81.6 14.5-111.6 40.7C369.2 344 352 380.7 352 420v7.6c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8V420c0-44.1 43.1-80 96-80s96 35.9 96 80c0 31.1-22 59.6-56.1 72.7-21.2 8.1-39.2 22.3-52.1 40.9-13.1 19-19.9 41.8-19.9 64.9V620c0 4.4 3.6 8 8 8h48c4.4 0 8-3.6 8-8v-22.7a48.3 48.3 0 0130.9-44.8c59-22.7 97.1-74.7 97.1-132.5.1-39.3-17.1-76-48.3-103.3zM472 732a40 40 0 1080 0 40 40 0 10-80 0z'],
        caravana: ['M824.2 699.9a301.55 301.55 0 00-86.4-60.4C783.1 602.8 812 546.8 812 484c0-110.8-92.4-201.7-203.2-200-109.1 1.7-197 90.6-197 200 0 62.8 29 118.8 74.2 155.5a300.95 300.95 0 00-86.4 60.4C345 754.6 314 826.8 312 903.8a8 8 0 008 8.2h56c4.3 0 7.9-3.4 8-7.7 1.9-58 25.4-112.3 66.7-153.5A226.62 226.62 0 01612 684c60.9 0 118.2 23.7 161.3 66.8C814.5 792 838 846.3 840 904.3c.1 4.3 3.7 7.7 8 7.7h56a8 8 0 008-8.2c-2-77-33-149.2-87.8-203.9zM612 612c-34.2 0-66.4-13.3-90.5-37.5a126.86 126.86 0 01-37.5-91.8c.3-32.8 13.4-64.5 36.3-88 24-24.6 56.1-38.3 90.4-38.7 33.9-.3 66.8 12.9 91 36.6 24.8 24.3 38.4 56.8 38.4 91.4 0 34.2-13.3 66.3-37.5 90.5A127.3 127.3 0 01612 612zM361.5 510.4c-.9-8.7-1.4-17.5-1.4-26.4 0-15.9 1.5-31.4 4.3-46.5.7-3.6-1.2-7.3-4.5-8.8-13.6-6.1-26.1-14.5-36.9-25.1a127.54 127.54 0 01-38.7-95.4c.9-32.1 13.8-62.6 36.3-85.6 24.7-25.3 57.9-39.1 93.2-38.7 31.9.3 62.7 12.6 86 34.4 7.9 7.4 14.7 15.6 20.4 24.4 2 3.1 5.9 4.4 9.3 3.2 17.6-6.1 36.2-10.4 55.3-12.4 5.6-.6 8.8-6.6 6.3-11.6-32.5-64.3-98.9-108.7-175.7-109.9-110.9-1.7-203.3 89.2-203.3 199.9 0 62.8 28.9 118.8 74.2 155.5-31.8 14.7-61.1 35-86.5 60.4-54.8 54.7-85.8 126.9-87.8 204a8 8 0 008 8.2h56.1c4.3 0 7.9-3.4 8-7.7 1.9-58 25.4-112.3 66.7-153.5 29.4-29.4 65.4-49.8 104.7-59.7 3.9-1 6.5-4.7 6-8.7z'],
        watch: ['M880 305H624V192c0-17.7-14.3-32-32-32H184v-40c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v784c0 4.4 3.6 8 8 8h56c4.4 0 8-3.6 8-8V640h248v113c0 17.7 14.3 32 32 32h416c17.7 0 32-14.3 32-32V337c0-17.7-14.3-32-32-32zM184 568V232h368v336H184zm656 145H504v-73h112c4.4 0 8-3.6 8-8V377h216v336z'],
        upload: ['M518.3 459a8 8 0 00-12.6 0l-112 141.7a7.98 7.98 0 006.3 12.9h73.9V856c0 4.4 3.6 8 8 8h60c4.4 0 8-3.6 8-8V613.7H624c6.7 0 10.4-7.7 6.3-12.9L518.3 459z', 'M811.4 366.7C765.6 245.9 648.9 160 512.2 160S258.8 245.8 213 366.6C127.3 389.1 64 467.2 64 560c0 110.5 89.5 200 199.9 200H304c4.4 0 8-3.6 8-8v-60c0-4.4-3.6-8-8-8h-40.1c-33.7 0-65.4-13.4-89-37.7-23.5-24.2-36-56.8-34.9-90.6.9-26.4 9.9-51.2 26.2-72.1 16.7-21.3 40.1-36.8 66.1-43.7l37.9-9.9 13.9-36.6c8.6-22.8 20.6-44.1 35.7-63.4a245.6 245.6 0 0152.4-49.9c41.1-28.9 89.5-44.2 140-44.2s98.9 15.3 140 44.2c19.9 14 37.5 30.8 52.4 49.9 15.1 19.3 27.1 40.7 35.7 63.4l13.8 36.5 37.8 10C846.1 454.5 884 503.8 884 560c0 33.1-12.9 64.3-36.3 87.7a123.07 123.07 0 01-87.6 36.3H720c-4.4 0-8 3.6-8 8v60c0 4.4 3.6 8 8 8h40.1C870.5 760 960 670.5 960 560c0-92.7-63.1-170.7-148.6-193.3z'],
        // Speak (altavoz con ondas, Ant Design SoundOutlined): boton Probar voz
        // en Ajustes > Avisos. Se diferencia de 'theme' (Bombilla) y 'refresh' (flecha).
        speak: ['M625.9 115c-5.9 0-11.9 1.6-17.4 5.3L254 352H90c-8.8 0-16 7.2-16 16v288c0 8.8 7.2 16 16 16h164l354.5 231.7c5.5 3.6 11.6 5.3 17.4 5.3 16.7 0 32.1-13.3 32.1-32.1V147.1c0-18.8-15.4-32.1-32.1-32.1zM586 803L293.4 611.7l-18-11.7H146V424h129.4l17.9-11.7L586 221v582zm348-327H806c-8.8 0-16 7.2-16 16v40c0 8.8 7.2 16 16 16h128c8.8 0 16-7.2 16-16v-40c0-8.8-7.2-16-16-16zm-41.9 261.8l-110.3-63.7a15.9 15.9 0 00-21.7 5.9l-19.9 34.5c-4.4 7.6-1.8 17.4 5.8 21.8L856.3 800a15.9 15.9 0 0021.7-5.9l19.9-34.5c4.4-7.6 1.7-17.4-5.8-21.8zM760 344a15.9 15.9 0 0021.7 5.9L892 286.2c7.6-4.4 10.2-14.2 5.8-21.8L878 230a15.9 15.9 0 00-21.7-5.9L746 287.8a15.99 15.99 0 00-5.8 21.8L760 344z'],
        // Robot (Ant Design RobotOutlined): cabecera de la pestana IA en
        // Ajustes. Se diferencia de 'gear' (engranaje) y 'help' (signo ?).
        robot: ['M300 328a60 60 0 10120 0 60 60 0 10-120 0zM852 64H172c-17.7 0-32 14.3-32 32v660c0 17.7 14.3 32 32 32h680c17.7 0 32-14.3 32-32V96c0-17.7-14.3-32-32-32zm-32 660H204V128h616v596zM604 328a60 60 0 10120 0 60 60 0 10-120 0zm250.2 556H169.8c-16.5 0-29.8 14.3-29.8 32v36c0 4.4 3.3 8 7.4 8h729.1c4.1 0 7.4-3.6 7.4-8v-36c.1-17.7-13.2-32-29.7-32zM664 508H360c-4.4 0-8 3.6-8 8v60c0 4.4 3.6 8 8 8h304c4.4 0 8-3.6 8-8v-60c0-4.4-3.6-8-8-8z']
    });
    function naSvg(paths) {
        if (!paths || !paths.length) return '';
        return '<svg class="rondo-na" viewBox="64 64 896 896" aria-hidden="true" focusable="false">'
            + paths.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</svg>';
    }
    // UIS: mismo interfaz que antes, pero devuelve el SVG de Ant Design.
    const UIS = new Proxy({}, {
        get(_, k) { return naSvg(NA_ICONS[k]); },
        has(_, k) { return Object.prototype.hasOwnProperty.call(NA_ICONS, k); },
        ownKeys() { return Object.keys(NA_ICONS); }
    });

    /* Voces online gratis (StreamElements / AWS Polly). El endpoint es
     * CORS-enabled y no requiere API key. Se usa como alternativa a las
     * voces del sistema (Web Speech API). */
    // Solo voces en ESPANOL (la interfaz y los avisos son en espanol).
    // Son las voces de AWS Polly; las entienden tanto ttsmp3.com (motor
    // principal, gratis y sin key) como StreamElements (alternativa).
    const TTS_ONLINE_VOCES = Object.freeze([
        { v: 'Mia', l: 'es-MX', n: 'Mia \u00b7 espa\u00f1ol (M\u00e9xico)' },
        { v: 'Miguel', l: 'es-US', n: 'Miguel \u00b7 espa\u00f1ol (EE. UU.)' },
        { v: 'Penelope', l: 'es-US', n: 'Penelope \u00b7 espa\u00f1ol (EE. UU.)' },
        { v: 'Lupe', l: 'es-US', n: 'Lupe \u00b7 espa\u00f1ol (EE. UU.)' },
        { v: 'Lucia', l: 'es-ES', n: 'Lucia \u00b7 espa\u00f1ol (Espa\u00f1a)' },
        { v: 'Enrique', l: 'es-ES', n: 'Enrique \u00b7 espa\u00f1ol (Espa\u00f1a)' },
        { v: 'Conchita', l: 'es-ES', n: 'Conchita \u00b7 espa\u00f1ol (Espa\u00f1a)' }
    ]);
    // Voces en ESPANOL de MiniMax (T2A). MiniMax da un free tier con API key
    // y tiene 47 voces en espanol: mucha mas variedad que StreamElements.
    // Se piden a https://api.minimax.io/v1/t2a_v2 (o el endpoint que pongas).
    const TTS_MINIMAX_VOCES = Object.freeze([
        { v: 'Spanish_SereneWoman', n: 'Serene Woman' },
        { v: 'Spanish_MaturePartner', n: 'Mature Partner' },
        { v: 'Spanish_CaptivatingStoryteller', n: 'Captivating Storyteller' },
        { v: 'Spanish_Narrator', n: 'Narrator' },
        { v: 'Spanish_WiseScholar', n: 'Wise Scholar' },
        { v: 'Spanish_Kind-heartedGirl', n: 'Kind-hearted Girl' },
        { v: 'Spanish_DeterminedManager', n: 'Determined Manager' },
        { v: 'Spanish_BossyLeader', n: 'Bossy Leader' },
        { v: 'Spanish_ReservedYoungMan', n: 'Reserved Young Man' },
        { v: 'Spanish_ConfidentWoman', n: 'Confident Woman' },
        { v: 'Spanish_ThoughtfulMan', n: 'Thoughtful Man' },
        { v: 'Spanish_Strong-WilledBoy', n: 'Strong-willed Boy' },
        { v: 'Spanish_SophisticatedLady', n: 'Sophisticated Lady' },
        { v: 'Spanish_RationalMan', n: 'Rational Man' },
        { v: 'Spanish_AnimeCharacter', n: 'Anime Character' },
        { v: 'Spanish_Deep-tonedMan', n: 'Deep-toned Man' },
        { v: 'Spanish_Fussyhostess', n: 'Fussy Hostess' },
        { v: 'Spanish_SincereTeen', n: 'Sincere Teen' },
        { v: 'Spanish_FrankLady', n: 'Frank Lady' },
        { v: 'Spanish_Comedian', n: 'Comedian' },
        { v: 'Spanish_Debator', n: 'Debator' },
        { v: 'Spanish_ToughBoss', n: 'Tough Boss' },
        { v: 'Spanish_Wiselady', n: 'Wise Lady' },
        { v: 'Spanish_Steadymentor', n: 'Steady Mentor' },
        { v: 'Spanish_Jovialman', n: 'Jovial Man' },
        { v: 'Spanish_SantaClaus', n: 'Santa Claus' },
        { v: 'Spanish_Rudolph', n: 'Rudolph' },
        { v: 'Spanish_Intonategirl', n: 'Intonate Girl' },
        { v: 'Spanish_Arnold', n: 'Arnold' },
        { v: 'Spanish_Ghost', n: 'Ghost' },
        { v: 'Spanish_HumorousElder', n: 'Humorous Elder' },
        { v: 'Spanish_EnergeticBoy', n: 'Energetic Boy' },
        { v: 'Spanish_WhimsicalGirl', n: 'Whimsical Girl' },
        { v: 'Spanish_StrictBoss', n: 'Strict Boss' },
        { v: 'Spanish_ReliableMan', n: 'Reliable Man' },
        { v: 'Spanish_SereneElder', n: 'Serene Elder' },
        { v: 'Spanish_AngryMan', n: 'Angry Man' },
        { v: 'Spanish_AssertiveQueen', n: 'Assertive Queen' },
        { v: 'Spanish_CaringGirlfriend', n: 'Caring Girlfriend' },
        { v: 'Spanish_PowerfulSoldier', n: 'Powerful Soldier' },
        { v: 'Spanish_PassionateWarrior', n: 'Passionate Warrior' },
        { v: 'Spanish_ChattyGirl', n: 'Chatty Girl' },
        { v: 'Spanish_RomanticHusband', n: 'Romantic Husband' },
        { v: 'Spanish_CompellingGirl', n: 'Compelling Girl' },
        { v: 'Spanish_PowerfulVeteran', n: 'Powerful Veteran' },
        { v: 'Spanish_SensibleManager', n: 'Sensible Manager' },
        { v: 'Spanish_ThoughtfulLady', n: 'Thoughtful Lady' }
    ]);
    // Simbolo Unicode por severidad (para listas que NO usan Material Icons).
    const SEV_UIS = Object.freeze({
        critico: UIS.error, alto: UIS.warn, medio: UIS.warn, bajo: UIS.info, ok: UIS.ok
    });

    const COL = Object.freeze({
        critico: '#b71c1c', alto: '#e65100', medio: '#f9a825',
        bajo: '#1565c0', ok: '#2e7d32'
    });

    /* ============================== IDIOMA ============================== */
    const LANG = Object.freeze({
        titlePanel: 'Rondo',
        busq: 'Filtrar eco / placa / zona…',
        velProm: 'km/h prom.',
        criticasHoy: 'críticas',
        recientes: 'Avisos recientes',
        recientesNone: 'Sin avisos recientes.',
        geoNone: 'No hay geocercas cargadas. Activa "Cargar geocercas" en Configuración.',
        sinCoin: 'Sin coincidencias.',
        sinUni: 'Sin unidades.',
        listaEco: 'Lista vigilada (eco o eco=destino, una por línea)',
        guardado: 'Configuración guardada',
        importar: 'Configuración importada'
    });

/* ====================== VERSION Y ACTUALIZACIONES ======================
 * El sistema de updates tenia tres bugs que hacian que Rondo creyera
 * estar desactualizado aunque tuviera la version mas reciente:
 *
 *   1) La constante VER quedaba en '5.13.1' cada vez que se bumpeaba
 *      @version (se actualizaba la cabecera metadata pero no este
 *      literal). Eso hacia que la comparacion local vs remota siempre
 *      pareciera "hay update".
 *
 *   2) fetchVersionRemota() usaba fetch() directo. El host de
 *      raw.githubusercontent.com NO manda cabeceras CORS, asi que el
 *      check fallaba en cuanto la pagina tenia su propio CSP o el
 *      navegador aplicaba el sandbox del userscript. El script caia
 *      silenciosamente al estado 'error' y volvia al estado 'idle' al
 *      reintentar, sin mostrar nada util.
 *
 *   3) Si el check fallaba, el script asumia version actual en vez de
 *      marcar 'unknown' -> el usuario no sabia que no se habia
 *      comprobado nada.
 *
 * Solucion:
 *   - VER se autodetecta del propio @version del archivo via
 *     document.currentScript (single source of truth: imposible
 *     olvidarse de bumpearla). Si falla, cae al literal declarado.
 *   - Self-check en arranque: si VER declarado y VER detectado del
 *     fuente no coinciden, log de warning (catches la deriva).
 *   - Se usa httpRequest() (que cae a GM_xmlhttpRequest) en lugar de
 *     fetch directo: salta CORS y CSP.
 *   - Tres fuentes independientes para la version remota, probadas en
 *     orden hasta que una responda:
 *       a) raw.githubusercontent.com/.../main/rondo.user.js (canal main)
 *       b) raw.githubusercontent.com/.../dev/rondo.user.js (canal dev)
 *       c) api.github.com/repos/.../contents/changelogs (directorio:
 *          toma el ultimo .md por nombre y extrae la version del filename)
 *   - Estado explicito 'unknown' cuando ninguna fuente responde (no
 *     mentir al usuario diciendo que esta al dia).
 *   - lastCheck se persiste en localStorage para que el timestamp
 *     sobreviva a recargas.
 *   - Chip de version siempre visible en la cabecera del panel.
 *   - Re-check al recuperar foco (visibilitychange/focus) ademas del
 *     intervalo de 6h.
 */
    // v5.14.1: VER declarado como fallback. El valor REAL se detecta del
    // @version del propio archivo en el arranque (ver autodetectarVER()).
    // Mantener sincronizado al bumpear la version (tests/ui.test.js lo
    // verifica).
    const VER = '8.18.1';
    const UPDATE_URL = 'https://raw.githubusercontent.com/leriart/AE-Track/main/rondo.user.js';
    const UPDATE_URL_DEV = 'https://raw.githubusercontent.com/leriart/AE-Track/dev/rondo.user.js';
    const UPDATE_CHANGELOGS_API = 'https://api.github.com/repos/leriart/AE-Track/contents/changelogs';
    const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h (antes 30min: demasiado ruido)
    const UPDATE_HTTP_TIMEOUT_MS = 12000;
    // Autodetecta la version leyendo el @version del propio archivo
    // (single source of truth). Solo funciona en navegadores que
    // exponen document.currentScript; en el resto cae al literal VER.
    function autodetectarVER() {
        try {
            const cs = document.currentScript;
            if (!cs || !cs.src) return null;
            // Tampermonkey/Violentmonkey exponen cs.src como blob: o file:
            // con permisos para fetchearlo (CORS-safe). GM_xmlhttpRequest
            // ademas acepta schemes file: y blob: aunque fetch normal no.
            const gm = gmXhr();
            if (!gm) return null;
            // Sin async/await aqui: devolvemos null y dejamos que
            // el background loader (init) haga el fetch async para
            // mostrar el aviso si deriva.
            gm({
                method: 'GET',
                url: cs.src,
                onload: (r) => {
                    const v = parseVersionHeader(r.responseText || '');
                    if (v && v !== VER) {
                        try { console.warn('[Rondo] VER declarado (' + VER + ') no coincide con @version detectado (' + v + ').'); } catch (_) { /* noop */ }
                        APP.update.verDeclDeriva = { declarado: VER, detectado: v };
                        // v6.0.5: desfase = el gestor cargo un chunk cacheado
                        // viejo (VER) distinto del bootstrap (@version). Se
                        // marca para avisar y ofrecer reinstalar/actualizar.
                        APP.update.stale = { declarado: VER, detectado: v };
                        APP.update.state = 'stale';
                        try { paintVersionChip(); } catch (_) { /* noop */ }
                        try { pintarInfoUpdate(); } catch (_) { /* noop */ }
                    }
                },
                onerror: () => { /* noop */ }
            });
        } catch (_) { /* noop */ }
        return null;
    }
    function parseVersionHeader(text) {
        if (!text || typeof text !== 'string') return null;
        // Busca la primera linea @version valida (ignorando prefijos raros).
        const m = text.match(/@version\s+([0-9]+(?:\.[0-9]+){0,3}[a-zA-Z0-9._\-]*)/);
        return m ? m[1] : null;
    }
    function cmpVersion(a, b) {
        // Null-safe: cualquier argumento invalido -> 0 (no opinion).
        if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return 0;
        const norm = (s) => String(s).toLowerCase().replace(/[^0-9.]/g, '');
        const pa = norm(a).split('.').map(Number);
        const pb = norm(b).split('.').map(Number);
        const len = Math.max(pa.length, pb.length);
        for (let i = 0; i < len; i++) {
            const x = pa[i] || 0, y = pb[i] || 0;
            if (x > y) return 1;
            if (x < y) return -1;
        }
        return 0;
    }
    // Lee la version del nombre de archivo del changelog (ej 5.14.0.md).
    function parseVersionFromFilename(name) {
        if (!name) return null;
        const m = String(name).match(/^(\d+(?:\.\d+){1,3})\.md$/);
        return m ? m[1] : null;
    }

    /* ============================ LOCALSTORAGE ============================ */
    const LS = Object.freeze({
        cfg: 'rondo.api.cfg',
        watch: 'rondo.api.watch',
        memo: 'rondo.api.memo',
        dismissed: 'rondo.api.dismissed',
        hist: 'rondo.api.hist',
        geo: 'rondo.api.geo',
        barra: 'rondo.api.barra',
        panelsize: 'rondo.api.panelsize',
        seleccion: 'rondo.api.seleccion',
        kpi: 'rondo.api.kpi',
        nmolestar: 'rondo.api.nmolestar',
        limites: 'rondo.api.limites',
        perfiles: 'rondo.api.perfiles',
        filtEstado: 'rondo.api.filtEstado',
        sortCol: 'rondo.api.sortCol',
        sortDir: 'rondo.api.sortDir',
        rutas: 'rondo.api.rutas',
        odometro: 'rondo.api.odometro',
        riesgo: 'rondo.api.riesgo',
        // v5.15: municipios de OpenStreetMap (poligonos/bbox) para la
        // tolerancia de desvio y como parada tipo "municipio".
        municipios: 'rondo.api.municipios',
        // v6.13: copia persistente de las geocercas creadas en Rondo. Solo
        // se escribe si el operador marca "Recordar en este navegador".
        geolocal: 'rondo.api.geolocal',
        // v7.x: eventos ya calculados del informe por geocerca, por unidad y
        // semana. Con una flota grande el barrido no cabe en una pasada, asi
        // que lo ya consultado se guarda: al recargar o al volver a generar
        // se continua solo por lo que falta en vez de empezar de cero.
        geoinf: 'rondo.api.geoinf',
        // Resultados de los informes por plantilla: filas ya calculadas por
        // la plataforma, por trozo. Permite repetir un informe largo sin
        // volver a pedirle lo mismo al servidor.
        infplant: 'rondo.api.infplant',
        // V8.0: filtros de cada plantilla de informe elegidos por el
        // operador (units, geozones...), para no tener que volver a
        // teclearlos cada vez.
        infplantfilt: 'rondo.api.infplantfilt',
        // V8.1: accesos que se revelan con un gesto oculto. Por ahora solo
        // "informes": 5 clics en el logo de la plataforma muestran el boton
        // de informes de la plataforma. Se recuerda para no repetir el gesto.
        revelado: 'rondo.api.revelado'
    });

    // Datos por pestaña (sessionStorage): cada pestaña tiene su propia copia.
    // Se migran desde LS en el primer acceso para no perder datos existentes.
    const SS = Object.freeze({
        watch: 'rondo.api.s.watch',
        memo: 'rondo.api.s.memo',
        dismissed: 'rondo.api.s.dismissed',
        hist: 'rondo.api.s.hist',
        geo: 'rondo.api.s.geo',
        seleccion: 'rondo.api.s.seleccion',
        kpi: 'rondo.api.s.kpi',
        limites: 'rondo.api.s.limites',
        orden: 'rondo.api.s.orden',
        viajes: 'rondo.api.s.viajes',
        riesgo: 'rondo.api.s.riesgo',
        iaCache: 'rondo.api.s.iaCache',
        // v5.15: planes de ruta multipunto por unidad (pestana).
        planes: 'rondo.api.s.planes',
        // v6.0.11: ultima pestana del panel usada (para retomarla al recargar).
        tab: 'rondo.api.s.tab',
        // v6.0.11: ultima seccion de Ajustes abierta (General, Reglas, IA...).
        cfgTab: 'rondo.api.s.cfgTab',
        // v6.12: estado de la alerta de geocercas de las unidades que NO son
        // vigiladas (flota completa). Las vigiladas lo llevan en su memo
        // normal, dentro de R.geoAlerta.
        geoAlerta: 'rondo.api.s.geoalerta',
        // v6.13: geocercas dibujadas en Rondo (fuera de la plataforma).
        geolocal: 'rondo.api.s.geolocal',
        // v8.15: vigilancia de combustible en vivo. Guarda solo lo imprescindible
        // (unidades ya vistas y ultima marca leida), no las muestras.
        combVivo: 'rondo.api.s.combvivo'
    });

    /* ============================ VALORES POR DEFECTO ============================ */
    const DEFAULTS = Object.freeze({
        pollMs: 10000,
        offlineMin: 5,
        gpsMin: 15,
        stopMin: 30,
        zonaMin: 20,
        descoMin: 25,
        velMax: 110,
        cooldownMin: 45,
        // v6.0.11: regla "exceso de velocidad sostenido". A diferencia de
        // `velocidad` (instantanea), exige mantener la velocidad por encima
        // del umbral durante N minutos, asi que no avisa por picos puntuales.
        velSostenidaKmh: 90,
        velSostenidaMin: 5,
        voice: true,
        voiceLang: 'es-MX',
        voiceVoice: '',         // nombre exacto de la voz del navegador (opcional)
        vozMotor: 'online',     // 'web' (navegador) | 'online' (StreamElements) | 'google'. Por defecto online: la Web Speech API no suena en muchos Linux.
        vozOnline: 'Mia',       // voz online (StreamElements/Polly)
        vozVolumen: 1,          // volumen 0..1
        vozTest: 'Aviso de prueba de Rondo. Unidad 1234 sin senal hace cinco minutos.', // frase del boton Probar voz

        // ── IA de razonamiento ───────────────────────────────────────────
        // El user mete su API key (se guarda en localStorage, prefijo
        // rondo.api.*, nunca sale del navegador salvo al endpoint del
        // proveedor). La IA se invoca manualmente desde el boton
        // "Analizar con IA" en cada aviso. Devuelve veredicto:
        //   {verdict:'falso_positivo'|'normal'|'sospechoso'|'critico',
        //    resumen:'...', recomendaciones:['...']}
        iaHabilitada: false,    // requiere API key para activarse
        iaProveedor: 'deepseek', // 'deepseek'|'nvidia'|'kimi'|'moonshot'|'minimax'|'custom'
        iaApiKey: '',           // API key (NUNCA sale del navegador salvo al endpoint)
        iaEndpoint: '',         // opcional: override del endpoint (util para Kimi.ai vs Moonshot)
        iaModelo: '',           // opcional: override del modelo (si vacio, usa el del proveedor)
        iaTemperature: '',      // opcional: '' = omitir (usa el default del modelo)
        iaMaxTokens: '',        // opcional: '' = omitir (usa el default del modelo)
        iaRadioPoisM: 250,      // radio (m) para pedir POIs a Overpass
        iaTimeoutS: 25,         // timeout para la llamada a la IA
        // v5.14: analisis en lote y resumen narrativo del informe.
        iaBatchMax: 25,         // tope de avisos que envia aiAnalizarLote en una sola llamada
        iaResumenInforme: true, // anadir bloque "## Resumen IA" al informe Markdown diario
        iaLimiteDiario: 200,    // tope blando de llamadas IA/dia (cache + colas)
        iaCacheTTL: 21600,      // TTL del cache de respuestas IA (s, 6h por defecto)
        // v6.0.11: topes del contexto que se manda a la IA (unidades y
        // geocercas). Antes estaban fijos en el codigo; ahora son ajustables
        // para ampliar o recortar el alcance del chat/analisis de flota.
        iaMaxUnidades: 120,     // unidades incluidas en el contexto de la IA
        iaMaxGeocercas: 1200,   // geocercas incluidas en el contexto de la IA
        // v6.0.9: la IA amplia el contexto consultando la API de Wialon
        // (campos personalizados e historial de las unidades mencionadas en
        // la pregunta). Solo lectura. El reporte del servidor es opcional
        // porque puede interferir con los reportes de la propia plataforma.
        iaContextoAPI: true,
        iaReporteServidor: false,
        beep: true,
        beepVol: 0.06,
        desktop: false,
        toastSeg: 12,
        severidadMin: 'bajo',
        watchAll: false,
        autoOpen: false,
        loadZones: true,
        geocode: true,
        historico: true,
        // v6.0.7: busqueda de lugares/municipios. Pais ISO (por defecto Mexico)
        // y sesgo por cercania a la unidad para no traer resultados en ingles
        // ni de otros paises.
        geoPais: 'mx',
        geoBiasKm: 200,
        verificar: false,
        verifSeg: 6,
        theme: 'oscuro',
        density: 'normal',
        acento: '#850D22',
        // v6.0.14: heredar el color de acento del skin de la plataforma
        // (AE-Track/Wialon) para que el panel combine con la pagina. Opt-in.
        temaPlataforma: false,
        // v6.9.1: reestiliza la pagina de la plataforma con la paleta de Rondo
        // (experimental, opt-in). Cubre acento, superficies, texto y bordes; se
        // aplica con !important sobre :root,html,body y respeta el tema claro/oscuro.
        estiloPagina: false,
        // Capa de rendimiento sobre la plataforma: menos repintado y
        // composicion (fuera desenfoques, filas/listas fuera de pantalla no se
        // pintan, imagenes diferidas, transiciones baratas). No toca la red ni
        // el JS de la plataforma; se apaga desde Ajustes.
        rendimientoPagina: true,
        idiomaPlataforma: false,
        escalaUI: 1,
        contornos: true,
        contornoHoras: 24,
        mostrarCoords: false,
        panelLado: 'derecha',
        panelAncho: 460,
        panelVisible: false,
        ocultarAlClicFuera: true,
        confirmarCierre: true,
        osrm: true,
        overpass: false,
        desvioM: 250,
        desvioMin: 5,
        retornoM: 400,
        retornoPct: 25,
        giroGrados: 130,
        giroMin: 3,
        demoraBaseMin: 30,
        trazado: true,
        trazadoMax: 500,
        partidaHoras: 6,
        paradaMin: 15,
        // Replay: un hueco de reporte >= N min con la posicion practicamente
        // igual se interpreta como parada con el motor apagado (la unidad
        // dejo de reportar). Sirve para clasificar las paradas cuando la
        // instalacion no expone un sensor de motor.
        replayGapMin: 15,
        // Opciones del reporte PDF del recorrido (checkboxes de la pestana
        // Replay). Cada clave decide si esa parte aparece en el PDF.
        replayReporte: Object.freeze({
            mapa: true, kpis: true, paradas: true, eventos: true,
            puntos: true, coords: true, soloOff: false
        }),
        historialHoras: 168,
        analizarAuto: true,
        autoRuta: false,
        autoRutaModo: 'osrm',
        caravanaM: 300,
        caravanaCercaM: 2000,
        // Zonas de riesgo. Por defecto URL vac\u00eda: Rondo no intenta cargar nada
        // hasta que el usuario pegue una URL en Ajustes > Riesgo.
        riesgoUrl: '',
        riesgoFormato: 'auto',   // 'csv' | 'json' | 'auto'
        riesgoMinScore: 1,
        riesgoRadioMul: 1,
        // v5.14: regla predictiva de aproximacion a zona de riesgo. Avisa
        // ANTES de que la unidad llegue a la zona (no despues como
        // riesgoSinSenal). Pensado para horarios nocturnos y ventanas de
        // alto riesgo (deshuesaderos, lotes, etc).
        riesgoPredictMinScore: 4,         // score minimo de la zona para disparar
        riesgoPredictBufferM: 500,        // metros extra de anticipacion mas alla del radio
        riesgoPredictNocturno: false,     // si true, solo dispara de noche
        riesgoPredictNocturnoDesde: '22:00',
        riesgoPredictNocturnoHasta: '05:00',
        riesgoPredictVelMin: 5,           // km/h: ignorar unidades detenidas
        riesgoPredictCooldownS: 300,      // segundos entre alertas repetidas por misma unidad+zona
        // v5.14.4: regla "detenida en geocerca". Dispara una sola vez
        // por episodio (cuando la unidad lleva N min parada dentro de
        // una geocerca). Si la unidad se mueve o sale de la geocerca,
        // rearma para volver a avisar en el siguiente episodio.
        geocercaDetenidoMin: 5,          // minutos detenido dentro de geocerca para alertar
        // v6.0.2: segundos que debe sostenerse un cambio de geocerca antes de
        // avisar ENTER/EXIT. Evita el parpadeo de avisos cuando el GPS oscila
        // en el borde de una geocerca.
        geocercaEstableSeg: 15,
        // v6.12: "Alerta de geocercas" (pestana Zonas > Geocercas). Cada
        // geocerca lleva SU PROPIA alerta, editable desde la campana de su
        // tarjeta: a quien vigila, con que gravedad y si dispara al pasar,
        // al detenerse o al detenerse con el motor apagado.
        // porZona: nombre de la geocerca -> ajustes; reglas.geoAlerta es el
        // interruptor maestro de todas ellas.
        geoAlertas: Object.freeze({
            // nombre de la geocerca -> { on, alcance, severidad, disparo,
            // minMin, motorMin, estableSeg, cooldownS }
            porZona: Object.freeze({}),
            // 'vigiladas' (solo la lista vigilada) | 'todas'
            alcance: 'vigiladas',
            // 'bajo' | 'medio' | 'alto' | 'critico'
            severidad: 'medio',
            // 'paso' (solo pasar) | 'detenida' | 'motor' (parada + motor apagado)
            disparo: 'paso',
            // minutos parada dentro para el disparador 'detenida'
            minMin: 2,
            // minutos sin reportar posicion = motor apagado (estimado)
            motorMin: 15,
            // histeresis: segundos dentro antes de dar la entrada
            estableSeg: 20,
            // 0 = usar el cooldown global de alertas
            cooldownS: 0
        }),
        // v8.3: deteccion PROPIA de robo/perdida de combustible (fragmento 56).
        // v8.15: calibracion crudo->litros y alerta EN VIVO (fragmento 61);
        // ver docs/COMBUSTIBLE.md. Apagada por defecto: se enciende en
        // Ajustes > Reglas > Combustible en vivo. Los tunables del informe
        // son los de COMB_DEF; los del vivo, los de COMB_VIVO_DEF.
        combustible: Object.freeze({
            // interruptor maestro del algoritmo propio
            on: false,
            // delta (L) por debajo del cual la caida es solo ruido
            litrosMin: 3,
            // ventana (min) para medir una caida
            ventanaMin: 2,
            // L/min: por encima y en menos de 5 s es un escalon de sensor
            ritmoMax: 60,
            // radio (m) para contar unidades carnada en el mismo punto
            radioM: 30,
            // si el nivel vuelve en menos de N min fue salpicadura/rebote
            reversionMin: 5,
            // +/- min para marcar un llenado contiguo
            llenadoMin: 30,
            // L/min: por debajo y sostenido es fuga (no un trasvase)
            fugaRitmo: 2,
            // duracion minima (s) para hablar de fuga
            fugaMinSeg: 1800,
            // capacidad tipica del tanque para filtrar deltas imposibles
            capacidadL: 400,
            // banda de ruido minima (L) si la serie es muy plana
            bandaMin: 0.5,
            // sigmas de MAD que forman la banda de ruido
            bandaK: 3,
            // 0 = la convergencia no filtra por hora (solo radio)
            convVentanaMin: 0,
            // ── v8.15: ALERTA EN VIVO ─────────────────────────────────────
            // Vigila el nivel de combustible mientras Rondo corre y avisa en
            // cuanto detecta un escalon sostenido con la unidad parada.
            // Requiere `on`. `alcance`: 'vigiladas' (lista seleccionada) o
            // 'flota' (todas las unidades con sensor de combustible).
            vivo: true,
            alcance: 'vigiladas',
            // cada cuanto se consulta la API (s)
            seg: 60,
            // unidades por ciclo cuando el alcance es 'flota' (rotacion)
            lote: 8,
            // caida minima (L) para avisar
            litrosVivo: 25,
            // umbral = max(litrosVivo, ruidoK * sigma del sensor)
            ruidoK: 6,
            // minutos de meseta estable antes del escalon
            antMin: 30,
            // minutos de meseta estable despues (confirmacion)
            postMin: 15,
            // desviacion maxima (L) dentro de una meseta
            estabL: 3,
            // km/h por encima de esto la unidad se movia
            velMax: 3,
            // si el nivel vuelve antes de N min, no fue perdida
            recuperaMinVivo: 120,
            // subida (L) que delata un repostaje cercano
            repostajeL: 15,
            // tope de cordura para el total de tanques (L)
            capacidadVivo: 900,
            // puntaje minimo 0-7 para avisar
            puntajeMin: 5,
            // horas minimas entre dos avisos de la misma unidad
            cooldownVivoMin: 180,
            // un evento mas viejo que N min ya no se avisa (evita alarmas
            // de historial al arrancar)
            recenciaMin: 180,
            // minutos de historial que se bajan al arrancar cada unidad (la
            // deteccion necesita 30 min de meseta + 15 de confirmacion)
            arranqueMin: 120
        }),
        // v8.16: alertas por correo con una API gratuita. Apagado por defecto.
        // La API key vive en el localStorage de este navegador, igual que la de
        // IA; solo se envia al endpoint del proveedor elegido.
        correo: Object.freeze({
            on: false,
            // 'brevo' (300/dia, destinatarios libres) o 'formsubmit' (sin cuenta)
            proveedor: 'brevo',
            apiKey: '',
            // remitente verificado en Brevo (obligatorio para Brevo)
            remitente: '',
            nombreRemitente: 'Rondo',
            // lista separada por comas, punto y coma o espacios
            destinatarios: '',
            // 'combustible' | 'combustible+riesgo' | 'todas'
            reglas: 'combustible',
            // severidad minima: bajo | medio | alto | critico
            sevMin: 'alto',
            // tope de correos por hora (evita inundar el buzon)
            maxHora: 20,
            asuntoPrefijo: '[Rondo]'
        }),
        // v8.17: registro local de choferes para el informe y el correo.
        // Una linea por asignacion: ECO, Nombre, desde, hasta (fechas ISO
        // opcionales). Se usa el chofer vigente a la hora del evento; si la
        // plataforma devuelve un conductor actual, se usa como respaldo.
        choferes: '',
        // v5.15: tolerancia de desvio por municipio. Mientras la unidad siga
        // DENTRO de un municipio por el que pasa su ruta (o una de sus
        // paradas), el desvio no se marca hasta desvioMunicipioM metros.
        desvioMunicipio: true,
        desvioMunicipioM: 3000,
        // v5.15: radio (m) para considerar "llego" a cada parada del plan.
        paradaLlegadaM: 150,
        // v6.13: las geocercas dibujadas en Rondo viven en la sesion. Con
        // esto a true se guardan tambien en localStorage y sobreviven a
        // cerrar el navegador (si no, se pierden al recargar).
        geolocalRecordar: false,
        // v5.14.7: checkbox del chat IA. false = solo vigiladas (default,
        // mas enfocado), true = toda la flota que reporta en la plataforma.
        chatTodaFlota: false,
        horario: Object.freeze({ on: true, desde: '06:00', hasta: '23:00' }),
        reglas: Object.freeze({
            offline: true,
            gpsPerdido: true,
            detenido: true,
            zona: true,
            geocerca: true,
            destino: false,
            desconexion: true,
            velocidad: false,
            // v6.0.11: exceso sostenido (velocidad por encima del umbral
            // durante velSostenidaMin minutos). Apagada por defecto.
            velocidadSostenida: false,
            desvio: false,
            retorno: false,
            giroU: false,
            demoraBase: false,
            riesgoSinSenal: true,
            // v5.14: alerta predictiva cuando una unidad en movimiento se
            // aproxima a una zona de alto riesgo. Apagada por defecto
            // para no generar ruido; se recomienda activarla en flotas
            // con paradas recurrentes cerca de deshuesaderos/lotes.
            riesgoPredict: false,
            // v5.14.4: alerta "detenida en geocerca". Cuando una unidad
            // lleva >= X min detenida DENTRO de una geocerca (no fuera,
            // no en movimiento), avisa con el texto literal pedido:
            // "La unidad X se encuentra detenida en la geocerca Y".
            geocercaDetenido: true,
            // v6.12: alerta de geocercas (seleccion de geocercas + gravedad
            // + disparador). Se configura en la pestana Zonas > Geocercas;
            // aqui solo el interruptor, igual que las demas reglas.
            geoAlerta: false
        })
    });

    /* ============================ UTILIDADES ============================ */
    const sleep = (ms) => new Promise((res) => { setTimeout(res, ms); });

    function readJSON(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (raw == null) return fallback;
            const v = JSON.parse(raw);
            return v == null ? fallback : v;
        } catch (_) { return fallback; }
    }

    function writeJSON(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); }
        catch (e) {
            // Cuota llena o almacenamiento bloqueado: el dato NO persiste.
            // Se contabiliza para el panel de Diagnostico y se avisa una sola
            // vez para no inundar la consola en cada guardado (el caso tipico
            // es guardar la config repetidamente y perderla).
            writeJSON._fallos = (writeJSON._fallos || 0) + 1;
            if (!writeJSON._avisado) {
                writeJSON._avisado = true;
                try { console.warn('[Rondo] no se pudo guardar en localStorage (' + key + '):', (e && e.message) || e); } catch (_) { /* noop */ }
            }
        }
    }

    // sessionStorage por pestaña. Migra desde LS la primera vez para no perder
    // los datos guardados en versiones anteriores.
    function readSession(key, fallback, legacyKey) {
        // 1) Intento en sessionStorage. Si el JSON esta corrupto caemos al
        //    legado: es mas probable recuperar el dato global que rendirnos.
        try {
            const raw = sessionStorage.getItem(key);
            if (raw != null) {
                const v = JSON.parse(raw);
                if (v != null) return v;
            }
        } catch (_) { /* storage bloqueado o JSON corrupto: probar legado */ }
        if (legacyKey) {
            // Copia la lista antigua (global) a esta pestaña la primera vez.
            // No borramos la clave global: otras pestanas aun pueden migrar.
            try {
                const legacy = localStorage.getItem(legacyKey);
                if (legacy != null) {
                    const parsed = JSON.parse(legacy);
                    if (parsed != null) {
                        sessionStorage.setItem(key, JSON.stringify(parsed));
                        return parsed;
                    }
                }
            } catch (_) { /* noop */ }
        }
        return fallback;
    }
    function writeSession(key, value) {
        try { sessionStorage.setItem(key, JSON.stringify(value)); }
        catch (_) { writeSession._fallos = (writeSession._fallos || 0) + 1; }
    }
    function readSessionArray(key, fallback, legacyKey) {
        const v = readSession(key, fallback, legacyKey);
        return Array.isArray(v) ? v : fallback;
    }
    function readSessionObject(key, fallback, legacyKey) {
        const v = readSession(key, fallback, legacyKey);
        return (v && typeof v === 'object' && !Array.isArray(v)) ? v : fallback;
    }

    function readArray(key, fallback) {
        const v = readJSON(key, fallback);
        return Array.isArray(v) ? v : fallback;
    }

    function readObject(key, fallback) {
        const v = readJSON(key, fallback);
        return (v && typeof v === 'object' && !Array.isArray(v)) ? v : fallback;
    }

    function deepMerge(over, base) {
        const out = Object.assign({}, base, over);
        if (base.reglas) out.reglas = Object.assign({}, base.reglas, (over && over.reglas) || {});
        if (base.horario) out.horario = Object.assign({}, base.horario, (over && over.horario) || {});
        // v6.12: geoAlertas tambien es un grupo de opciones: si el cfg guardado
        // trae solo algunas claves, las que faltan deben venir de DEFAULTS.
        if (base.geoAlertas) out.geoAlertas = Object.assign({}, base.geoAlertas, (over && over.geoAlertas) || {});
        // v8.15: combustible tambien es un grupo de opciones (informe + vivo).
        if (base.combustible) out.combustible = Object.assign({}, base.combustible, (over && over.combustible) || {});
        // v8.16: correo es otro grupo de opciones.
        if (base.correo) out.correo = Object.assign({}, base.correo, (over && over.correo) || {});
        return out;
    }

    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    // Cache acotada de normalizacion. norm() se llama en bucles (busqueda
    // difusa, municipios, comparacion de paradas) sobre los mismos textos una
    // y otra vez. Si crece demasiado se vacia para no retener memoria.
    const NORM_CACHE = new Map();
    function norm(s) {
        const t = (s == null) ? '' : String(s);
        const hit = NORM_CACHE.get(t);
        if (hit !== undefined) return hit;
        const out = t.normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
        if (NORM_CACHE.size >= 2000) NORM_CACHE.clear();
        NORM_CACHE.set(t, out);
        return out;
    }

    function pickSeverity(level) {
        return { bajo: 1, medio: 2, alto: 3, critico: 4 }[level] || 1;
    }

    function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }

    // Ejecuta `fn` sobre `items` con un maximo de `limite` tareas a la vez y
    // devuelve los resultados en el orden original. El refresco lo usa para
    // una flota grande: antes evaluaba las unidades en serie y una sola
    // geocodificacion (1,1 s por la cuota de Nominatim) o una consulta de
    // historial detenia a todas las demas. Los errores se aislan por elemento
    // (se avisan por `onError` y el lote continua con el siguiente).
    async function rxEnLotes(items, limite, fn, onError) {
        const lista = Array.isArray(items) ? items : [];
        const total = lista.length;
        const n = Math.max(1, Math.min(total || 1, parseInt(limite, 10) || 1));
        const out = new Array(total);
        let siguiente = 0;
        const obrero = async () => {
            while (true) {
                const i = siguiente++;
                if (i >= total) return;
                try {
                    out[i] = await fn(lista[i], i);
                } catch (e) {
                    if (typeof onError === 'function') onError(e, lista[i], i);
                }
            }
        };
        const tareas = [];
        for (let k = 0; k < n; k++) tareas.push(obrero());
        await Promise.all(tareas);
        return out;
    }

    function isoNum(v, d) {
        const n = parseInt(v, 10);
        return Number.isFinite(n) ? n : d;
    }

    /* ============================ ESTADO ============================ */
    const APP = {
        unidades: [],
        zonas: [],
        zonasPorNombre: new Map(),
        zonasIndex: null,       // indice espacial de geocercas (v6.0.2)
        zonasDiag: null,        // diagnostico de la ultima extraccion de geocercas
        watchMap: readSessionObject(SS.watch, {}, LS.watch),
        seleccion: new Set(readSessionArray(SS.seleccion, [], LS.seleccion)),
        dismissed: new Set(readSessionArray(SS.dismissed, [], LS.dismissed)),
        memo: readSessionObject(SS.memo, {}, LS.memo),
        historial: readSessionArray(SS.hist, [], LS.hist),
        geoCache: readSessionObject(SS.geo, {}, LS.geo),
        limites: readSessionObject(SS.limites, {}, LS.limites),
        perfiles: readObject(LS.perfiles, {}),
        rutas: readObject(LS.rutas, {}),
        // v5.15: planes de ruta multipunto por unidad. Si no hay plan se
        // deriva del destino simple (watchMap) para no romper lo existente.
        planes: readSessionObject(SS.planes, {}, null),
        // v5.15: municipios OSM (poligono o bbox) persistidos localmente.
        municipios: readArray(LS.municipios, []),
        municipiosRiesgo: [],   // aproximacion derivada de las zonas de riesgo
        odometro: readObject(LS.odometro, {}),
        viajes: readSessionObject(SS.viajes, {}, null),
        trazas: {},
        grafoCache: {},
        snapMemo: {},
        barra: readObject(LS.barra, {
            x: null, y: null, plegada: false, vertical: false,
            botones: { main: true, panel: true, close: true }
        }),
        panelSize: readJSON(LS.panelsize, null),
        noMolestar: readJSON(LS.nmolestar, null),
        kpi: readSessionObject(SS.kpi, { online: [], offline: [] }, LS.kpi),
        config: deepMerge(readObject(LS.cfg, {}), DEFAULTS),

        timer: null,
        timerVerif: null,
        timerVerifBusy: false,
        refBusy: false,
        cooldowns: {},
        geoQueue: 0,
        geoLast: 0,

        // v6.0.11: se recuerda la ultima pestana usada (por pestaña del
        // navegador) para retomar donde se dejo. Solo se aceptan conocidas.
        tab: (function () {
            const t = readSession(SS.tab, 'dash');
            return ['dash', 'unidades', 'alertas', 'rutas', 'zonas', 'caravana', 'replay', 'chat'].indexOf(t) >= 0 ? t : 'dash';
        })(),
        filtSever: 'todas',
        filtro: '',
        filtEstado: readJSON(LS.filtEstado, 'todas'),
        sortCol: readJSON(LS.sortCol, ''),
        sortDir: readJSON(LS.sortDir, 'asc'),
        panelHidden: true,
        update: { state: 'idle', remote: null, local: VER },
        unlocked: false,
        consultaRestante: 0,
        stats: { erroresReglas: 0, astarCap: 0 },
        // v5.15.2: velocidad suavizada por unidad (media exponencial) para
        // ETAs y estados mas estables, sin depender del ultimo reporte.
        velSuave: {},
        // v6.0.11: marca de tiempo (s) de la ultima muestra de velocidad; el
        // suavizado se pondera por el tiempo real entre reportes.
        velSuaveTs: {},
        // v6.0.6: cache de resolucion de paradas (texto -> tipo/coords) y
        // control de reintentos del trazado automatico (2 automaticos + manual).
        resolucionCache: {},
        rutaIntentos: {},
        rutaTrazando: false,
        rutaRetryTimer: null,
        geoRef: null,        // punto de referencia para sesgar busquedas OSM (v6.0.7)
        caravanaEco: '',

        // Riesgo: zonas de alto riesgo para flota, consultadas en cada arranque
        // desde APP.config.riesgoUrl. Sin default; vive solo en memoria.
        riesgo: null,           // Array<Item> o null si no se carg\u00f3 a\u00fan.
        riesgoTs: 0,            // ms de la ultima carga exitosa.
        riesgoErr: null,        // String del ultimo error o null.
        riesgoEstado: 'idle',   // 'idle' | 'cargando' | 'ok' | 'error'
        _riesgoFetched: '',     // ultima URL por la que se pidi\u00f3 cargar
        // Estado de UI de la pestana Riesgo (sesion; se pierde al recargar).
        riesgoFiltro: '',       // texto libre (estado / municipio / delito / id)
        riesgoNivel: 'todas',   // 'todas' | 'alto' | 'medio' | 'bajo'
        riesgoOrden: 'score',   // 'score' | 'estado' | 'municipio' | 'radio'
        riesgoVista: 'grupo',   // 'grupo' (por estado) | 'plano' (lista)
        riesgoColapsado: {},    // mapa estado -> bool (true = colapsado)
        zonasVista: 'geocercas', // 'geocercas' | 'riesgo' (segmentado de la pestana Zonas)
        // v5.15: filtros/orden de las geocercas (pestana Zonas > Geocercas).
        geoFiltro: '',
        geoOrden: 'nombre',
        geoRol: 'todas',
        // v6.12: "Alerta de geocercas" (pestana Zonas > Geocercas). Cada
        // geocerca se configura por separado desde la campana de su tarjeta.
        // Estado por unidad (clave -> zona + minutos) de quien esta dentro de
        // una geocerca vigilada. Solo memoria: se recalcula cada refresco.
        geoAlertaVivo: {},
        // Episodios (histeresis) de las unidades NO vigiladas cuando el
        // alcance es "toda la flota"; las vigiladas van en APP.memo.
        memoGeoAlerta: readSessionObject(SS.geoAlerta, {}, null),
        // v6.13: geocercas creadas en Rondo (fuera de la plataforma). Se
        // leen del storage pero NO se meten en APP.zonas todavia: se fusionan
        // al terminar de cargar las de la plataforma, para que el refresco
        // siga pudiendo consultar la API si APP.zonas esta vacia.
        zonasLocales: readArray(SS.geolocal, []),
        // v6.14: que se previsualiza en el mapa del editor de geocercas:
        // 'todas' | 'app' | 'plat' (solo la plataforma).
        geoPreview: 'todas',
        // V8.1: accesos revelados con gestos ocultos (p. ej. 5 clics en el
        // logo -> "informes"). Persistente: una vez revelado no se repite.
        revelado: readObject(LS.revelado, {})
    };
    APP.panelHidden = !APP.config.panelVisible;
    // v8.18.1: el modo ligero superpuesto se retiro; si quedo la clave en
    // configuraciones guardadas, se limpia para no arrastrarla en backups.
    if (Object.prototype.hasOwnProperty.call(APP.config, 'modoLigero')) {
        try { delete APP.config.modoLigero; writeJSON(LS.cfg, APP.config); } catch (_) { /* noop */ }
    }
    APP.orden = readSessionArray(SS.orden, [], null);
    APP.ordenModo = '';
    APP.barra.botones = Object.assign({ main: true, panel: true, close: true }, APP.barra.botones || {});
    if (!Array.isArray(APP.kpi.online)) APP.kpi.online = [];
    if (!Array.isArray(APP.kpi.offline)) APP.kpi.offline = [];

    /* ======================== DOM HELPERS ======================== */
    function byId(id) { return document.getElementById(id); }
    // v6.0.5: evita que el gestor de contraseñas / autofill del navegador
    // intente rellenar o guardar los campos de Rondo. Se marcan los inputs
    // (autocomplete off + atributos de los gestores mas comunes). Para los
    // campos tipo password se usa "new-password" (los navegadores ignoran
    // "off" en passwords).
    function rxMarcarInputAutofill(el) {
        if (!el || el.nodeType !== 1) return;
        const tag = el.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
        if (el.dataset && el.dataset.rxAf === '1') return;
        try { el.dataset.rxAf = '1'; } catch (_) { /* noop */ }
        const pass = String(el.type || '').toLowerCase() === 'password';
        el.setAttribute('autocomplete', pass ? 'new-password' : 'off');
        el.setAttribute('autocorrect', 'off');
        el.setAttribute('autocapitalize', 'off');
        el.setAttribute('spellcheck', 'false');
        el.setAttribute('data-lpignore', 'true');        // LastPass
        el.setAttribute('data-1p-ignore', 'true');       // 1Password
        el.setAttribute('data-bwignore', 'true');        // Bitwarden
        el.setAttribute('data-form-type', 'other');      // Dashlane
        el.setAttribute('data-protonpass-ignore', 'true');
        el.setAttribute('data-dashlane-ignore', 'true');
    }
    // Marca todos los inputs de la UI de Rondo dentro de un contenedor.
    function rxBarridoAutofill(raiz) {
        try {
            const base = (raiz && raiz.querySelectorAll) ? raiz : document;
            const nodos = base.querySelectorAll('input, textarea');
            for (let i = 0; i < nodos.length; i++) {
                if (esUIPropia(nodos[i])) rxMarcarInputAutofill(nodos[i]);
            }
        } catch (_) { /* noop */ }
    }
    // Red de seguridad: al interactuar con un campo de Rondo, marcarlo antes
    // de que el gestor de contraseñas decida rellenarlo o guardarlo.
    document.addEventListener('pointerdown', (e) => { if (esUIPropia(e.target)) rxMarcarInputAutofill(e.target); }, true);
    document.addEventListener('focusin', (e) => { if (esUIPropia(e.target)) rxMarcarInputAutofill(e.target); }, true);
    document.addEventListener('keydown', (e) => { if (esUIPropia(e.target)) rxMarcarInputAutofill(e.target); }, true);
    function makeEl(tag, props, styles, children) {
        const n = document.createElement(tag);
        if (props) Object.assign(n, props);
        if (styles) Object.assign(n.style, styles);
        if (tag === 'input' || tag === 'textarea') rxMarcarInputAutofill(n);
        // Acepta un array de hijos o uno solo, y descarta null/undefined/false.
        // Convertir numeros a texto evita que appendChild reciba algo que no
        // es un Node (lo que lanzaba antes de crear el elemento).
        const lista = (children == null) ? []
            : (Array.isArray(children) ? children : [children]);
        for (let i = 0; i < lista.length; i++) {
            const c = lista[i];
            if (c == null || c === false) continue;
            if (typeof c === 'string' || typeof c === 'number') n.appendChild(document.createTextNode(String(c)));
            else n.appendChild(c);
        }
        return n;
    }

/* ====================== API WIALON ====================== */
    // Comprobacion instantanea: la API puede aparecer o desaparecer cuando la
    // plataforma reconstruye la SPA. El init la consulta para no quedarse
    // esperando una sesion que aun no puede existir.
    function wialonListo() {
        // `PAGE` resuelve el window real de la pagina (unsafeWindow con
        // grants, o window si corremos en contexto de pagina).
        const w = PAGE.wialon;
        return !!(w && w.core && w.core.Session);
    }
    async function wialonReady(timeout) {
        const ms = (timeout == null) ? 60000 : Math.max(0, Number(timeout) || 0);
        const t0 = Date.now();
        while (true) {
            if (wialonListo()) return true;
            if (Date.now() - t0 > ms) return false;
            await sleep(400);
        }
    }
    function session() { return PAGE.wialon.core.Session.getInstance(); }
    function currentUser() { try { return session().getCurrUser(); } catch (_) { return null; } }
    function remoteCall(service, params) {
        const remote = PAGE.wialon.core.Remote.getInstance();
        return new Promise((resolve, reject) => {
            try {
                remote.remoteCall(service, params, (code, result) => {
                    if (code) reject(new Error(service + ' -> code ' + code));
                    else resolve(result || {});
                });
            } catch (e) { reject(e); }
        });
    }
    async function fetchUnits() {
        // flags: base(1) + ultimo mensaje/posicion(1024) + sensores(4096). Los
        // sensores son necesarios para poder identificar el de combustible por
        // su nombre/tipo a partir de los parametros de los mensajes.
        const r = await remoteCall('core/search_items', {
            spec: { itemsType: 'avl_unit', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' },
            force: 1, flags: 1 | 1024 | 4096, from: 0, to: 0
        });
        return r.items || [];
    }
    async function fetchZones() {
        if (!APP.config.loadZones) return [];
        // Wialon expone las geocercas (zones) como subitems de los recursos.
        // Probamos varias combinaciones de spec/flags (el flag documentado es
        // 0x1000 = 4096): busqueda normal por sys_name y la busqueda por
        // 'zones_library' con propType 'propitemname'.
        const intentos = [
            { spec: { itemsType: 'avl_resource', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' }, flags: 1 | 4096 },
            { spec: { itemsType: 'avl_resource', propName: 'zones_library', propValueMask: '*', sortType: 'zones_library', propType: 'propitemname' }, flags: 1 | 4096 },
            { spec: { itemsType: 'avl_resource', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' }, flags: 1 | 4096 | 2 },
            { spec: { itemsType: 'avl_resource', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' }, flags: 1 | 8192 },
        ];
        let out = [];
        const diag = { recursos: 0, claves: [], error: '' };
        for (let i = 0; i < intentos.length; i++) {
            let r;
            try {
                r = await remoteCall('core/search_items', {
                    spec: intentos[i].spec, force: 1, flags: intentos[i].flags, from: 0, to: 0
                });
            } catch (e) {
                diag.error = (e && e.message) || 'error';
                continue;
            }
            const items = r.items || [];
            diag.recursos = Math.max(diag.recursos, items.length);
            if (items[0] && !diag.claves.length) {
                try { diag.claves = Object.keys(items[0]).slice(0, 24); } catch (_) {}
            }
            const zs = _extraerZonasDe(items);
            if (zs.length) { out = zs; break; }
        }
        // Completa la geometria (puntos de poligono / centro de circulo) que
        // el `zl` no trae. Si get_zone_data no existe, se seguira usando el
        // bounding box como aproximacion.
        try { await _enriquecerZonas(out); } catch (_) { /* noop */ }
        APP.zonasDiag = diag;
        APP.zonasPorNombre = new Map(out.map((z) => [z.n || '', z]));
        if (APP.unlocked) {
            const conGeo = out.filter((z) => !_zonaNecesitaGeometria(z)).length;
            try { log('geocercas:', out.length, '· con geometria:', conGeo, '· recursos:', diag.recursos, '· claves:', diag.claves.join(',')); } catch (_) {}
        }
        return out;
    }
    // Extrae las geocercas de la lista de recursos de Wialon.
    // OJO: remoteCall devuelve la respuesta CRUDA, asi que los recursos son
    // objetos planos y NO tienen res.getZones() (eso es del SDK). El campo
    // crudo de las geocercas de un recurso es `zl` (zones library). Tambien
    // toleramos getZones()/zones por si el wrapper del SDK esta presente.
function _extraerZonasDe(items) {
        const out = [];
        // `coll` puede ser un array, un objeto {id: zona} o un STRING JSON
        // (algunas versiones de Wialon devuelven `zl` serializado).
        const addColl = (coll, rid, depth) => {
            if (!coll) return 0;
            // Guarda contra un string JSON que se anida sobre si mismo
            // (JSON.parse devuelve otro string): evita recursion infinita.
            if (depth > 4) return 0;
            if (typeof coll === 'string') {
                try { return addColl(JSON.parse(coll), rid, (depth || 0) + 1); } catch (_) { return 0; }
            }
            let n = 0;
            const push = (z) => {
                if (z && typeof z === 'object' && z.n) { z._rid = rid; out.push(z); n++; }
            };
            if (Array.isArray(coll)) coll.forEach(push);
            else if (typeof coll === 'object') Object.keys(coll).forEach((k) => push(coll[k]));
            return n;
        };
        (items || []).forEach((res) => {
            if (!res) return;
            const rid = (res.id != null) ? res.id : ((res.rid != null) ? res.rid : null);
            let encontrados = 0;
            try {
                if (typeof res.getZones === 'function') {
                    encontrados += addColl(res.getZones(), rid);
                }
            } catch (_) { /* noop */ }
            if (!encontrados) {
                // Campo crudo de la API: zl (zones library). Algunas versiones
                // usan `zones`.
                encontrados += addColl(res.zl || res.zones, rid);
            }
        });
        // Desduplica por id/nombre.
        const vistos = new Set();
        return out.filter((z) => {
            const k = z.id != null ? ('id:' + z.id) : ('n:' + z.n);
            if (vistos.has(k)) return false;
            vistos.add(k);
            return true;
        });
    }
    // El `zl` de search_items solo trae el bounding box (`b`), NO los puntos
    // (`p`) ni el centro. La geometria real se pide con resource/get_zone_data
    // (flags 0x1F = area+perimetro+centro+todos los puntos+basicos) y se
    // fusiona en las zonas para que inZone() pueda hacer la comprobacion
    // exacta (poligono/circulo) en vez de solo el rectangulo.
    function _zonaNecesitaGeometria(z) {
        // Circulo (t=3): basta el centro (b.cen_x/cen_y) y el radio (w).
        if (z.t === 3) return !(z.b && z.b.cen_x != null && z.b.cen_y != null && z.w != null);
        // Linea (t=1) o poligono (t=2): hacen falta los puntos.
        return !(Array.isArray(z.p) && z.p.length >= 2);
    }
    async function _enriquecerZonas(zonas) {
        const porRecurso = new Map();
        (zonas || []).forEach((z) => {
            if (z._rid == null) return;
            if (!_zonaNecesitaGeometria(z)) return;
            if (!porRecurso.has(z._rid)) porRecurso.set(z._rid, []);
            porRecurso.get(z._rid).push(z);
        });
        // Varios recursos se completan a la vez (con un tope para no saturar
        // la API): antes cada get_zone_data esperaba al anterior y la primera
        // carga de geocercas se hacia eterna con muchos recursos.
        const recursos = Array.from(porRecurso.entries());
        await rxEnLotes(recursos, 4, async (par) => {
            const rid = par[0], zs = par[1];
            let datos = null;
            try {
                const col = zs.map((z) => z.id).filter((x) => x != null);
                const r = await remoteCall('resource/get_zone_data', { itemId: rid, col: col, flags: 0x1F });
                const crudo = Array.isArray(r) ? r : ((r && (r.items || r.zones)) || null);
                // La respuesta puede ser un array o un mapa {id: zona};
                // normalizamos a array para poder recorrerla con forEach.
                if (Array.isArray(crudo)) datos = crudo;
                else if (crudo && typeof crudo === 'object') datos = Object.keys(crudo).map((k) => crudo[k]);
            } catch (_) { datos = null; }
            if (!datos) return;
            const porId = new Map();
            datos.forEach((dz) => { if (dz && dz.id != null) porId.set(dz.id, dz); });
            zs.forEach((z) => {
                const dz = porId.get(z.id);
                if (!dz) return;
                if (dz.b) z.b = dz.b;
                if (Array.isArray(dz.p)) z.p = dz.p;
                if (dz.t != null) z.t = dz.t;
                if (dz.w != null) z.w = dz.w;
            });
        });
        return zonas;
    }
    async function fetchLastMotion(uid, minutos) {
        const ahora = Math.floor(Date.now() / 1000);
        const r = await remoteCall('messages/load_interval', {
            itemId: uid,
            timeFrom: ahora - (minutos || 180) * 60,
            timeTo: ahora,
            flags: 1, flagsMask: 1, loadCount: 1000
        });
        const msgs = r.messages || [];
        const mov = msgs.filter((m) => (((m.pos || {}).s) || 0) > 3).map((m) => m.t);
        if (!mov.length) return null;
        return Math.max.apply(null, mov);
    }
    /* ====================== IA · DATOS AMPLIADOS (v6.0.9) ======================
     * Solo lectura. La IA recibe mas contexto consultando la API:
     *   - campos personalizados de la unidad (conductor, marca, etc.)
     *   - historial reciente (recorrido, velocidad maxima, paradas)
     *   - opcionalmente, reporte del dia via report/exec_report
     * Todo con cache para no repetir llamadas en cada mensaje del chat.
     */
    const RX_PROPS_CACHE = new Map();     // uid -> { t, props }
    const RX_HIST_CACHE = new Map();      // uid|h -> { t, resumen }
    let _rxRepTemplates = null;           // cache de plantillas de reporte
    function _rxPropsDe(it) {
        const out = {};
        const flds = it && it.flds;
        if (flds && typeof flds === 'object') {
            Object.keys(flds).forEach((k) => {
                const f = flds[k];
                if (f && f.n) out[String(f.n)] = String(f.v == null ? '' : f.v);
            });
        }
        return out;
    }
    async function iaFetchUnidadProps(uid, nombre) {
        if (uid == null) return null;
        const key = String(uid);
        const hit = RX_PROPS_CACHE.get(key);
        if (hit && (Date.now() - hit.t) < 1800000) return hit.props;
        let props = null;
        const intentos = [
            { propName: 'sys_id', propValueMask: key },
            { propName: 'sys_name', propValueMask: String(nombre || '') }
        ];
        for (let i = 0; i < intentos.length && !props; i++) {
            if (!intentos[i].propValueMask) continue;
            try {
                const r = await remoteCall('core/search_items', {
                    spec: { itemsType: 'avl_unit', propName: intentos[i].propName, propValueMask: intentos[i].propValueMask, sortType: 'sys_name' },
                    force: 1, flags: 1 | 8, from: 0, to: 0
                });
                const it = (r.items || [])[0];
                if (it) {
                    const p = _rxPropsDe(it);
                    if (Object.keys(p).length) props = p;
                }
            } catch (_) { /* intenta el siguiente */ }
        }
        RX_PROPS_CACHE.set(key, { t: Date.now(), props: props });
        return props;
    }
    function _rxResumenHistorial(msgs) {
        if (!msgs || !msgs.length) return { mensajes: 0, nota: 'sin mensajes en el periodo' };
        let dist = 0, velMax = 0, enMov = 0, detenido = 0;
        let tPrim = null, latPrim = null, lonPrim = null;
        let tUlt = null, latUlt = null, lonUlt = null;
        let prev = null, paradas = 0, enParadaDesde = null;
        const PARADA_S = 10 * 60;
        for (let i = 0; i < msgs.length; i++) {
            const m = msgs[i];
            const y = +m.pos.y, x = +m.pos.x, s = Number(m.pos.s) || 0;
            const t = Number(m.t) || 0;
            const dt = (i > 0) ? Math.max(0, t - (Number(msgs[i - 1].t) || t)) : 0;
            if (s > 3) {
                enMov += dt;
                if (s > velMax) velMax = s;
                if (enParadaDesde != null) {
                    if (t - enParadaDesde >= PARADA_S) paradas++;
                    enParadaDesde = null;
                }
            } else {
                detenido += dt;
                if (enParadaDesde == null) enParadaDesde = t;
            }
            if (prev) { const d = haversine(prev.y, prev.x, y, x); if (d < 5000) dist += d; }
            prev = { y: y, x: x };
            if (tPrim == null) { tPrim = t; latPrim = y; lonPrim = x; }
            tUlt = t; latUlt = y; lonUlt = x;
        }
        if (enParadaDesde != null && tUlt != null && (tUlt - enParadaDesde) >= PARADA_S) paradas++;
        const fmt = (t) => (t ? new Date(t * 1000).toISOString().slice(11, 16) : null);
        return {
            mensajes: msgs.length,
            km: Math.round(dist / 1000),
            velMax: Math.round(velMax),
            movimientoMin: Math.round(enMov / 60),
            detenidoMin: Math.round(detenido / 60),
            paradas: paradas,
            primera: { t: fmt(tPrim), lat: +(+latPrim).toFixed(4), lon: +(+lonPrim).toFixed(4) },
            ultima: { t: fmt(tUlt), lat: +(+latUlt).toFixed(4), lon: +(+lonUlt).toFixed(4) },
            truncado: msgs.length >= 10000
        };
    }
    async function iaFetchUnidadHistorial(uid, horas) {
        if (uid == null) return null;
        const h = clamp(+horas || 24, 1, 168);
        const key = String(uid) + '|' + h;
        const hit = RX_HIST_CACHE.get(key);
        if (hit && (Date.now() - hit.t) < 60000) return hit.resumen;
        const ahora = Math.floor(Date.now() / 1000);
        let msgs = [];
        try {
            const r = await remoteCall('messages/load_interval', {
                itemId: uid,
                timeFrom: ahora - h * 3600,
                timeTo: ahora,
                flags: 1, flagsMask: 1, loadCount: 10000
            });
            msgs = (r.messages || []).filter((m) => m && m.pos && isFinite(+m.pos.y) && isFinite(+m.pos.x));
        } catch (_) { msgs = []; }
        const resumen = _rxResumenHistorial(msgs);
        RX_HIST_CACHE.set(key, { t: Date.now(), resumen: resumen });
        return resumen;
    }
    async function iaFetchReportTemplates() {
        if (_rxRepTemplates) return _rxRepTemplates;
        const out = [];
        try {
            const r = await remoteCall('core/search_items', {
                spec: { itemsType: 'avl_resource', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' },
                force: 1, flags: 1 | 8192, from: 0, to: 0
            });
            (r.items || []).forEach((res) => {
                const rep = res && res.rep;
                if (!rep || typeof rep !== 'object') return;
                Object.keys(rep).forEach((k) => {
                    const t = rep[k];
                    if (t && t.id != null) out.push({ rid: (res.id != null ? res.id : null), id: t.id, nombre: t.n || ('Reporte ' + t.id) });
                });
            });
        } catch (_) { /* sin plantillas */ }
        _rxRepTemplates = out;
        return out;
    }
    async function iaFetchReporteDia(uid) {
        if (uid == null) return null;
        const tpls = await iaFetchReportTemplates();
        if (!tpls.length) return null;
        const tpl = tpls.find((t) => /d[ií]a|diario|day|resumen|summary|general|viaje|trip|kilometr/i.test(t.nombre)) || tpls[0];
        const ini = new Date(); ini.setHours(0, 0, 0, 0);
        const desde = Math.floor(ini.getTime() / 1000);
        const hasta = Math.floor(Date.now() / 1000);
        let stats = null;
        try {
            const r = await remoteCall('report/exec_report', {
                reportResourceId: tpl.rid, reportTemplateId: tpl.id,
                reportObjectId: uid, reportObjectSecId: 0,
                interval: { from: desde, to: hasta, flags: 0 }
            });
            const rr = r && r.reportResult;
            if (rr && Array.isArray(rr.stats)) {
                stats = rr.stats.slice(0, 30).map((s) => ({ n: s[0], v: s[1] }));
            }
        } catch (_) { stats = null; }
        try { await remoteCall('report/cleanup_result', {}); } catch (_) { /* noop */ }
        return stats;
    }

    /* ====================== GEO ====================== */
    function inZone(lat, lon, z) {
        if (!z || lat == null || lon == null) return false;
        try {
            const y = +lat, x = +lon;
            if (!isFinite(x) || !isFinite(y)) return false;
            const b = z.b;
            // Descarte rapido por bounding box (si viene).
            if (b && b.min_x != null && (x < b.min_x || x > b.max_x || y < b.min_y || y > b.max_y)) return false;
            // Puntos: pueden venir como array o como string JSON. Se parsean
            // UNA vez por texto (cache) y no en cada punto consultado.
            const p = _rxZonaPuntos(z);
            const t = z.t;
            // Circulo (t=3) o cualquier zona con centro (c o b.cen_x/cen_y) + radio.
            const cenX = (z.c && z.c.x != null) ? +z.c.x : (b && b.cen_x != null ? +b.cen_x : null);
            const cenY = (z.c && z.c.y != null) ? +z.c.y : (b && b.cen_y != null ? +b.cen_y : null);
            const radio = (z.w != null) ? +z.w : (z.r != null ? +z.r : null);
            if (t === 3 || (t == null && cenX != null && cenY != null && radio != null)) {
                if (cenX != null && cenY != null && radio != null) {
                    // Distancia al cuadrado: sqrt es monotona, asi que la
                    // decision "dentro/fuera" es identica y se ahorra una
                    // raiz por punto (miles por refresco).
                    return _geoDist2M(y, x, cenY, cenX) <= radio * radio;
                }
            }
            if (Array.isArray(p) && p.length >= 2) {
                const ptX = (a) => (a.x != null) ? +a.x : +a[0];
                const ptY = (a) => (a.y != null) ? +a.y : +a[1];
                // Linea (t=1): dentro si esta a <= radio/2 del trazado.
                if (t === 1) {
                    const r = (radio || 0);
                    for (let i = 0; i < p.length - 1; i++) {
                        const a = p[i], c = p[i + 1];
                        const d = distPuntoSegmento(y, x, ptY(a), ptX(a), ptY(c), ptX(c));
                        if (d && d.dist <= r) return true;
                    }
                    // Los puntos de una linea llevan su propio radio (a.r): si
                    // no hay w, usa el mayor de los radios de los puntos.
                    if (!r) {
                        const rmax = p.reduce((m, a) => Math.max(m, a.r || 0), 0);
                        if (rmax) {
                            for (let i = 0; i < p.length - 1; i++) {
                                const a = p[i], c = p[i + 1];
                                const d = distPuntoSegmento(y, x, ptY(a), ptX(a), ptY(c), ptX(c));
                                if (d && d.dist <= rmax) return true;
                            }
                        }
                    }
                    return false;
                }
                // Poligono (t=2 o sin tipo): ray-casting.
                if (p.length >= 3) {
                    let inside = false;
                    // OJO: j = i++ incrementa i; con j = i el bucle se
                    // quedaba infinito y congelaba la pagina.
                    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
                        const a = p[i], c = p[j];
                        const xi = ptX(a), yi = ptY(a), xj = ptX(c), yj = ptY(c);
                        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
                    }
                    return inside;
                }
            }
            // Sin geometria fina: el bounding box sirve de aproximacion.
            return !!(b && b.min_x != null);
        } catch (_) { return false; }
    }
    // Distancia local (equirectangular, metros). Autosuficiente para que
    // inZone no dependa de helpers definidos mas abajo (los tests extraen
    // solo el bloque inZone..zoneAt).
    function _geoDistM(lat1, lon1, lat2, lon2) {
        const lat0 = (lat1 + lat2) / 2;
        const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 110540;
        const dx = (lon2 - lon1) * mx, dy = (lat2 - lat1) * my;
        return Math.sqrt(dx * dx + dy * dy);
    }
    // Igual que _geoDistM pero SIN la raiz: mismo calculo, para comparar
    // contra un umbral con umbral^2.
    function _geoDist2M(lat1, lon1, lat2, lon2) {
        const lat0 = (lat1 + lat2) / 2;
        const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 110540;
        const dx = (lon2 - lon1) * mx, dy = (lat2 - lat1) * my;
        return dx * dx + dy * dy;
    }
    // Cache de geometria serializada: inZone se llama por cada punto de cada
    // traza y z.p puede venir como JSON; parsearlo en cada llamada creaba
    // miles de arrays por minuto (CPU y presion de GC). El texto es la clave
    // y el tope evita crecer sin control.
    const _rxZonaPText = new Map();
    function _rxZonaPuntos(z) {
        if (!z) return null;
        const p = z.p;
        if (typeof p !== 'string') return p;
        const hit = _rxZonaPText.get(p);
        if (hit !== undefined) return hit;
        let out = null;
        try { out = JSON.parse(p); } catch (_) { out = null; }
        if (_rxZonaPText.size >= 500) _rxZonaPText.clear();
        _rxZonaPText.set(p, out);
        return out;
    }
    // Clave entera de una celda del indice espacial. Los indices reales
    // caben holgados en 16 bits con signo (+-9000), asi que se desplazan a
    // positivo y se combinan en un entero exacto: mismo resultado que la
    // cadena "cx|cy", sin asignar una string por consulta.
    function _rxCeldaKey(cx, cy) {
        return (cx + 32768) * 65536 + (cy + 32768);
    }
    // v6.0.2: indice espacial de geocercas por celdas (~2 km). Acelera
    // zoneAt cuando hay muchas zonas y se consulta por unidad/refresco. Si
    // alguna zona no tiene bounding box (o es enorme), se desactiva y se usa
    // el recorrido lineal. Se reconstruye solo cuando cambia el array.
    function construirIndiceZonas() {
        const zs = APP.zonas || [];
        const sinIndice = () => { APP.zonasIndex = { arr: zs, mapa: null, celda: 0 }; };
        if (zs.length < 8) { sinIndice(); return; }
        const celda = 0.02;
        const mapa = new Map();
        let celdas = 0;
        for (let i = 0; i < zs.length; i++) {
            const b = zs[i] && zs[i].b;
            if (!b || b.min_x == null || b.max_x == null || b.min_y == null || b.max_y == null) { sinIndice(); return; }
            const x0 = Math.floor(b.min_x / celda), x1 = Math.floor(b.max_x / celda);
            const y0 = Math.floor(b.min_y / celda), y1 = Math.floor(b.max_y / celda);
            celdas += (x1 - x0 + 1) * (y1 - y0 + 1);
            if (celdas > 20000) { sinIndice(); return; }
            for (let cx = x0; cx <= x1; cx++) {
                for (let cy = y0; cy <= y1; cy++) {
                    // Clave NUMERICA en vez de "cx|cy": zoneAt se consulta por
                    // cada unidad y cada punto; concatenar dos numeros por
                    // consulta generaba miles de strings efimeras por refresco.
                    const k = _rxCeldaKey(cx, cy);
                    let arr = mapa.get(k);
                    if (!arr) { arr = []; mapa.set(k, arr); }
                    arr.push(i);
                }
            }
        }
        APP.zonasIndex = { arr: zs, mapa: mapa, celda: celda };
    }
    function zoneAt(lat, lon) {
        if (!APP.config.loadZones || lat == null || lon == null) return '';
        const zs = APP.zonas;
        if (!zs || !zs.length) return '';
        const idx = APP.zonasIndex;
        if (!idx || idx.arr !== zs) construirIndiceZonas();
        const ix = APP.zonasIndex;
        if (ix && ix.mapa) {
            const arr = ix.mapa.get(_rxCeldaKey(Math.floor(lon / ix.celda), Math.floor(lat / ix.celda)));
            if (!arr) return '';
            for (let i = 0; i < arr.length; i++) {
                const z = zs[arr[i]];
                if (z && inZone(lat, lon, z)) return z.n || ('Zona ' + z.id);
            }
            return '';
        }
        for (let i = 0; i < zs.length; i++) {
            if (inZone(lat, lon, zs[i])) return zs[i].n || ('Zona ' + zs[i].id);
        }
        return '';
    }
    // Nominatim pide como maximo 1 peticion por segundo. Con el refresco en
    // paralelo varias unidades pueden necesitar geocodificacion a la vez; una
    // cola encadenada respeta el espaciado y evita lanzarlas todas juntas
    // (lo que antes ocurria y hacia que el servicio devolviera 429).
    let _rxGeoCola = Promise.resolve();
    async function reverseGeocode(lat, lon) {
        if (!APP.config.geocode || lat == null || lon == null) return null;
        const y = Number(lat), x = Number(lon);
        if (!isFinite(y) || !isFinite(x)) return null;
        const key = y.toFixed(3) + ',' + x.toFixed(3);
        if (APP.geoCache[key]) return APP.geoCache[key];
        const ejecutar = async () => {
            // Otra unidad pudo resolver la misma coordenada mientras estaba
            // en la cola: se reutiliza en vez de repetir la peticion.
            if (APP.geoCache[key]) return APP.geoCache[key];
            const espera = 1100 - (Date.now() - APP.geoLast);
            if (espera > 0) await sleep(espera);
            APP.geoLast = Date.now();
            try {
                const d = await _rxFetchJson('https://nominatim.openstreetmap.org/reverse?format=json&zoom=16&accept-language=es&lat=' + y + '&lon=' + x, {}, 15000);
                const a = (d && d.address) || {};
                const detalle = a.road || a.pedestrian || a.suburb || a.village || a.hamlet || '';
                const ciudad = a.city || a.town || a.municipality || a.county || a.state || '';
                const info = { texto: [detalle, ciudad].filter(Boolean).join(', '), ciudad };
                // No cachear direcciones vacias: una respuesta rara o un fallo
                // puntual del servicio no debe fijar "sin direccion" en la sesion.
                if (info.texto) {
                    APP.geoCache[key] = info;
                    writeSession(SS.geo, APP.geoCache);
                }
                return info;
            } catch (_) { return null; }
        };
        const p = _rxGeoCola.then(ejecutar, ejecutar);
        _rxGeoCola = p.then(() => null, () => null);
        return p;
    }

    /* ====================== ALGORITMOS GEO / RUTAS (OSM + A*) ====================== */
    const RADIO_TIERRA = 6371008.8;
    // Umbral (km) por debajo del cual la proyeccion equirectangular local
    // tiene precision suficiente y es mas barata que la geodesica esferica.
    const DIST_LOCAL_UMBRAL_KM = 1;
    // Tope de grafos OSM en memoria (cajas distintas). Con mas se descartan
    // los mas antiguos en lugar de vaciar todo el cache.
    const RX_GRAFO_CACHE_MAX = 5;
    // Cache de geocodificacion directa (texto -> coordenadas) para no repetir
    // la misma consulta a Nominatim dentro de la sesion.
    const RX_GEOCODE_CACHE = new Map();

    // ── Aritmetica de bajo nivel ────────────────────────────────────────
    // Constantes precalculadas: multiplicar es mas barato que llamar a rad()
    // en los bucles que recorren miles de mensajes (replay, odometro, snap).
    const RX_DEG2RAD = Math.PI / 180;
    // Metros por grado sobre la esfera de RADIO_TIERRA. Con el valor exacto
    // (no el redondeo 110540/111320) rxDistM queda a < 0.01 % de haversine,
    // asi que los km acumulados no derivan.
    const RX_M_LAT = RADIO_TIERRA * RX_DEG2RAD;
    const RX_M_LON_EQ = RX_M_LAT;   // un grado de longitud mide esto en el ecuador
    // NOTA de rendimiento: el truco de la raiz cuadrada inversa de Quake III
    // se probo y en V8 actual es ~3x MAS LENTO que Math.sqrt (que baja a una
    // instruccion de CPU). Lo que si gana es no calcular la raiz: para decidir
    // "esta a menos de X metros" se compara la distancia AL CUADRADO con X*X.
    // Distancia local al cuadrado (metros^2) con proyeccion equirectangular.
    // A escalas de decenas de km el error frente a haversine es < 0.05 %.
    function rxDist2M(lat1, lon1, lat2, lon2) {
        const lat0 = (lat1 + lat2) * 0.5;
        const mx = RX_M_LON_EQ * Math.cos(lat0 * RX_DEG2RAD);
        const dx = (lon2 - lon1) * mx;
        const dy = (lat2 - lat1) * RX_M_LAT;
        return dx * dx + dy * dy;
    }
    // Distancia local en metros (equirectangular). Mucho mas barata que
    // haversine (un cos + una sqrt, sin 3 sin ni asin) y con error < 0.01 %
    // para tramos de GPS consecutivos (decenas o cientos de metros). Se usa
    // en los bucles de acumulacion (odometro, replay, rendimientos), donde la
    // precision de haversine no aporta nada frente al ruido del GPS.
    function rxDistM(lat1, lon1, lat2, lon2) {
        return Math.sqrt(rxDist2M(lat1, lon1, lat2, lon2));
    }

    // fetch + JSON con timeout. Nominatim/OSRM/Overpass pueden colgarse o
    // devolver HTML de error; centralizar el parseo y el corte por tiempo
    // evita promesas que nunca resuelven y detecta respuestas no-JSON.
    async function _rxFetchJson(url, opts, timeoutMs) {
        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), Math.max(2000, timeoutMs || 20000)) : null;
        try {
            const opciones = Object.assign({}, opts || {});
            if (ctrl) opciones.signal = ctrl.signal;
            const res = await fetch(url, opciones);
            if (!res || !res.ok) throw new Error('HTTP ' + ((res && res.status) || 0));
            const txt = await res.text();
            if (!txt) return null;
            return JSON.parse(txt);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
    function rad(d) { return d * Math.PI / 180; }
    function grad(r) { return r * 180 / Math.PI; }
    function haversine(lat1, lon1, lat2, lon2) {
        const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
        const s = Math.sin(dLat / 2) * Math.sin(dLat / 2)
            + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2 * RADIO_TIERRA * Math.asin(Math.min(1, Math.sqrt(s)));
    }
    // Haversine en radianes (util para trigonometria esferica).
    function haversineAngular(lat1, lon1, lat2, lon2) {
        const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
        const s = Math.sin(dLat / 2) * Math.sin(dLat / 2)
            + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2 * Math.asin(Math.min(1, Math.sqrt(s)));
    }
    function bearing(lat1, lon1, lat2, lon2) {
        const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1);
        const y = Math.sin(dl) * Math.cos(p2);
        const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
        return (grad(Math.atan2(y, x)) + 360) % 360;
    }
    function difAngulo(a, b) { return Math.abs(((a - b + 540) % 360) - 180); }

    // Factor de suavizado exponencial para un intervalo dtSeg dado un tiempo
    // caracteristico tauSeg: alpha = 1 - e^(-dt/tau), acotado a [0.05, 0.9].
    // Permite que una media exponencial dependa del TIEMPO real entre muestras
    // en vez del numero de refrescos (polling irregular, reintentos, pestaña
    // en segundo plano). Con dt = tau el factor es ~0.63.
    function alphaEMA(dtSeg, tauSeg) {
        const dt = Number(dtSeg), tau = Number(tauSeg);
        if (!isFinite(dt) || dt <= 0 || !isFinite(tau) || tau <= 0) return 0.35;
        return clamp(1 - Math.exp(-dt / tau), 0.05, 0.9);
    }

    // Distancia punto->segmento. Para segmentos cortos usa proyeccion
    // equirectangular local (barata, suficiente); para los largos usa la
    // formula de cross-track sobre la esfera (geodesica).
    function distPuntoSegmento(lat, lon, aLat, aLon, bLat, bLon) {
        const dAB = haversine(aLat, aLon, bLat, bLon);
        if (dAB < DIST_LOCAL_UMBRAL_KM * 1000) {
            const lat0 = (aLat + bLat) / 2;
            const mx = 111320 * Math.cos(rad(lat0)), my = 110540;
            const px = (lon - aLon) * mx, py = (lat - aLat) * my;
            const bx = (bLon - aLon) * mx, by = (bLat - aLat) * my;
            const len2 = bx * bx + by * by;
            let t = len2 > 0 ? (px * bx + py * by) / len2 : 0;
            t = clamp(t, 0, 1);
            const dx = px - bx * t, dy = py - by * t;
            return { dist: Math.sqrt(dx * dx + dy * dy), t };
        }
        // Cross-track sobre la esfera (formula geodesica exacta).
        const d13 = haversineAngular(aLat, aLon, lat, lon);
        const d12 = haversineAngular(aLat, aLon, bLat, bLon);
        if (d12 < 1e-12) return { dist: d13 * RADIO_TIERRA, t: 0 };
        const t13 = rad(bearing(aLat, aLon, lat, lon));
        const t12 = rad(bearing(aLat, aLon, bLat, bLon));
        const sinXt = Math.sin(d13) * Math.sin(t13 - t12);
        const dXt = Math.asin(clamp(sinXt, -1, 1));
        // Along-track firmado: negativo si el pie cae antes de A.
        const dAtSigned = Math.atan2(Math.sin(d13) * Math.cos(t13 - t12), Math.cos(d13));
        if (dAtSigned < 0) return { dist: haversine(aLat, aLon, lat, lon), t: 0 };
        if (dAtSigned > d12) return { dist: haversine(bLat, bLon, lat, lon), t: 1 };
        return { dist: Math.abs(dXt) * RADIO_TIERRA, t: dAtSigned / d12 };
    }
    // Reduce una polilinea con Douglas-Peucker (iterativo, sin recursion).
    // Conserva mejor los vertices y curvas que un filtro por distancia minima.
    // epsM: tolerancia en metros. Default 25 m (equivalente aproximado al
    // antiguo minM=40 en lineas rectas, mejor en esquinas).
    function simplificarRuta(coords, epsM) {
        if (!coords || coords.length < 3) return coords ? coords.slice() : [];
        const eps = (epsM == null ? 25 : epsM);
        const n = coords.length;
        const keep = new Uint8Array(n);
        keep[0] = 1; keep[n - 1] = 1;
        const stack = [0, n - 1];
        while (stack.length) {
            const end = stack.pop();
            const start = stack.pop();
            if (end - start < 2) continue;
            const aLat = coords[start][1], aLon = coords[start][0];
            const bLat = coords[end][1], bLon = coords[end][0];
            let maxD = 0, maxI = -1;
            for (let i = start + 1; i < end; i++) {
                const d = distPuntoSegmento(coords[i][1], coords[i][0], aLat, aLon, bLat, bLon).dist;
                if (d > maxD) { maxD = d; maxI = i; }
            }
            if (maxI >= 0 && maxD > eps) {
                keep[maxI] = 1;
                stack.push(start, maxI);
                stack.push(maxI, end);
            }
        }
        const out = [];
        for (let i = 0; i < n; i++) if (keep[i]) out.push(coords[i]);
        return out;
    }
    function precomputarRuta(coords) {
        const acum = [0];
        let total = 0;
        if (!coords || !coords.length) return { acum, total };
        for (let i = 1; i < coords.length; i++) {
            total += haversine(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
            acum.push(total);
        }
        return { acum, total };
    }
    // Proyecta un punto sobre la polilinea de una ruta. Si se pasa memo
    // (objeto { idx }), prueba primero ese segmento y sus vecinos (idx-1, idx,
    // idx+1); si el mejor candidato esta a menos de MEMO_UMBRAL_M (1 km),
    // se considera valido y se evita el escaneo completo. Si no, se hace
    // escaneo lineal (saltos grandes: recalculo, ruta nueva, GPS erratico).
    const MEMO_UMBRAL_M = 1000;
    function snapRuta(lat, lon, ruta, memo) {
        if (!ruta || !ruta.coords || ruta.coords.length < 2 || lat == null || lon == null) return null;
        const c = ruta.coords;
        const n = c.length;
        function proyectar(i) {
            if (i < 0 || i >= n - 1) return null;
            const d = distPuntoSegmento(lat, lon, c[i][1], c[i][0], c[i + 1][1], c[i + 1][0]);
            return { dist: d.dist, idx: i, t: d.t };
        }
        function resultado(mejor) {
            const acum = ruta.acum || [0, ruta.total || 1];
            const segLen = (acum[mejor.idx + 1] || 0) - (acum[mejor.idx] || 0);
            const recorrido = (acum[mejor.idx] || 0) + mejor.t * segLen;
            const total = ruta.total || 1;
            const a = c[mejor.idx], b = c[mejor.idx + 1];
            return {
                dist: mejor.dist, idx: mejor.idx, t: mejor.t,
                progreso: clamp(recorrido / total, 0, 1),
                recorrido, total,
                rumbo: bearing(a[1], a[0], b[1], b[0])
            };
        }
        if (memo && Number.isInteger(memo.idx) && memo.idx >= 0 && memo.idx < n - 1) {
            const cands = [memo.idx, memo.idx - 1, memo.idx + 1];
            let mejor = null;
            for (let k = 0; k < cands.length; k++) {
                const p = proyectar(cands[k]);
                if (p && (!mejor || p.dist < mejor.dist)) mejor = p;
            }
            if (mejor && mejor.dist <= MEMO_UMBRAL_M) {
                memo.idx = mejor.idx;
                return resultado(mejor);
            }
        }
        // Fallback: escaneo completo (memo no disponible o vehiculo salto lejos).
        let mejor = { dist: Infinity, idx: 0, t: 0 };
        for (let i = 0; i < n - 1; i++) {
            const d = distPuntoSegmento(lat, lon, c[i][1], c[i][0], c[i + 1][1], c[i + 1][0]);
            if (d.dist < mejor.dist) mejor = { dist: d.dist, idx: i, t: d.t };
        }
        if (memo) memo.idx = mejor.idx;
        return resultado(mejor);
    }

    // Cola de prioridad binaria para A*.
    function MinHeap() { this.a = []; }
    MinHeap.prototype.push = function (item) {
        const a = this.a; a.push(item);
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (a[p].f <= a[i].f) break;
            const t = a[p]; a[p] = a[i]; a[i] = t; i = p;
        }
    };
    MinHeap.prototype.pop = function () {
        const a = this.a;
        if (!a.length) return null;
        const top = a[0], last = a.pop();
        if (a.length) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i;
                if (l < a.length && a[l].f < a[m].f) m = l;
                if (r < a.length && a[r].f < a[m].f) m = r;
                if (m === i) break;
                const t = a[m]; a[m] = a[i]; a[i] = t; i = m;
            }
        }
        return top;
    };
    MinHeap.prototype.size = function () { return this.a.length; };

    // A* generico sobre un grafo de nodos { id: { lat, lon } } y adyacencia.
    // Cada arista puede ser: un id numerico (coste = haversine) o
    // { to, costo } donde costo es el peso real (ej. segundos). Esto permite
    // usar A* sobre el grafo OSM ponderado por maxspeed sin perder compatibilidad
    // con tests existentes.
    // Heuristica: tiempo minimo restante a la velocidad maxima posible
    // (110 km/h por autopista). Admisible y consistente.
    const VEL_MAX_RUTA_KMH = 110;
    function aEstrella(nodos, adyacencia, inicio, meta) {
        if (!nodos.has(inicio) || !nodos.has(meta)) return null;
        const metaN = nodos.get(meta);
        const hTiempo = (id) => {
            const n = nodos.get(id);
            const dM = haversine(n.lat, n.lon, metaN.lat, metaN.lon);
            return (dM / 1000) / VEL_MAX_RUTA_KMH * 3600; // segundos
        };
        const abiertos = new MinHeap();
        const g = new Map(), padre = new Map(), cerrados = new Set();
        g.set(inicio, 0);
        abiertos.push({ id: inicio, f: hTiempo(inicio) });
        let iter = 0;
        while (abiertos.size() && iter < 300000) {
            iter++;
            const actual = abiertos.pop().id;
            if (actual === meta) {
                const camino = [actual];
                let c = actual;
                while (padre.has(c)) { c = padre.get(c); camino.push(c); }
                camino.reverse();
                return { camino, costo: g.get(meta), iteraciones: iter };
            }
            if (cerrados.has(actual)) continue;
            cerrados.add(actual);
            const vecinos = adyacencia.get(actual) || [];
            const nActual = nodos.get(actual);
            const gActual = g.get(actual);
            for (let i = 0; i < vecinos.length; i++) {
                const e = vecinos[i];
                const v = (typeof e === 'object' && e) ? e.to : e;
                const peso = (typeof e === 'object' && e && e.costo != null)
                    ? e.costo
                    : (() => {
                        const nv = nodos.get(v);
                        return nv ? haversine(nActual.lat, nActual.lon, nv.lat, nv.lon) : Infinity;
                    })();
                if (cerrados.has(v)) continue;
                const nv = nodos.get(v);
                if (!nv) continue;
                const ng = gActual + peso;
                if (g.has(v) && ng >= g.get(v)) continue;
                g.set(v, ng); padre.set(v, actual);
                abiertos.push({ id: v, f: ng + hTiempo(v) });
            }
        }
        return null;
    }

    // OSRM publico (OpenStreetMap): ruta de conduccion entre dos o mas puntos.
    // OSRM acepta coordenadas separadas por ';' y devuelve un tramo ("leg")
    // por cada par consecutivo, que usamos para situar cada parada.
    async function osrmRouteMulti(puntos) {
        if (!puntos || puntos.length < 2) throw new Error('OSRM: faltan puntos');
        for (let i = 0; i < puntos.length; i++) {
            const p = puntos[i];
            if (!p || !isFinite(p.lat) || !isFinite(p.lon)) throw new Error('OSRM: coordenada invalida');
        }
        const coords = puntos.map((p) => p.lon + ',' + p.lat).join(';');
        const url = 'https://router.project-osrm.org/route/v1/driving/' + coords +
            '?overview=full&geometries=geojson&alternatives=false&steps=false';
        const d = await _rxFetchJson(url, {}, 25000);
        if (!d || !d.routes || !d.routes.length) throw new Error('OSRM sin ruta');
        const r = d.routes[0];
        if (!r || !r.geometry || !Array.isArray(r.geometry.coordinates) || !r.geometry.coordinates.length) {
            throw new Error('OSRM sin geometria');
        }
        return {
            coords: r.geometry.coordinates, distancia: r.distance, duracion: r.duration,
            legs: r.legs || [], modo: 'osrm'
        };
    }
    async function osrmRoute(origen, destino) {
        return osrmRouteMulti([origen, destino]);
    }
    // A* multipunto: encadena tramos respetando el grafo de OSM y concatena
    // la geometria (sin repetir el nodo de union entre tramos).
    async function astarRouteMulti(puntos) {
        const legs = [];
        let coordsAll = [];
        let dist = 0;
        for (let i = 0; i < puntos.length - 1; i++) {
            const r = await astarRoute(puntos[i], puntos[i + 1]);
            dist += r.distancia;
            legs.push({ distance: r.distancia, distancia: r.distancia, duration: null });
            coordsAll = coordsAll.length ? coordsAll.concat(r.coords.slice(1)) : coordsAll.concat(r.coords);
        }
        return { coords: coordsAll, distancia: dist, duracion: null, legs, modo: 'astar' };
    }

    // Overpass (OpenStreetMap): descarga el grafo vial de una caja y lo cachea.
    async function overpassGrafo(minLat, minLon, maxLat, maxLon) {
        if (!isFinite(minLat) || !isFinite(minLon) || !isFinite(maxLat) || !isFinite(maxLon)) {
            throw new Error('Overpass: bbox invalida');
        }
        const clave = [minLat, minLon, maxLat, maxLon].map((v) => v.toFixed(2)).join(',');
        if (APP.grafoCache[clave]) return APP.grafoCache[clave];
        const q = '[out:json][timeout:30];way["highway"~"motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|service|living_street"](' +
            minLat + ',' + minLon + ',' + maxLat + ',' + maxLon + ');(._;>;);out body;';
        const d = await _rxFetchJson('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'data=' + encodeURIComponent(q)
        }, 35000);
        if (!d) throw new Error('Overpass sin datos');
        const nodos = new Map();
        const tagsPorWay = new Map(); // wayId -> tags
        (d.elements || []).forEach((el) => {
            if (el.type === 'node') nodos.set(el.id, { lat: el.lat, lon: el.lon });
            else if (el.type === 'way') tagsPorWay.set(el.id, el.tags || {});
        });
        // Adyacencia: Map<id, {to, distanciaM, costo}[]> donde costo es tiempo
        // estimado en segundos (distancia / velocidadPorTipo). Esto permite
        // que A* optimice por tiempo y respeta sentido unico y maxspeed.
        const ady = new Map();
        function pushArista(from, to, dist, costo) {
            if (!ady.has(from)) ady.set(from, []);
            ady.get(from).push({ to: to, distanciaM: dist, costo: costo });
        }
        (d.elements || []).forEach((el) => {
            if (el.type !== 'way' || !el.nodes || el.nodes.length < 2) return;
            const tags = tagsPorWay.get(el.id) || {};
            const sentido = sentidoOneWay(tags); // 0 bidi, 1 hacia adelante, -1 inverso
            const v = parseMaxspeed(tags) || VEL_POR_TIPO[tags.highway] || VEL_POR_TIPO.default;
            for (let i = 0; i < el.nodes.length - 1; i++) {
                const a = el.nodes[i], b = el.nodes[i + 1];
                const na = nodos.get(a), nb = nodos.get(b);
                if (!na || !nb) continue;
                const dist = haversine(na.lat, na.lon, nb.lat, nb.lon);
                const costo = (dist / 1000) / Math.max(v, 5) * 3600; // segundos
                if (sentido >= 0) pushArista(a, b, dist, costo);
                if (sentido <= 0) pushArista(b, a, dist, costo);
            }
        });
        const grafo = { nodos, ady };
        // Cache FIFO acotada: al superar el tope se descartan las cajas mas
        // antiguas. Antes, al sexto grafo se vaciaba el cache completo y se
        // repetian descargas de Overpass.
        const claves = Object.keys(APP.grafoCache);
        while (claves.length >= RX_GRAFO_CACHE_MAX) {
            delete APP.grafoCache[claves.shift()];
        }
        APP.grafoCache[clave] = grafo;
        return grafo;
    }
    // Sentido de una calle: 0 bidireccional, 1 hacia adelante, -1 inverso.
    function sentidoOneWay(tags) {
        if (!tags) return 0;
        const v = String(tags.oneway || '').toLowerCase();
        if (v === 'yes' || v === 'true' || v === '1') return 1;
        if (v === '-1' || v === 'reverse') return -1;
        if (v === 'no' || v === 'false' || v === '0') return 0;
        // Sin `oneway` explicito, una rotonda/circular es de un solo sentido
        // por definicion de OSM. Antes quedaban bidireccionales y A* podia
        // entrar por el carril contrario.
        const j = String(tags.junction || '').toLowerCase();
        if (j === 'roundabout' || j === 'circular') return 1;
        return 0;
    }
    function parseMaxspeed(tags) {
        if (!tags || !tags.maxspeed) return null;
        const m = /^\s*(\d+)/.exec(String(tags.maxspeed));
        return m ? parseInt(m[1], 10) : null;
    }
    // Velocidades por defecto por tipo de via (km/h), usadas si falta maxspeed.
    const VEL_POR_TIPO = {
        motorway: 100, motorway_link: 60,
        trunk: 80, trunk_link: 50,
        primary: 60, primary_link: 40,
        secondary: 50, secondary_link: 35,
        tertiary: 40, tertiary_link: 30,
        unclassified: 30, residential: 30,
        service: 20, living_street: 10,
        default: 30
    };
    function nodoCercano(nodos, lat, lon) {
        let mejor = null, mejorD = Infinity;
        nodos.forEach((n, id) => {
            const d = haversine(lat, lon, n.lat, n.lon);
            if (d < mejorD) { mejorD = d; mejor = id; }
        });
        return mejor;
    }
    // Ruta con A* sobre el grafo vial de OpenStreetMap.
    async function astarRoute(origen, destino) {
        if (!origen || !destino || !isFinite(origen.lat) || !isFinite(origen.lon)
            || !isFinite(destino.lat) || !isFinite(destino.lon)) {
            throw new Error('A*: coordenadas invalidas');
        }
        const spanLat = Math.abs(origen.lat - destino.lat);
        const spanLon = Math.abs(origen.lon - destino.lon);
        if (spanLat > 1.5 || spanLon > 1.5) throw new Error('Ruta demasiado larga para A* (límite ~150 km)');
        const pad = 0.015;
        const grafo = await overpassGrafo(
            Math.min(origen.lat, destino.lat) - pad, Math.min(origen.lon, destino.lon) - pad,
            Math.max(origen.lat, destino.lat) + pad, Math.max(origen.lon, destino.lon) + pad
        );
        if (!grafo.nodos.size) throw new Error('Grafo OSM vacio');
        const ini = nodoCercano(grafo.nodos, origen.lat, origen.lon);
        const fin = nodoCercano(grafo.nodos, destino.lat, destino.lon);
        if (ini == null || fin == null) throw new Error('Sin nodos cercanos');
        const r = aEstrella(grafo.nodos, grafo.ady, ini, fin);
        if (!r || !r.camino.length) throw new Error('A* sin camino');
        const coords = r.camino.map((id) => { const n = grafo.nodos.get(id); return [n.lon, n.lat]; });
        return { coords, distancia: precomputarRuta(coords).total, duracion: null, modo: 'astar', nodos: coords.length };
    }

    async function geocodificarLugar(texto) {
        const q = String(texto || '').trim();
        if (!q) return null;
        const k = q.toLowerCase();
        if (RX_GEOCODE_CACHE.has(k)) return RX_GEOCODE_CACHE.get(k);
        const espera = 1100 - (Date.now() - APP.geoLast);
        if (espera > 0) await sleep(espera);
        APP.geoLast = Date.now();
        try {
            const d = await _rxFetchJson('https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=es' + rxGeoParams() + '&q=' + encodeURIComponent(q), {}, 15000);
            let out = null;
            if (Array.isArray(d) && d.length) {
                const lat = parseFloat(d[0].lat), lon = parseFloat(d[0].lon);
                if (isFinite(lat) && isFinite(lon)) out = { lat, lon };
            }
            RX_GEOCODE_CACHE.set(k, out);
            if (RX_GEOCODE_CACHE.size > 200) {
                RX_GEOCODE_CACHE.delete(RX_GEOCODE_CACHE.keys().next().value);
            }
            return out;
        } catch (_) { return null; }
    }

    /* ====================== MUNICIPIOS (OpenStreetMap) ======================
     * v5.15. Los municipios se usan de dos formas:
     *   1) Como parada de una ruta multipunto (trazar hasta su centro).
     *   2) Como "rango" de tolerancia: si una unidad sigue dentro del
     *      municipio por el que pasa su ruta, un alejamiento del eje no se
     *      marca como desvio hasta desvioMunicipioM metros.
     *
     * La fuente es OpenStreetMap: Nominatim (con polygon_geojson=1) devuelve
     * el poligono administrativo o, como minimo, su boundingbox. Los datos se
     * cachean en localStorage (rondo.api.municipios) para no repetir consultas
     * y para poder evaluar la geometria sin conexion.
     *
     * `municipiosRiesgo` aproxima los municipios que aparecen en las zonas de
     * riesgo como circulos (centroide ponderado + radio maximo) para que la
     * tolerancia funcione aunque el usuario no haya consultado OSM.
     */
    function centroDeZona(z) {
        if (!z) return null;
        const b = z.b;
        let pts = z.p;
        if (typeof pts === 'string') { try { pts = JSON.parse(pts); } catch (_) { pts = null; } }
        const radio = (z.w != null) ? +z.w : ((z.r != null) ? +z.r : 0);
        const cenX = (z.c && z.c.x != null) ? +z.c.x : (b && b.cen_x != null ? +b.cen_x : null);
        const cenY = (z.c && z.c.y != null) ? +z.c.y : (b && b.cen_y != null ? +b.cen_y : null);
        // v5.15.2: solo es circulo si NO hay poligono/polilinea con puntos.
        // Antes cualquier zona con bounding box (b.cen_x) se trataba como
        // circulo, lo que daba areas y centros incorrectos en poligonos.
        const minimoPts = (z.t === 1) ? 2 : 3;
        const esCirculo = (z.t === 3) || ((!Array.isArray(pts) || pts.length < minimoPts) && cenX != null && cenY != null && radio > 0);
        if (esCirculo && cenX != null && cenY != null) return { lat: cenY, lon: cenX };
        if (Array.isArray(pts) && pts.length) {
            const cenArea = _rxCentroideAnillo(pts);
            if (cenArea) return cenArea;
            // Fallback: promedio de vertices (poligono degenerado o abierto).
            let sLat = 0, sLon = 0, n = 0;
            for (let i = 0; i < pts.length; i++) {
                const a = pts[i];
                const la = (a && a.y != null) ? +a.y : (Array.isArray(a) ? +a[1] : null);
                const lo = (a && a.x != null) ? +a.x : (Array.isArray(a) ? +a[0] : null);
                if (la == null || lo == null || isNaN(la) || isNaN(lo)) continue;
                sLat += la; sLon += lo; n++;
            }
            if (n) return { lat: sLat / n, lon: sLon / n };
        }
        if (cenX != null && cenY != null) return { lat: cenY, lon: cenX };
        if (b && b.min_y != null && b.max_y != null && b.min_x != null && b.max_x != null) {
            return { lat: (+b.min_y + +b.max_y) / 2, lon: (+b.min_x + +b.max_x) / 2 };
        }
        return null;
    }
    // Normaliza un anillo a puntos {x:lon, y:lat} descartando entradas rotas.
    // (Definido despues de centroDeZona: las declaraciones de funcion se
    // hoistean, y asi el bloque de pruebas que arranca en centroDeZona las
    // incluye.)
    function _rxPuntosAnillo(anillo) {
        const out = [];
        for (let i = 0; i < (Array.isArray(anillo) ? anillo.length : 0); i++) {
            const a = anillo[i];
            const y = (a && a.y != null) ? +a.y : (Array.isArray(a) ? +a[1] : NaN);
            const x = (a && a.x != null) ? +a.x : (Array.isArray(a) ? +a[0] : NaN);
            if (!isFinite(x) || !isFinite(y)) continue;
            out.push({ x, y });
        }
        return out;
    }
    // Centroide del area de un anillo (shoelace proyectado a metros). A
    // diferencia del promedio de vertices, no se escapa en poligonos concavos.
    // Devuelve null si el anillo es degenerado (area ~0).
    function _rxCentroideAnillo(anillo) {
        const pts = _rxPuntosAnillo(anillo);
        if (pts.length < 3) return null;
        const lat0 = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 110540;
        let area2 = 0, cx = 0, cy = 0;
        for (let i = 0; i < pts.length; i++) {
            const a = pts[i], b = pts[(i + 1) % pts.length];
            const xi = a.x * mx, yi = a.y * my;
            const xj = b.x * mx, yj = b.y * my;
            const cruz = xi * yj - xj * yi;
            area2 += cruz;
            cx += (xi + xj) * cruz;
            cy += (yi + yj) * cruz;
        }
        if (Math.abs(area2) < 1e-9) return null;
        return { lat: (cy / (3 * area2)) / my, lon: (cx / (3 * area2)) / mx };
    }
    // Area firmada de un anillo (grados^2); sirve para comparar tamanos.
    function _rxAreaAnillo(anillo) {
        if (!Array.isArray(anillo) || anillo.length < 3) return 0;
        let a = 0;
        for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
            const xi = +anillo[i][0], yi = +anillo[i][1];
            const xj = +anillo[j][0], yj = +anillo[j][1];
            if (!isFinite(xi) || !isFinite(yi) || !isFinite(xj) || !isFinite(yj)) continue;
            a += xj * yi - xi * yj;
        }
        return Math.abs(a / 2);
    }
    // Punto-en-poligono (ray casting) con anillo en orden GeoJSON [[lon,lat],...].
    function puntoEnPoligono(lat, lon, anillo) {
        if (!Array.isArray(anillo) || anillo.length < 3) return false;
        let dentro = false;
        for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
            const xi = +anillo[i][0], yi = +anillo[i][1];
            const xj = +anillo[j][0], yj = +anillo[j][1];
            const cruza = ((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi);
            if (cruza) dentro = !dentro;
        }
        return dentro;
    }
    function simplificarAnillo(anillo, maxPts) {
        if (!Array.isArray(anillo) || anillo.length <= (maxPts || 600)) return anillo;
        // Reduccion por paso uniforme; suficiente para tolerancia de desvio.
        const paso = Math.ceil(anillo.length / (maxPts || 600));
        const out = [];
        for (let i = 0; i < anillo.length; i += paso) out.push(anillo[i]);
        if (out[out.length - 1] !== anillo[anillo.length - 1]) out.push(anillo[anillo.length - 1]);
        return out;
    }
    function _anilloExterior(geojson) {
        if (!geojson) return null;
        if (geojson.type === 'Polygon' && geojson.coordinates && geojson.coordinates[0]) return geojson.coordinates[0];
        if (geojson.type === 'MultiPolygon' && geojson.coordinates && geojson.coordinates.length) {
            // Elegir la isla de mayor area (no la de mas vertices): un anillo
            // costero muy detallado podia ganarle al cuerpo principal.
            let mejor = null, mejorArea = -1;
            for (let i = 0; i < geojson.coordinates.length; i++) {
                const r = geojson.coordinates[i] && geojson.coordinates[i][0];
                if (!r) continue;
                const area = _rxAreaAnillo(r);
                if (area > mejorArea) { mejorArea = area; mejor = r; }
            }
            return mejor;
        }
        return null;
    }
    function municipioDesdeNominatim(r) {
        if (!r) return null;
        const a = r.address || {};
        const nombre = a.municipality || a.city || a.town || a.village || a.county || r.name || (r.display_name || '').split(',')[0];
        if (!nombre) return null;
        const estado = a.state || a.region || a.state_district || '';
        const bb = Array.isArray(r.boundingbox) ? r.boundingbox.map(Number) : null;
        const anillo = _anilloExterior(r.geojson);
        const poligono = anillo ? simplificarAnillo(anillo, 600) : null;
        let centro = null;
        if (poligono && poligono.length) {
            centro = _rxCentroideAnillo(poligono);
            if (!centro) {
                let sLat = 0, sLon = 0, n = 0;
                for (let i = 0; i < poligono.length; i++) {
                    const la = +poligono[i][1], lo = +poligono[i][0];
                    if (!isFinite(la) || !isFinite(lo)) continue;
                    sLat += la; sLon += lo; n++;
                }
                if (n) centro = { lat: sLat / n, lon: sLon / n };
            }
        }
        if (!centro && isFinite(+r.lat) && isFinite(+r.lon)) {
            centro = { lat: +r.lat, lon: +r.lon };
        }
        if (!centro && bb) {
            centro = { lat: (bb[0] + bb[1]) / 2, lon: (bb[2] + bb[3]) / 2 };
        }
        if (!centro) return null;
        return {
            id: 'osm:' + norm(nombre) + ':' + norm(estado),
            nombre: String(nombre),
            estado: String(estado || ''),
            // v6.0.6: tipo/clase de OSM para distinguir un municipio/ciudad de
            // una direccion cualquiera.
            tipoOSM: String(r.addresstype || r.type || ''),
            claseOSM: String(r.class || ''),
            centro,
            poligono,                                   // [[lon,lat],...] o null
            bbox: bb ? { minLat: bb[0], maxLat: bb[1], minLon: bb[2], maxLon: bb[3] } : null,
            fuente: 'osm'
        };
    }
    // v6.0.6: ¿el resultado parece un municipio/ciudad/entidad administrativa?
    function esMunicipioOSM(m) {
        if (!m) return false;
        const t = String(m.tipoOSM || '').toLowerCase();
        const c = String(m.claseOSM || '').toLowerCase();
        if (c === 'boundary') return true;
        return ['administrative', 'municipality', 'city', 'town', 'village',
            'county', 'state_district', 'region', 'province', 'district'].indexOf(t) >= 0;
    }
    function buscarMunicipioLocal(texto) {
        const q = norm(texto || '');
        if (!q) return null;
        const todos = (APP.municipios || []).concat(APP.municipiosRiesgo || []);
        let mejor = null, mejorSc = 0;
        for (let i = 0; i < todos.length; i++) {
            const m = todos[i];
            const n = norm(m.nombre || '');
            let sc = 0;
            if (n === q) sc = 1000;
            else if (n.indexOf(q) >= 0 || q.indexOf(n) >= 0) sc = 700 - Math.abs(n.length - q.length);
            if (sc > mejorSc) { mejorSc = sc; mejor = m; }
        }
        return mejor;
    }
    function guardarMunicipios() {
        // Tope defensivo para no llenar localStorage: 150 municipios.
        if (APP.municipios.length > 150) APP.municipios = APP.municipios.slice(-150);
        writeJSON(LS.municipios, APP.municipios);
    }
    // v6.0.7: parametros extra de Nominatim: pais (countrycodes) y sesgo por
    // cercania (viewbox) al punto de referencia (la unidad), para priorizar
    // resultados cercanos y en el idioma/pais correctos (antes salian en
    // ingles o de otros paises, p. ej. "SAN FRANCISCO").
    function rxGeoParams(ref) {
        let s = '';
        const cfg = APP.config || {};
        const pais = String(cfg.geoPais || '').trim().toLowerCase();
        if (pais) s += '&countrycodes=' + encodeURIComponent(pais);
        const km = Number(cfg.geoBiasKm);
        const r = ref || (APP && APP.geoRef);
        if (r && r.lat != null && r.lon != null && Number.isFinite(km) && km > 0) {
            const dLat = km / 111;
            const dLon = km / (111 * Math.max(0.15, Math.cos(r.lat * Math.PI / 180)));
            // viewbox = lonMin,latMax,lonMax,latMin (sesgo, no restringe).
            s += '&viewbox=' + (r.lon - dLon).toFixed(5) + ',' + (r.lat + dLat).toFixed(5) + ',' +
                (r.lon + dLon).toFixed(5) + ',' + (r.lat - dLat).toFixed(5);
        }
        return s;
    }
    // Consulta (o recupera de cache) un municipio de OSM. Devuelve el objeto
    // normalizado con centro/poligono/bbox, o null si no se pudo resolver.
    async function municipioOSM(texto, recargar, soloMunicipio) {
        const q = String(texto || '').trim();
        if (!q) return null;
        if (!recargar) {
            const local = buscarMunicipioLocal(q);
            if (local && (local.poligono || local.bbox) && (!soloMunicipio || esMunicipioOSM(local))) return local;
        }
        const espera = 1100 - (Date.now() - APP.geoLast);
        if (espera > 0) await sleep(espera);
        APP.geoLast = Date.now();
        try {
            const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&polygon_geojson=1&addressdetails=1&limit=5&accept-language=es' + rxGeoParams() + '&q=' + encodeURIComponent(q);
            const d = await _rxFetchJson(url, {}, 15000);
            if (!Array.isArray(d) || !d.length) return null;
            let cand = d.map(municipioDesdeNominatim).filter(Boolean);
            // Cuando se busca "deteccion automatica" solo aceptamos resultados
            // que parezcan municipio/ciudad (no una calle/negocio cualquiera).
            if (soloMunicipio) cand = cand.filter(esMunicipioOSM);
            if (!cand.length) return null;
            cand.sort((a, b) => (b.poligono ? 1 : 0) - (a.poligono ? 1 : 0));
            const m = cand[0];
            const idx = APP.municipios.findIndex((x) => x.id === m.id);
            if (idx >= 0) APP.municipios[idx] = Object.assign({}, APP.municipios[idx], m);
            else APP.municipios.push(m);
            guardarMunicipios();
            return m;
        } catch (_) { return null; }
    }
    // Devuelve el municipio que contiene el punto (poligono o circulo).
    function municipioEn(lat, lon) {
        if (lat == null || lon == null) return null;
        const todos = (APP.municipios || []).concat(APP.municipiosRiesgo || []);
        for (let i = 0; i < todos.length; i++) {
            const m = todos[i];
            if (!m) continue;
            if (m.poligono && m.poligono.length) {
                // Descarte rapido por bbox antes de recorrer el poligono: el
                // ray-casting con cientos de vertices es caro y municipioEn se
                // llama por cada punto muestreado de cada ruta.
                const bb = m.bbox;
                if (bb && (lat < bb.minLat || lat > bb.maxLat || lon < bb.minLon || lon > bb.maxLon)) continue;
                if (puntoEnPoligono(lat, lon, m.poligono)) return m;
            } else if (m.bbox) {
                if (lat >= m.bbox.minLat && lat <= m.bbox.maxLat && lon >= m.bbox.minLon && lon <= m.bbox.maxLon) return m;
            } else if (m.centro && m.radioM) {
                if (haversine(lat, lon, m.centro.lat, m.centro.lon) <= m.radioM) return m;
            }
        }
        return null;
    }
    // Aproxima los municipios de las zonas de riesgo como circulos.
    function recalcularMunicipiosRiesgo() {
        if (!APP.riesgo || !APP.riesgo.length) { APP.municipiosRiesgo = []; return; }
        const map = new Map();
        for (let i = 0; i < APP.riesgo.length; i++) {
            const z = APP.riesgo[i];
            if (!z || !z.municipio || !z.centro) continue;
            const k = norm(z.estado || '') + '|' + norm(z.municipio);
            let m = map.get(k);
            if (!m) { m = { id: 'riesgo:' + k, nombre: z.municipio, estado: z.estado || '', fuente: 'riesgo', centro: { lat: 0, lon: 0 }, radioM: 0, peso: 0 }; map.set(k, m); }
            const w = Math.max(1, +z.score || 1);
            m.centro.lat = (m.centro.lat * m.peso + z.centro[0] * w) / (m.peso + w);
            m.centro.lon = (m.centro.lon * m.peso + z.centro[1] * w) / (m.peso + w);
            m.peso += w;
            m.radioM = Math.max(m.radioM, (+z.radio_m || 0));
        }
        APP.municipiosRiesgo = Array.from(map.values()).map((m) => {
            m.radioM = Math.max(800, m.radioM);
            return m;
        });
    }

    /* ====================== BUSQUEDA DIFUSA ======================
     * v5.15. Puntua coincidencias sin acentos ni mayusculas, con prioridad a
     * igualdad > prefijo > subcadena > tokens > subsecuencia > distancia de
     * edicion. Alimenta el autocompletado de paradas (geocercas y municipios).
     */
    function normalizarBusqueda(s) {
        return norm(s).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    }
    function levenshteinAcotado(a, b, tope) {
        const m = a.length, n = b.length;
        if (Math.abs(m - n) > (tope || 3)) return tope || 3;
        const prev = new Array(n + 1);
        for (let j = 0; j <= n; j++) prev[j] = j;
        for (let i = 1; i <= m; i++) {
            let cur = [i];
            let filaMin = i;
            for (let j = 1; j <= n; j++) {
                const costo = a[i - 1] === b[j - 1] ? 0 : 1;
                cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + costo);
                if (cur[j] < filaMin) filaMin = cur[j];
            }
            if (filaMin > (tope || 3)) return tope || 3;
            for (let j = 0; j <= n; j++) prev[j] = cur[j];
        }
        return prev[n];
    }
    function fuzzyScore(query, texto) {
        const a = normalizarBusqueda(query);
        const b = normalizarBusqueda(texto);
        if (!a) return 1;
        if (!b) return 0;
        if (b === a) return 1000;
        if (b.indexOf(a) === 0) return 850 - Math.min(100, b.length);
        if (b.indexOf(' ' + a) >= 0) return 750;
        if (b.indexOf(a) >= 0) return 650 - Math.min(200, b.indexOf(a));
        const at = a.split(' ').filter(Boolean);
        const bt = b.split(' ').filter(Boolean);
        if (at.length) {
            let hit = 0;
            for (let i = 0; i < at.length; i++) {
                if (bt.some((x) => x.indexOf(at[i]) === 0)) hit++;
            }
            if (hit) return 400 + hit * 25;
        }
        let k = 0;
        for (let i = 0; i < b.length && k < a.length; i++) { if (b[i] === a[k]) k++; }
        if (k === a.length) return 250;
        const d = levenshteinAcotado(a, b, 3);
        if (d <= 2) return 150 - d * 30;
        return 0;
    }
    // Catalogo de paradas sugeridas: geocercas + municipios (OSM y riesgo).
    function catalogoParadas(query, limite) {
        const q = String(query || '').trim();
        const out = [];
        const push = (item) => {
            const sc = fuzzyScore(q, (item.texto || '') + ' ' + (item.sub || ''));
            if (sc > 0) out.push(Object.assign({ score: sc }, item));
        };
        for (let i = 0; i < (APP.zonas || []).length; i++) {
            const z = APP.zonas[i];
            const c = centroDeZona(z);
            push({ tipo: 'geocerca', texto: z.n || ('Zona ' + z.id), sub: 'geocerca', coords: c, zonaId: z.id });
        }
        const ms = (APP.municipios || []).concat(APP.municipiosRiesgo || []);
        const vistos = new Set();
        for (let i = 0; i < ms.length; i++) {
            const m = ms[i];
            const k = norm(m.nombre) + '|' + norm(m.estado || '');
            if (vistos.has(k)) continue;
            vistos.add(k);
            push({ tipo: 'municipio', texto: m.nombre, sub: (m.estado || '') + ' \u00b7 municipio', coords: m.centro, municipioId: m.id });
        }
        out.sort((a, b) => b.score - a.score);
        return out.slice(0, Math.max(1, limite || 8));
    }
    // v6.0.4: sugerencias EN LINEA de OpenStreetMap (municipios, ciudades,
    // direcciones...). Se usan al escribir en el editor de paradas y en la
    // carga rapida cuando lo local (geocercas) no alcanza. Cache acotada y
    // respeto del throttle de Nominatim (APP.geoLast).
    const RX_OSM_SUG_CACHE = new Map();
    async function sugerenciasOSM(query) {
        const q = String(query || '').trim();
        if (q.length < 3) return [];
        const key = norm(q);
        if (RX_OSM_SUG_CACHE.has(key)) return RX_OSM_SUG_CACHE.get(key);
        const espera = 1100 - (Date.now() - APP.geoLast);
        if (espera > 0) await sleep(espera);
        APP.geoLast = Date.now();
        try {
            const d = await _rxFetchJson('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=es' + rxGeoParams() + '&q=' + encodeURIComponent(q), {}, 15000);
            const arr = Array.isArray(d) ? d : [];
            const out = arr.map((r) => {
                const a = r.address || {};
                const esCiudad = !!(a.city);
                const esMunicipio = !!(a.town || a.municipality || a.village || a.county);
                const tipo = esCiudad ? 'ciudad' : (esMunicipio ? 'municipio' : 'lugar');
                const lat = parseFloat(r.lat), lon = parseFloat(r.lon);
                if (!isFinite(lat) || !isFinite(lon)) return null;
                return {
                    tipo: tipo,
                    texto: r.name || String(r.display_name || '').split(',')[0],
                    sub: String(r.display_name || '').split(',').slice(1, 3).join(',').trim(),
                    coords: { lat: lat, lon: lon }
                };
            }).filter((x) => x && x.texto && x.coords);
            if (RX_OSM_SUG_CACHE.size > 120) RX_OSM_SUG_CACHE.clear();
            RX_OSM_SUG_CACHE.set(key, out);
            return out;
        } catch (_) { return []; }
    }
    function encontrarZona(texto) {
        const q = norm(texto || '');
        if (!q) return null;
        let mejor = null, mejorSc = 0;
        for (let i = 0; i < (APP.zonas || []).length; i++) {
            const z = APP.zonas[i];
            const n = norm(z.n || '');
            let sc = 0;
            if (n === q) sc = 1000;
            else if (n.indexOf(q) >= 0 || q.indexOf(n) >= 0) sc = 700 - Math.abs(n.length - q.length);
            if (sc > mejorSc) { mejorSc = sc; mejor = z; }
        }
        return mejor;
    }

    /* ====================== PARADAS MULTIPUNTO ======================
     * v5.15. Un plan de ruta es una lista ordenada de paradas con un modo:
     *   - 'secuencial': se visitan en el orden dado.
     *   - 'optimo': el optimizador reordena las paradas no fijadas. En la UI
     *     "mejor ruta" implica circuito (vuelve al origen); aqui el cierre lo
     *     decide el parametro `circuito` que reciba el optimizador.
     * Cada parada tiene { id, tipo, texto, coords, fijo }. El texto muestra
     * una pista del tipo: "geo:", "mun:" o "coord:" (el resto es libre).
     */
    function nuevaParada(tipo, texto, coords) {
        return {
            id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            tipo: tipo || 'lugar',
            texto: String(texto || '').trim(),
            coords: coords || null,
            fijo: false
        };
    }
    function parsearParada(txt) {
        let t = String(txt || '').trim();
        if (!t) return null;
        let tipo = 'lugar';
        const m = /^(geo|mun|coord):\s*(.+)$/i.exec(t);
        if (m) {
            tipo = { geo: 'geocerca', mun: 'municipio', coord: 'coord' }[m[1].toLowerCase()];
            t = m[2].trim();
        }
        let coords = null;
        const cm = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(t);
        if (cm) { tipo = 'coord'; coords = { lat: parseFloat(cm[1]), lon: parseFloat(cm[2]) }; }
        return nuevaParada(tipo, t, coords);
    }
    function textoAParadas(texto) {
        return String(texto || '').split(/[|\n;]+/).map(parsearParada).filter(Boolean);
    }
    function paradaATexto(p) {
        if (!p) return '';
        const pref = p.tipo === 'geocerca' ? 'geo:' : (p.tipo === 'municipio' ? 'mun:' : (p.tipo === 'coord' ? 'coord:' : ''));
        return pref + (p.texto || '');
    }
    function planATexto(plan) {
        return (plan && plan.paradas ? plan.paradas : []).map(paradaATexto).join(' | ');
    }
    function planDe(info) {
        if (!info) return null;
        const k = info.clave;
        if (k && APP.planes[k]) return APP.planes[k];
        // Compatibilidad: destino simple guardado en watchMap.
        const txt = (k && APP.watchMap[k]) || APP.watchMap[info.eco] || APP.watchMap[info.placa] || '';
        if (!txt) return null;
        return { modo: 'secuencial', circuito: false, paradas: textoAParadas(txt) };
    }
    function guardarPlanes() { writeSession(SS.planes, APP.planes); }
    // Resuelve las coordenadas de una parada (geocerca, municipio, coord o
    // lugar) y guarda en la misma parada la informacion util de la capa.
    // v6.0.6: cache de resolucion texto -> coords/tipo para no repetir
    // Nominatim con el mismo destino en varias unidades.
    function _rxCacheResolucion(clave, p) {
        if (!clave || !p || !p.coords) return;
        if (!APP.resolucionCache) APP.resolucionCache = {};
        APP.resolucionCache[clave] = {
            tipo: p.tipo, lat: p.coords.lat, lon: p.coords.lon,
            zonaId: p.zonaId || null, municipioId: p.municipioId || null, nombre: p.texto || ''
        };
    }
    // Resuelve las coordenadas de una parada. Orden para texto sin prefijo:
    //   1) municipio (OSM, solo si el resultado es municipio/ciudad)
    //   2) geocerca (busqueda difusa, sin red)
    //   3) lugar (Nominatim)
    // Los prefijos explicitos (geo:, mun:, coord:) se respetan.
    async function resolverParada(p) {
        if (!p) return null;
        if (p.coords && p.coords.lat != null && p.coords.lon != null) return p;
        if (p.tipo === 'geocerca') {
            const z = encontrarZona(p.texto);
            if (!z) return null;
            const c = centroDeZona(z);
            if (!c) return null;
            p.coords = c; p.zonaId = z.id; p.texto = z.n || p.texto;
            return p;
        }
        if (p.tipo === 'municipio') {
            const m = await municipioOSM(p.texto);
            if (!m) return null;
            p.coords = m.centro; p.municipioId = m.id; p.texto = m.nombre;
            return p;
        }
        // Texto libre: autoclasificar.
        const clave = norm(p.texto || '');
        if (clave && APP.resolucionCache && APP.resolucionCache[clave]) {
            const r = APP.resolucionCache[clave];
            p.tipo = r.tipo; p.coords = { lat: r.lat, lon: r.lon };
            if (r.zonaId) p.zonaId = r.zonaId;
            if (r.municipioId) p.municipioId = r.municipioId;
            if (r.nombre) p.texto = r.nombre;
            return p;
        }
        // 1) Municipio/ciudad (OSM).
        try {
            const m = await municipioOSM(p.texto, false, true);
            if (m && m.centro) {
                p.tipo = 'municipio'; p.coords = m.centro; p.municipioId = m.id; p.texto = m.nombre;
                _rxCacheResolucion(clave, p);
                return p;
            }
        } catch (_) { /* sigue con geocerca */ }
        // 2) Geocerca por nombre (difusa, sin red).
        try {
            const z = encontrarZona(p.texto);
            if (z) {
                const c = centroDeZona(z);
                if (c) {
                    p.tipo = 'geocerca'; p.coords = c; p.zonaId = z.id; p.texto = z.n || p.texto;
                    _rxCacheResolucion(clave, p);
                    return p;
                }
            }
        } catch (_) { /* sigue con lugar */ }
        // 3) Lugar/direccion (Nominatim).
        const c = await geocodificarLugar(p.texto);
        if (!c) return null;
        p.tipo = 'lugar'; p.coords = c;
        _rxCacheResolucion(clave, p);
        return p;
    }
    // Optimizador de orden de paradas. Mantiene las paradas fijadas en su
    // posicion relativa; el resto se resuelve con vecino mas cercano + 2-opt.
    function ordenarParadasOptimo(paradas, origen, circuito) {
        if (!paradas || paradas.length < 2) return paradas;
        if (!origen || origen.lat == null) return paradas;
        for (let i = 0; i < paradas.length; i++) {
            if (!paradas[i].coords) return paradas; // sin resolver: no reordenar
        }
        const n = paradas.length;
        const fixedPos = [];
        for (let i = 0; i < n; i++) if (paradas[i].fijo) fixedPos.push(i);
        const out = [];
        const ultimoCoords = () => (out.length ? out[out.length - 1].coords : origen);
        let cursor = -1;
        for (let f = 0; f < fixedPos.length; f++) {
            const end = fixedPos[f];
            const seg = [];
            for (let i = cursor + 1; i < end; i++) seg.push(paradas[i]);
            const orden = ordenarSegmento(seg, ultimoCoords(), paradas[end].coords);
            for (let i = 0; i < orden.length; i++) out.push(orden[i]);
            out.push(paradas[end]);
            cursor = end;
        }
        const tail = [];
        for (let i = cursor + 1; i < n; i++) tail.push(paradas[i]);
        const orden = ordenarSegmento(tail, ultimoCoords(), circuito ? origen : null);
        for (let i = 0; i < orden.length; i++) out.push(orden[i]);
        return out;
    }
    function ordenarSegmento(items, inicio, fin) {
        if (!items || items.length <= 1) return items || [];
        // Vecino mas cercano desde `inicio`.
        const restantes = items.slice();
        const orden = [];
        let actual = inicio;
        while (restantes.length) {
            let bi = 0, bd = Infinity;
            for (let i = 0; i < restantes.length; i++) {
                const c = restantes[i].coords;
                const d = haversine(actual.lat, actual.lon, c.lat, c.lon);
                if (d < bd) { bd = d; bi = i; }
            }
            const sig = restantes.splice(bi, 1)[0];
            orden.push(sig);
            actual = sig.coords;
        }
        if (!fin) return orden;
        // 2-opt con extremos fijos (inicio -> ... -> fin). Los marcadores de
        // inicio/fin se representan con objetos centinela para no moverlos.
        const seq = [{ coords: inicio }].concat(orden).concat([{ coords: fin }]);
        const hav = (a, b) => haversine(a.lat, a.lon, b.lat, b.lon);
        let mejoro = true, vueltas = 0;
        while (mejoro && vueltas < 40) {
            mejoro = false; vueltas++;
            for (let i = 1; i < seq.length - 2; i++) {
                for (let j = i + 1; j < seq.length - 1; j++) {
                    const antes = hav(seq[i - 1].coords, seq[i].coords) + hav(seq[j].coords, seq[j + 1].coords);
                    const despues = hav(seq[i - 1].coords, seq[j].coords) + hav(seq[i].coords, seq[j + 1].coords);
                    if (despues + 1 < antes) {
                        let lo = i, hi = j;
                        while (lo < hi) { const tmp = seq[lo]; seq[lo] = seq[hi]; seq[hi] = tmp; lo++; hi--; }
                        mejoro = true;
                    }
                }
            }
        }
        return seq.slice(1, seq.length - 1);
    }
    // Nombres de los municipios por los que pasa una ruta (guardado al trazar).
    function municipioDeRuta(ruta, m) {
        if (!ruta || !m) return false;
        const lista = ruta.municipios || [];
        const n = norm(m.nombre || '');
        for (let i = 0; i < lista.length; i++) if (norm(lista[i]) === n) return true;
        return false;
    }
    function calcularMunicipiosDeRuta(coords) {
        if (!coords || !coords.length || !(APP.municipios || APP.municipiosRiesgo || []).length) return [];
        const set = new Set();
        const paso = Math.max(1, Math.floor(coords.length / 60));
        for (let i = 0; i < coords.length; i += paso) {
            const c = coords[i]; // [lon,lat]
            const m = municipioEn(c[1], c[0]);
            if (m && m.nombre) set.add(m.nombre);
        }
        return Array.from(set);
    }

    /* ====================== RUTAS (almacenamiento y planificacion) ====================== */
    function rutaDe(info) {
        if (!info) return null;
        return APP.rutas[info.clave] || APP.rutas[info.eco] || APP.rutas[info.placa] || APP.rutas[String(info.id)] || null;
    }
    function guardarRutas() { writeJSON(LS.rutas, APP.rutas); }
    function resetEstadoRuta(clave) {
        const m = APP.memo[clave];
        if (m) {
            m.progMax = 0; m.retornoAlerta = false; m.llego = false;
            m.desviadoDesde = null; m.rumboOpDesde = null;
            m.llegadas = null; m.paradaActual = 0; m.circuitoAlerta = false;
            writeSession(SS.memo, APP.memo);
        }
        if (APP.snapMemo[clave]) delete APP.snapMemo[clave];
    }
    async function planearRuta(eco, destino, origenOv, modo) {
        const it = unitByEco(eco);
        if (!it) { adviceErr('Unidad no encontrada', eco); return null; }
        const clave = it.info.clave;
        // Normaliza la entrada a un plan de paradas. Acepta:
        //   - un objeto { modo, circuito, paradas:[...] } (editor de paradas);
        //   - un texto con paradas separadas por '|', ';' o salto de linea.
        let plan;
        if (destino && typeof destino === 'object' && Array.isArray(destino.paradas)) {
            plan = {
                modo: destino.modo === 'optimo' ? 'optimo' : 'secuencial',
                circuito: !!destino.circuito,
                paradas: destino.paradas.map((p) => Object.assign({}, p))
            };
            APP.planes[clave] = plan;
            guardarPlanes();
        } else {
            const txt = String(destino || '').trim();
            const existente = APP.planes[clave];
            if (existente && planATexto(existente) === txt) {
                plan = existente;
            } else {
                plan = {
                    modo: existente ? existente.modo : 'secuencial',
                    circuito: existente ? !!existente.circuito : false,
                    paradas: textoAParadas(txt)
                };
                APP.planes[clave] = plan;
                guardarPlanes();
            }
        }
        if (!plan.paradas.length) { adviceErr('Sin paradas', 'Anade al menos un destino'); return null; }
        // Valida el tope antes de resolver o consultar historial: asi una lista
        // enorme no dispara decenas de peticiones a Nominatim para acabar en error.
        if (plan.paradas.length > 25) { adviceErr('Demasiadas paradas', 'Maximo 25 paradas por ruta'); return null; }
        const circuito = (plan.modo === 'optimo') ? true : !!plan.circuito;
        let origen = origenOv || null;
        // Cuando el trazado automatico esta activo, siempre intentamos
        // detectar el punto de partida por el algoritmo antes de caer a la
        // posicion actual. Asi la ruta refleja el viaje real de la unidad.
        const buscarPartida = APP.config.autoRuta || APP.config.analizarAuto;
        if (!origen && buscarPartida) {
            try {
                const v = await analizarViaje(eco, true);
                if (v && v.partida) origen = { lat: v.partida.lat, lon: v.partida.lon };
            } catch (_) { /* noop */ }
        }
        if (!origen) origen = (it.st.lat != null ? { lat: it.st.lat, lon: it.st.lon } : null);
        if (!origen) { adviceWarn('Sin origen', 'La unidad no reporta posicion actual ni historial'); return null; }
        // Resuelve cada parada (geocerca, municipio, coord o lugar).
        advice('Resolviendo paradas', plan.paradas.length + ' parada(s)...');
        const resueltas = [];
        // v6.0.7: sesga las busquedas OSM hacia el origen de la ruta (unidad).
        APP.geoRef = origen;
        try {
            for (let i = 0; i < plan.paradas.length; i++) {
                const p = await resolverParada(plan.paradas[i]);
                if (!p) {
                    adviceErr('Parada no resuelta', 'No se pudo ubicar "' + plan.paradas[i].texto + '"');
                    return null;
                }
                resueltas.push(p);
            }
        } finally {
            APP.geoRef = null;
        }
        // Optimiza el orden si el plan es "mejor ruta".
        let paradas = resueltas;
        if (plan.modo === 'optimo') {
            paradas = ordenarParadasOptimo(resueltas, origen, circuito);
        }
        plan.paradas = paradas;
        APP.planes[clave] = plan;
        guardarPlanes();
        const puntos = [origen].concat(paradas.map((p) => p.coords));
        if (circuito) puntos.push({ lat: origen.lat, lon: origen.lon });
        advice('Calculando ruta', (modo === 'astar' ? 'A* sobre OSM' : 'OSRM') + ' \u00b7 ' + paradas.length + ' parada(s)');
        try {
            const calc = (modo === 'astar') ? await astarRouteMulti(puntos) : await osrmRouteMulti(puntos);
            const coords = simplificarRuta(calc.coords, 40);
            const pre = precomputarRuta(coords);
            // Acumulado (m) por parada a partir de los tramos ("legs").
            let acum = 0;
            const legs = calc.legs || [];
            for (let i = 0; i < paradas.length; i++) {
                const leg = legs[i];
                const d = leg ? (leg.distance != null ? leg.distance : (leg.distancia || 0)) : 0;
                acum += d;
                paradas[i].acum = acum;
                paradas[i].prog = pre.total ? Math.min(1, acum / pre.total) : 0;
            }
            const ultima = paradas[paradas.length - 1];
            const ruta = {
                eco: it.info.eco || clave, origen,
                destino: { lat: ultima.coords.lat, lon: ultima.coords.lon },
                destinoTexto: planATexto(plan),
                plan, paradas, circuito, optimo: plan.modo === 'optimo',
                municipios: calcularMunicipiosDeRuta(coords),
                coords, acum: pre.acum, total: pre.total,
                distancia: calc.distancia || pre.total, duracion: calc.duracion || null,
                modo: calc.modo, creada: Date.now()
            };
            APP.rutas[clave] = ruta;
            guardarRutas();
            resetEstadoRuta(clave);
            // v6.0.9: alerta de cordura. Si la ruta es desproporcionada
            // respecto a la distancia en linea recta, el destino se resolvio
            // a un lugar equivocado (p. ej. otro pais). Si el origen detectado
            // queda muy lejos de la unidad, el punto de partida es dudoso.
            const recta = haversine(origen.lat, origen.lon, ruta.destino.lat, ruta.destino.lon);
            if (recta > 3000 && ruta.total > recta * 6 + 150000) {
                adviceWarn('Ruta inusualmente larga',
                    Math.round(ruta.total / 1000) + ' km (linea recta ' + Math.round(recta / 1000) +
                    ' km). Revisa el destino: puede haberse resuelto en otro lugar.');
            }
            if (it.st.lat != null && it.st.lon != null) {
                const dUnidad = haversine(it.st.lat, it.st.lon, origen.lat, origen.lon);
                if (dUnidad > 200000) {
                    adviceWarn('Origen lejano',
                        'El origen de la ruta esta a ' + Math.round(dUnidad / 1000) +
                        ' km de la unidad. Revisa el punto de partida o el destino.');
                }
            }
            const extra = plan.modo === 'optimo' ? ' \u00b7 mejor ruta' : '';
            adviceOk('Ruta creada', Math.round(ruta.total / 1000) + ' km \u00b7 ' + ruta.modo + extra + ' \u00b7 ' + paradas.length + ' parada(s)');
            if (APP.tab === 'rutas') paintRutas();
            analizarViaje(eco, true);
            return ruta;
        } catch (e) {
            adviceErr('Error de ruta', (e && e.message) || 'sin conexion');
            return null;
        }
    }
    function eliminarRuta(eco) {
        if (!eco) return false;
        const it = unitByEco(eco);
        const clave = it ? it.info.clave : eco;
        if (APP.rutas[clave] || APP.rutas[eco]) {
            delete APP.rutas[clave];
            delete APP.rutas[eco];
            guardarRutas();
            if (it) resetEstadoRuta(clave);
            if (APP.tab === 'rutas') paintRutas();
            return true;
        }
        return false;
    }
    // Traza automaticamente la ruta de toda unidad vigilada que tenga destino
    // pero aun no tenga ruta (o cuya ruta apunte a un destino distinto).
    // Devuelve la cantidad de rutas que se programaron para calcular.
    function autoTrazarRutasPendientes(forzar) {
        if (!APP.config.autoRuta && !forzar) return [];
        if (!APP.unidades || !APP.unidades.length) return [];
        const modo = (APP.config.autoRutaModo === 'astar' && APP.config.overpass) ? 'astar' : 'osrm';
        if (modo === 'osrm' && !APP.config.osrm) return [];
        const pendientes = [];
        const vistos = new Set();
        for (let i = 0; i < APP.unidades.length; i++) {
            if (!shouldWatch(APP.unidades[i])) continue;
            const info = parseUnitName(APP.unidades[i]);
            const eco = info.eco || info.placa || String(info.id);
            if (!eco || vistos.has(eco)) continue;
            vistos.add(eco);
            const destino = watchDest(info);
            if (!destino) continue;
            const r = rutaDe(info);
            if (r && r.destinoTexto === destino && r.modo === modo) continue;
            // v6.0.6: tope de 2 intentos automaticos por unidad; el manual lo ignora.
            const intentos = (APP.rutaIntentos && APP.rutaIntentos[info.clave]) || 0;
            if (!forzar && intentos >= 2) continue;
            pendientes.push({ eco, clave: info.clave, destino, modo });
        }
        return pendientes;
    }
    // Despacha las pendientes una por una para no saturar los servicios publicos.
    async function autoTrazarRutas(forzar) {
        if (APP.rutaTrazando) return 0;
        if (!APP.rutaIntentos) APP.rutaIntentos = {};
        const pendientes = autoTrazarRutasPendientes(forzar);
        if (!pendientes.length) return 0;
        APP.rutaTrazando = true;
        let ok = 0;
        const fallos = [];
        try {
            for (let i = 0; i < pendientes.length; i++) {
                const p = pendientes[i];
                let r = null;
                try { r = await planearRuta(p.eco, p.destino, null, p.modo); } catch (_) { r = null; }
                if (r) { ok++; delete APP.rutaIntentos[p.clave]; }
                else { APP.rutaIntentos[p.clave] = (APP.rutaIntentos[p.clave] || 0) + 1; fallos.push(p.eco); }
                if (i < pendientes.length - 1) await sleep(1200);
            }
        } finally { APP.rutaTrazando = false; }
        if (fallos.length && forzar) {
            adviceWarn('Sin trazar', fallos.join(', ') + ' \u00b7 revisa el destino o la posicion de la unidad.');
        }
        // Segunda pasada automatica (una sola vez): si aun quedan pendientes
        // con intentos disponibles, reintenta en ~45 s.
        if (!forzar && fallos.length) {
            const quedan = autoTrazarRutasPendientes(false).length;
            if (quedan && !APP.rutaRetryTimer) {
                APP.rutaRetryTimer = setTimeout(() => { APP.rutaRetryTimer = null; autoTrazarRutas(); }, 45000);
            }
        }
        if (APP.tab === 'rutas') paintRutas();
        return ok;
    }
    // Manual: reintenta todas las pendientes sin tope de intentos.
    async function trazarRutasAhora() {
        APP.rutaIntentos = {};
        if (APP.rutaRetryTimer) { clearTimeout(APP.rutaRetryTimer); APP.rutaRetryTimer = null; }
        const n = await autoTrazarRutas(true);
        if (n) adviceOk('Rutas trazadas', n + ' ruta(s)');
        else adviceWarn('Sin rutas pendientes', 'No hay destinos sin trazar (o no se pudieron resolver).');
    }
    // Tiempo estimado restante (segundos) usando la velocidad reportada o, en
    // su defecto, una velocidad prudencial de carretera. Devuelve null si no
    // hay datos suficientes.
    function calcularETA(s, ruta, vel) {
        if (!s || !ruta || !ruta.total) return null;
        const restante = Math.max(0, ruta.total - (s.recorrido || 0));
        const v = (Number.isFinite(vel) && vel > 5) ? vel : 50;
        return restante / 1000 / v * 3600;
    }
    // Estado de la unidad respecto a su ruta, segun la posicion actual.
    // Usa snapRuta cuando hay coordenadas validas; si la unidad esta offline
    // o sin coordenadas lo refleja explicitamente. Ademas exige cercania real
    // al destino: un snap con progreso alto pero distancia enorme (punto
    // "pasado" del final de la polilinea) no cuenta como llegada.
    function estadoRuta(info, st) {
        const r = rutaDe(info);
        if (!r) return { estado: 'SIN RUTA' };
        if (!st || !st.online) return { estado: 'SIN POSICION', ruta: r };
        if (st.lat == null || st.lon == null) return { estado: 'SIN POSICION', ruta: r };
        const memo = APP.snapMemo[info.clave] || (APP.snapMemo[info.clave] = { idx: 0 });
        const s = snapRuta(st.lat, st.lon, r, memo);
        if (!s) return { estado: 'SIN POSICION', ruta: r };
        const paradas = r.paradas || [];
        let llegadas = 0;
        let paradaActual = paradas.length;
        const llegadaM = Math.max(80, +APP.config.paradaLlegadaM || 150);
        for (let i = 0; i < paradas.length; i++) {
            if (paradas[i].acum != null && s.recorrido >= paradas[i].acum - llegadaM) llegadas++;
            else if (paradaActual === paradas.length) paradaActual = i;
        }
        const llego = paradas.length
            ? (llegadas >= paradas.length)
            : (s.progreso >= 0.95 && s.dist <= APP.config.retornoM);
        const desviado = s.dist > APP.config.desvioM;
        const estado = llego ? 'LLEGO' : (desviado ? 'DESV' : 'EN RUTA');
        return {
            estado, ruta: r, snap: s, llego, desviado,
            llegadas, paradaActual, totalParadas: paradas.length,
            parada: (paradas[paradaActual] || null)
        };
    }
    /* === BEGIN: unidadesEnCaravana === */
    // Determina que unidades acompanial al "lider" en una misma ruta o muy
    // cerca. Una unidad cuenta como miembro si se proyecta a menos de
    // lateralM metros del eje (modo en ruta) o si esta a menos de cercaM
    // metros del lider aunque no toque la polilinea. Ademas se marca como
    // sentido contrario cuando su rumbo real difiere >130 grados del rumbo
    // del segmento de ruta donde se proyecta.
    function unidadesEnCaravana(infoLider, stLider) {
        const rutaLider = rutaDe(infoLider);
        const lateralM = Math.max(50, Number(APP.config.caravanaM) || 300);
        const cercaM = Math.max(200, Number(APP.config.caravanaCercaM) || 2000);
        // Sin posicion del lider no hay referencia para medir cercania; solo
        // podemos usar la proyeccion sobre la ruta.
        if (!stLider || !stLider.online || stLider.lat == null || stLider.lon == null) {
            return { miembros: [], rutaLider: rutaLider, snapLider: null };
        }
        let snapLider = null;
        if (rutaLider) {
            const memo = APP.snapMemo[infoLider.clave] || (APP.snapMemo[infoLider.clave] = { idx: 0 });
            snapLider = snapRuta(stLider.lat, stLider.lon, rutaLider, memo);
        }
        const miembros = [];
        const lista = APP.unidades || [];
        for (let i = 0; i < lista.length; i++) {
            const it = lista[i];
            const info = parseUnitName(it);
            if (!info || !info.clave) continue;
            if (info.clave === infoLider.clave) continue;
            const vigilada = shouldWatch(it);
            const st = unitState(it);
            if (!st || !st.online || st.lat == null || st.lon == null) continue;
            const distDirecta = haversine(stLider.lat, stLider.lon, st.lat, st.lon);
            let enRuta = false, contrario = false, snap = null;
            if (rutaLider) {
                // Arranca la busqueda en el segmento donde va el lider: los
                // acompanantes rondan su eje, asi snapRuta evita el escaneo
                // completo de la polilinea por cada unidad (era el coste
                // dominante de la caravana en cada refresco).
                snap = snapRuta(st.lat, st.lon, rutaLider, { idx: snapLider ? snapLider.idx : 0 });
                if (snap && snap.dist <= lateralM) {
                    enRuta = true;
                    if (st.vel > 3 && snap.rumbo != null && st.curso != null) {
                        contrario = difAngulo(st.curso, snap.rumbo) > 130;
                    }
                }
            }
            if (!enRuta && distDirecta > cercaM) continue;
            miembros.push({
                info: info,
                st: st,
                vigilada: vigilada,
                enRuta: enRuta,
                contrario: contrario,
                distDirecta: distDirecta,
                distEje: snap ? snap.dist : null,
                deltaRuta: (enRuta && snapLider) ? snap.recorrido - snapLider.recorrido : null,
                rumboRuta: snap ? snap.rumbo : null,
                snap: snap
            });
        }
        miembros.sort(function (a, b) {
            const da = (a.deltaRuta != null) ? a.deltaRuta : a.distDirecta;
            const db = (b.deltaRuta != null) ? b.deltaRuta : b.distDirecta;
            return da - db;
        });
        return { miembros: miembros, rutaLider: rutaLider, snapLider: snapLider };
    }
    /* === END: unidadesEnCaravana === */
    function descargarJSON(obj, nombre, tipo) {
        const a = makeEl('a', { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: tipo || 'application/geo+json;charset=utf-8;' })) });
        a.download = nombre;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(a.href);
    }
    function exportRutaGeoJSON(eco) {
        const it = unitByEco(eco);
        const r = it ? rutaDe(it.info) : null;
        if (!r) { adviceWarn('Sin ruta', eco); return; }
        const geojson = {
            type: 'FeatureCollection',
            features: [
                { type: 'Feature', properties: { tipo: 'ruta', eco, modo: r.modo, distancia_m: Math.round(r.total) }, geometry: { type: 'LineString', coordinates: r.coords } },
                { type: 'Feature', properties: { tipo: 'origen' }, geometry: { type: 'Point', coordinates: [r.origen.lon, r.origen.lat] } },
                { type: 'Feature', properties: { tipo: 'destino', texto: r.destinoTexto || '' }, geometry: { type: 'Point', coordinates: [r.destino.lon, r.destino.lat] } }
            ]
        };
        descargarJSON(geojson, 'rondo_ruta_' + eco + '_' + new Date().toISOString().slice(0, 10) + '.geojson');
        adviceOk('Ruta exportada', Math.round(r.total / 1000) + ' km');
    }
    function registrarTraza(info, st) {
        if (!APP.config.trazado || !st.online || st.lat == null) return;
        const k = info.eco || info.placa || String(info.id);
        if (!k) return;
        const arr = APP.trazas[k] || (APP.trazas[k] = []);
        const ult = arr[arr.length - 1];
        if (ult && haversine(ult.lat, ult.lon, st.lat, st.lon) < 20) return;
        arr.push({ t: st.t || Math.floor(Date.now() / 1000), lat: st.lat, lon: st.lon, v: Math.round(st.vel) });
        const max = Math.max(50, APP.config.trazadoMax || 500);
        if (arr.length > max) arr.splice(0, arr.length - max);
    }
    function trazaDe(info) {
        const k = info && (info.eco || info.placa || String(info.id));
        return (k && APP.trazas[k]) || [];
    }
    function exportTraza(eco) {
        const it = unitByEco(eco);
        const arr = it ? trazaDe(it.info) : [];
        if (!arr.length) { advice('Sin traza', 'Aun no hay puntos registrados'); return; }
        const geojson = {
            type: 'FeatureCollection',
            features: [{
                type: 'Feature',
                properties: {
                    eco, puntos: arr.length,
                    desde: new Date(arr[0].t * 1000).toISOString(),
                    hasta: new Date(arr[arr.length - 1].t * 1000).toISOString()
                },
                geometry: { type: 'LineString', coordinates: arr.map((p) => [p.lon, p.lat]) }
            }]
        };
        descargarJSON(geojson, 'rondo_traza_' + eco + '_' + new Date().toISOString().slice(0, 10) + '.geojson');
        adviceOk('Traza exportada', arr.length + ' puntos');
    }

    /* ====================== ANALISIS DE VIAJE (historial) ====================== */
    function esZonaCarga(nombre) {
        return /\b(CARGA|CARGAR|DESCARGA|CEDIS|PATIO|PLANTA|OFICINAS|ALMACEN|TALLER|BODEGA|BASCULA|RASTRO|LABORATORIO|SILO)\b/.test(norm(nombre));
    }
    // Descarga el historial de posiciones y velocidad de una unidad.
    async function fetchHistorial(uid, horas) {
        const ahora = Math.floor(Date.now() / 1000);
        const r = await remoteCall('messages/load_interval', {
            itemId: uid,
            timeFrom: ahora - Math.max(1, horas) * 3600,
            timeTo: ahora,
            flags: 1, flagsMask: 1, loadCount: 5000
        });
        return (r.messages || []).map((m) => {
            const pos = m.pos || {};
            return { t: m.t, lat: pos.y, lon: pos.x, s: pos.s || 0 };
        }).filter((p) => p.lat != null && p.lon != null && p.t).sort((a, b) => a.t - b.t);
    }
    // Punto de partida: el ultimo tramo parado (<=3 km/h) de al menos `horas`
    // horas, es decir, donde el vehiculo estuvo apagado/parado mas de 6 horas.
    // Usa DBSCAN con grid espacial sobre los puntos con velocidad baja para
    // agrupar lecturas cercanas (insensible al jitter GPS).
    function detectarPuntoPartida(puntos, horas) {
        const grupos = segmentosParados(puntos, 0, puntos.length);
        const umbralSeg = Math.max(1, horas) * 3600;
        // El tramo "abierto" (que llega hasta el final) no cuenta como inicio.
        const tFin = puntos[puntos.length - 1].t;
        for (let i = grupos.length - 1; i >= 0; i--) {
            const g = grupos[i];
            const abierto = (tFin - g.hasta) <= 60;
            if (abierto) continue;
            if (g.durSeg >= umbralSeg) {
                return {
                    lat: g.lat, lon: g.lon, t: g.desde,
                    durHoras: g.durSeg / 3600, finIdx: g.finIdx
                };
            }
        }
        return null;
    }
    // Paradas de al menos `paradaMin` minutos dentro del trayecto.
    function analizarParadas(puntos, desde, paradaMin, partidaSeg) {
        const grupos = segmentosParados(puntos, desde, puntos.length);
        return grupos.filter((g) => {
            return g.durSeg >= paradaMin * 60 && g.durSeg < partidaSeg;
        }).map((g) => ({
            lat: g.lat, lon: g.lon, desde: g.desde, hasta: g.hasta,
            durMin: g.durSeg / 60, abierto: false
        }));
    }
    // Umbrales y helpers de clusterizacion de paradas (DBSCAN espacial).
    const UMBRAL_PARADO_KMH = 3;
    const DBSCAN_EPS_M = 80;
    const DBSCAN_MIN_PTS = 2;

    // Agrupa puntos cercanos (clusterizacion por densidad).
    function dbscanStops(puntos, epsM, minPts) {
        if (!puntos || puntos.length === 0) return [];
        const eps = epsM || DBSCAN_EPS_M;
        const minN = minPts || DBSCAN_MIN_PTS;
        const cellDeg = eps / 110000;
        const grid = new Map();
        for (let i = 0; i < puntos.length; i++) {
            const key = Math.floor(puntos[i].lat / cellDeg) + ',' + Math.floor(puntos[i].lon / cellDeg);
            let arr = grid.get(key);
            if (!arr) { arr = []; grid.set(key, arr); }
            arr.push(i);
        }
        const visitado = new Uint8Array(puntos.length);
        const clusters = [];
        for (let i = 0; i < puntos.length; i++) {
            if (visitado[i]) continue;
            visitado[i] = 1;
            const vecinos = vecinosCercanos(puntos, i, eps, cellDeg, grid);
            if (vecinos.length < minN) continue;
            const cluster = [i];
            // Set de pertenencia para no volver a recorrer el cluster
            // (indexOf convertia la expansion en O(n^2) con muchos puntos).
            const enCluster = new Set([i]);
            const cola = vecinos.slice();
            while (cola.length) {
                const k = cola.pop();
                if (!visitado[k]) {
                    visitado[k] = 1;
                    const n2 = vecinosCercanos(puntos, k, eps, cellDeg, grid);
                    if (n2.length >= minN) {
                        for (let q = 0; q < n2.length; q++) cola.push(n2[q]);
                    }
                }
                if (!enCluster.has(k)) { enCluster.add(k); cluster.push(k); }
            }
            clusters.push(cluster);
        }
        return clusters;
    }
    function vecinosCercanos(puntos, i, eps, cellDeg, grid) {
        const cx = Math.floor(puntos[i].lat / cellDeg);
        const cy = Math.floor(puntos[i].lon / cellDeg);
        // La celda esta en grados, pero eps en metros. Los grados de longitud
        // "miden menos" al alejarse del ecuador: a 60 grados una celda de 80 m
        // de latitud ocupa ~2 celdas de longitud. Ampliamos el rango para no
        // perder vecinos reales (el radio se evalua igual con haversine).
        const cosLat = Math.max(0.2, Math.cos(puntos[i].lat * Math.PI / 180));
        const rangoLon = Math.max(1, Math.ceil(1 / cosLat));
        const eps2 = eps * eps;
        const out = [];
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -rangoLon; dy <= rangoLon; dy++) {
                const cell = grid.get((cx + dx) + ',' + (cy + dy));
                if (!cell) continue;
                for (let m = 0; m < cell.length; m++) {
                    const j = cell[m];
                    if (j === i) continue;
                    // Al cuadrado y equirectangular: DBSCAN solo pregunta
                    // "a menos de eps?". Evita una haversine (2 sin + 2 cos +
                    // asin) por cada par de puntos candidatos.
                    if (rxDist2M(puntos[i].lat, puntos[i].lon, puntos[j].lat, puntos[j].lon) <= eps2) {
                        out.push(j);
                    }
                }
            }
        }
        return out;
    }
    function segmentosParados(puntos, desde, hasta) {
        const candidatos = [];
        const indices = [];
        for (let i = desde; i < hasta; i++) {
            if (puntos[i].s <= UMBRAL_PARADO_KMH) {
                candidatos.push(puntos[i]);
                indices.push(i);
            }
        }
        if (candidatos.length === 0) return [];
        const clusters = dbscanStops(candidatos, DBSCAN_EPS_M, DBSCAN_MIN_PTS);
        const grupos = [];
        for (let c = 0; c < clusters.length; c++) {
            const cl = clusters[c];
            let sumLat = 0, sumLon = 0;
            let tIni = Infinity, tFin = -Infinity;
            let idxIni = -1, idxFin = -1;
            for (let q = 0; q < cl.length; q++) {
                const k = cl[q];
                const p = candidatos[k];
                sumLat += p.lat; sumLon += p.lon;
                if (p.t < tIni) { tIni = p.t; idxIni = indices[k]; }
                if (p.t > tFin) { tFin = p.t; idxFin = indices[k]; }
            }
            grupos.push({
                lat: sumLat / cl.length, lon: sumLon / cl.length,
                desde: tIni, hasta: tFin, durSeg: tFin - tIni,
                iniIdx: idxIni, finIdx: idxFin,
                nPuntos: cl.length
            });
        }
        grupos.sort((a, b) => a.desde - b.desde);
        return grupos;
    }
    async function analizarViaje(eco, silencioso) {
        const it = unitByEco(eco);
        if (!it) { if (!silencioso) adviceErr('Unidad no encontrada', eco); return null; }
        const horas = Math.max(2, Number(APP.config.historialHoras) || 168);
        const partidaHoras = Math.max(1, Number(APP.config.partidaHoras) || 6);
        const paradaMin = Math.max(1, Number(APP.config.paradaMin) || 15);
        if (!silencioso) advice('Analizando viaje', 'historial de ' + horas + ' h...');
        let puntos = [];
        try { puntos = await fetchHistorial(it.u.id, horas); }
        catch (e) { if (!silencioso) adviceWarn('Sin historial', (e && e.message) || 'sin conexion'); return null; }
        if (puntos.length < 3) { if (!silencioso) adviceWarn('Sin datos', 'No hay suficiente historial'); return null; }
        const partida = detectarPuntoPartida(puntos, partidaHoras);
        if (!partida) { if (!silencioso) advice('Sin punto de partida', 'No se halló una parada de más de ' + partidaHoras + ' h'); return null; }
        const desde = partida.finIdx;
        const trayecto = puntos.slice(desde);
        const paradas = analizarParadas(puntos, desde, paradaMin, partidaHoras * 3600);
        let dist = 0;
        for (let i = 1; i < trayecto.length; i++) {
            dist += rxDistM(trayecto[i - 1].lat, trayecto[i - 1].lon, trayecto[i].lat, trayecto[i].lon);
        }
        let salida = null;
        for (let i = desde; i < puntos.length; i++) { if (puntos[i].s > 3) { salida = puntos[i]; break; } }
        const fin = puntos[puntos.length - 1];
        let maxDist = 0;
        for (let i = desde; i < puntos.length; i++) {
            const d = haversine(partida.lat, partida.lon, puntos[i].lat, puntos[i].lon);
            if (d > maxDist) maxDist = d;
        }
        const ruta = rutaDe(it.info);
        let llego = false, tLlegada = null, destino = null;
        const radio = Math.max(150, Number(APP.config.retornoM) || 400);
        if (ruta && ruta.destino) {
            for (let i = desde; i < puntos.length; i++) {
                if (haversine(puntos[i].lat, puntos[i].lon, ruta.destino.lat, ruta.destino.lon) <= radio) {
                    llego = true; tLlegada = puntos[i].t;
                    destino = { lat: ruta.destino.lat, lon: ruta.destino.lon };
                    break;
                }
            }
        }
        const distInicio = haversine(fin.lat, fin.lon, partida.lat, partida.lon);
        // Deteccion de regreso al punto de partida. Hay dos senales:
        //   1. Heuristica clasica: la unidad se alejo del origen (llego) y
        //      ahora vuelve a estar cerca sin haber llegado al final.
        //   2. Si hay ruta trazada, usamos snapRuta: la posicion actual
        //      esta en la polilinea cerca del origen (progreso bajo) y a
        //      menos de retornoM del punto de partida. Esto detecta el
        //      regreso aunque la unidad haya llegado por un camino alterno.
        let regreso = !!(llego && distInicio > 300 && distInicio < maxDist * 0.6);
        if (!regreso && ruta && ruta.coords && ruta.coords.length > 1) {
            try {
                const memoS = APP.snapMemo[it.info.clave] || (APP.snapMemo[it.info.clave] = { idx: 0 });
                const sFin = snapRuta(fin.lat, fin.lon, ruta, memoS);
                if (sFin && sFin.progreso < 0.15 && distInicio <= APP.config.retornoM) {
                    regreso = true;
                }
            } catch (_) { /* fallback a la heuristica */ }
        }
        const zonaPartida = zoneAt(partida.lat, partida.lon);
        const cargo = esZonaCarga(zonaPartida)
            || (paradas.length > 0 && haversine(paradas[0].lat, paradas[0].lon, partida.lat, partida.lon) < 300);
        const traza = simplificarRuta(trayecto.map((p) => [p.lon, p.lat]), 120);
        const v = {
            eco: it.info.eco, uid: it.u.id,
            partida, salida: salida ? salida.t : partida.t,
            fin: { lat: fin.lat, lon: fin.lon, t: fin.t },
            paradas, puntos: trayecto.length, distanciaKm: Math.round(dist / 1000),
            zonaPartida, cargo, llego, tLlegada, destino, regreso,
            maxDistKm: Math.round(maxDist / 1000), traza, analizado: Date.now()
        };
        APP.viajes[it.info.eco] = v;
        writeSession(SS.viajes, APP.viajes);
        if (APP.tab === 'rutas') paintRutas();
        if (!silencioso) {
            adviceOk('Viaje analizado', v.distanciaKm + ' km · ' + v.paradas.length + ' parada(s)'
                + (cargo ? ' · carga' : '') + (llego ? ' · llego a destino' : '') + (regreso ? ' · en regreso' : ''));
        }
        return v;
    }
    function exportViajeGeoJSON(eco) {
        const v = APP.viajes[eco];
        if (!v) { adviceWarn('Sin análisis', 'Analiza el viaje primero'); return; }
        const features = [];
        if (v.traza && v.traza.length > 1) {
            features.push({ type: 'Feature', properties: { tipo: 'trayecto', eco, distancia_km: v.distanciaKm }, geometry: { type: 'LineString', coordinates: v.traza } });
        }
        features.push({ type: 'Feature', properties: { tipo: 'partida', zona: v.zonaPartida || '' }, geometry: { type: 'Point', coordinates: [v.partida.lon, v.partida.lat] } });
        if (v.destino) features.push({ type: 'Feature', properties: { tipo: 'destino' }, geometry: { type: 'Point', coordinates: [v.destino.lon, v.destino.lat] } });
        v.paradas.forEach((p, i) => features.push({ type: 'Feature', properties: { tipo: 'parada', n: i + 1, minutos: Math.round(p.durMin) }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }));
        descargarJSON({ type: 'FeatureCollection', features }, 'rondo_viaje_' + eco + '_' + new Date().toISOString().slice(0, 10) + '.geojson');
        adviceOk('Viaje exportado', eco);
    }

    /* ====================== NOMBRE + ESTADO ====================== */
    // Parsea nombre/id de una unidad. Nunca revienta con una entrada
    // incompleta: se llama en bucles sobre toda la flota y una unidad
    // corrupta no debe detener el refresco ni el analisis.
    // Cache de parseo por (id, nombre): el refresco, la tabla y el motor
    // llaman a parseUnitName decenas de veces sobre las mismas unidades cada
    // ciclo, y cada llamada compilaba 3 expresiones regulares y creaba un
    // objeto. Un Map acotado corta ese trabajo y el GC sin crecer sin control.
    const _rxUnitNameCache = new Map();
    function parseUnitName(u) {
        const src = (u && typeof u === 'object') ? u : {};
        const nombre = String(src.nm || String(src.id == null ? '' : src.id)).trim();
        // Clave por id (sin convertir a string: Map distingue numero de
        // texto) y comprobacion del nombre por si la unidad se renombro.
        // Sin id se usa el nombre; asi nunca se mezclan unidades distintas.
        const claveCache = (src.id != null) ? src.id : ('#' + nombre);
        const hit = _rxUnitNameCache.get(claveCache);
        if (hit && hit.nombre === nombre) return hit;
        let eco = '';
        const mEco = nombre.match(/\.\s*0*(\d{3,5})(?!\d)/);
        if (mEco) eco = mEco[1];
        if (!eco) {
            const m = nombre.match(/\b0*(\d{3,5})\b/);
            if (m) eco = m[1];
        }
        let placa = '';
        const mPlaca = nombre.match(/\b([A-Z]{2,4}[-\s]?\d{2,4}[A-Z]{0,3})\b/);
        if (mPlaca) placa = mPlaca[1];
        const info = { id: src.id, nombre, eco, placa, clave: eco || placa || String(src.id) };
        if (_rxUnitNameCache.size >= 3000) _rxUnitNameCache.clear();
        _rxUnitNameCache.set(claveCache, info);
        return info;
    }
    function unitState(u) {
        const src = (u && typeof u === 'object') ? u : {};
        const pos = src.pos || {};
        const lmsg = src.lmsg || {};
        // t suele venir en segundos (Wialon), pero algunos payloads lo
        // mandan en milisegundos: normalizamos para que edadMin no se
        // dispare a decadas y la unidad figure siempre offline.
        let t = Number(pos.t || lmsg.t || 0);
        if (!isFinite(t) || t <= 0) t = 0;
        else if (t > 1e12) t = Math.round(t / 1000);
        const edadMin = t ? (Date.now() / 1000 - t) / 60 : Infinity;
        const online = edadMin < APP.config.offlineMin;
        const vel = Number(pos.s) || 0;
        const estado = !online ? 'offline' : (vel > 3 ? 'moviendo' : 'detenida');
        const lat = (pos.y != null && isFinite(+pos.y)) ? +pos.y : null;
        const lon = (pos.x != null && isFinite(+pos.x)) ? +pos.x : null;
        return {
            t, edadMin, online, vel, estado,
            lat, lon,
            curso: Number(pos.c) || 0, sat: Number(pos.sc) || 0
        };
    }
    function isWatched(info) {
        const e = info.eco, p = info.placa, i = String(info.id);
        const has = (k) => k && Object.prototype.hasOwnProperty.call(APP.watchMap, k);
        return has(e) || has(p) || has(i);
    }
    function watchDest(info) {
        // v5.15: si hay un plan multipunto, el texto de destino es su
        // serializacion (paradas separadas por " | "), lo que mantiene
        // comparaciones estables con autoTrazarRutasPendientes.
        const plan = planDe(info);
        if (plan && plan.paradas && plan.paradas.length) return planATexto(plan);
        const e = info.eco, p = info.placa, i = String(info.id);
        return (e && APP.watchMap[e]) || (p && APP.watchMap[p]) || (APP.watchMap[i]) || '';
    }
    function limiteDe(info) {
        const e = info.eco, p = info.placa, i = String(info.id);
        const v = (e && APP.limites[e]) || (p && APP.limites[p]) || APP.limites[i];
        const n = Number(v);
        return (Number.isFinite(n) && n > 0) ? n : APP.config.velMax;
    }
    function setLimite(eco, val) {
        if (!eco) return;
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) APP.limites[eco] = n;
        else delete APP.limites[eco];
        writeSession(SS.limites, APP.limites);
        refresh();
    }
    function unitByEco(eco) {
        if (!eco) return null;
        const u = APP.unidades.find((x) => {
            const info = parseUnitName(x);
            return info.eco === eco || info.placa === eco || String(info.id) === eco;
        });
        if (!u) return null;
        return { u, info: parseUnitName(u), st: unitState(u) };
    }
    function openMap(eco, kind) {
        const it = unitByEco(eco);
        if (!it || it.st.lat == null || it.st.lon == null) {
            adviceWarn('Sin ubicación', 'La unidad no reporta coordenadas');
            return;
        }
        const lat = it.st.lat, lon = it.st.lon;
        const url = (kind === 'google')
            ? 'https://www.google.com/maps?q=' + lat + ',' + lon
            : 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lon + '#map=16/' + lat + '/' + lon;
        try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (_) { /* noop */ }
    }
    function shouldWatch(u) {
        if (APP.config.watchAll) return true;
        const info = parseUnitName(u);
        const e = info.eco, p = info.placa, i = String(info.id);
        if (e && APP.seleccion.has(e)) return true;
        if (p && APP.seleccion.has(p)) return true;
        if (APP.seleccion.has(i)) return true;
        return false;
    }
    // Acumula distancia recorrida por unidad cuando se mueve a mas de 1 km/h.
    // Saltos GPS anomalos (>5 km en 1 minuto) se descartan para no inflar el
    // odometro. Persiste en localStorage.
    const ODOMETRO_MAX_SALTO_M = 5000;
    function actualizarOdometro(info, st, prev) {
        if (!info || !info.clave || !st || st.online !== true) return;
        if (st.lat == null || st.lon == null) return;
        if (st.vel != null && st.vel <= 1) return;
        const clave = info.clave;
        const od = APP.odometro[clave] || (APP.odometro[clave] = { m: 0, ultimoLat: null, ultimoLon: null, ultimoT: null });
        if (od.ultimoLat != null && od.ultimoLon != null && st.t && od.ultimoT) {
            const dt = Math.max(1, st.t - od.ultimoT);
            // Un refresco = un tramo corto: la distancia local (sin
            // trigonometria pesada) es exacta para este uso y evita una
            // haversine por unidad y por ciclo.
            const d = rxDistM(od.ultimoLat, od.ultimoLon, st.lat, st.lon);
            if (d <= ODOMETRO_MAX_SALTO_M) od.m += d;
        }
        od.ultimoLat = st.lat;
        od.ultimoLon = st.lon;
        od.ultimoT = st.t || Math.floor(Date.now() / 1000);
        writeJSON(LS.odometro, APP.odometro);
    }
    function resetOdometro(eco) {
        const it = unitByEco(eco);
        if (!it) return;
        APP.odometro[it.info.clave] = { m: 0, ultimoLat: null, ultimoLon: null, ultimoT: null };
        writeJSON(LS.odometro, APP.odometro);
        adviceOk('Odómetro reiniciado', it.info.eco);
    }
    function odometroDe(info) {
        if (!info || !info.clave) return null;
        return APP.odometro[info.clave] || null;
    }
    // Velocidad suavizada (media exponencial) para ETAs y avisos estables.
    // Se actualiza una vez por refresco en evaluateUnit; aquí solo se lee.
    function velSuavizada(info, st) {
        const k = info && info.clave;
        const v = k ? APP.velSuave[k] : null;
        if (Number.isFinite(v)) return v;
        return (st && Number.isFinite(st.vel)) ? st.vel : 0;
    }
    function isBase(zona) {
        return /\b(GENA|CEDIS|PATIO|PLANTA|OFICINAS|ALMACEN|TALLER|BODEGA|LABORATORIO|BASCULA|RASTRO)\b/.test(norm(zona));
    }
    function ageText(min) {
        if (!isFinite(min)) return 'sin datos';
        if (min < 1) return 'ahora';
        if (min < 60) return Math.round(min) + 'm';
        const h = min / 60;
        if (h < 24) return h.toFixed(1) + 'h';
        return Math.round(h / 24) + 'd';
    }
    function hhmmMin(t) {
        const p = String(t == null ? '' : t).split(':');
        if (p.length < 2) return null;
        const h = parseInt(p[0], 10), m = parseInt(p[1], 10);
        if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
        const r = (h * 60 + m) % 1440;
        return r < 0 ? r + 1440 : r;
    }
    function inHorario() {
        const cfg = APP.config;
        if (!cfg.horario.on) return true;
        const a = hhmmMin(cfg.horario.desde);
        const b = hhmmMin(cfg.horario.hasta);
        if (a == null || b == null) return true;
        const d = new Date();
        const m = d.getHours() * 60 + d.getMinutes();
        // Rango normal (06:00-23:00) o rango nocturno que cruza medianoche (22:00-06:00).
        return (a <= b) ? (m >= a && m <= b) : (m >= a || m <= b);
    }
    function normEco(s) { return String(s || '').replace(/^0+/, '') || String(s || ''); }

    /* ====================== NOTIFICACIONES ====================== */
    // ── Voz / TTS ───────────────────────────────────────────────────
    // Motores: 'web' (Web Speech API del navegador), 'online'
    // (StreamElements, gratis y con CORS) y 'google' (Google Translate TTS
    // via <audio>). Los dos ultimos necesitan internet.
    let _ttsAudioEl = null;
    let _ttsBufSrc = null;
    let _ttsSeq = [];
    let _ttsLastErr = '';
    // true si la ultima reproduccion "online" tuvo que caer a la voz generica
    // de Google (StreamElements saturado). La UI lo avisa.
    let _ttsUsandoGoogle = false;
    // Generacion de reproduccion: cada _ttsDetener() la incrementa, y los
    // callbacks async abortan si su generacion ya no es la actual. Evita que
    // un audio viejo (p. ej. una descarga lenta) suene encima del nuevo.
    let _ttsGen = 0;
    // Cache de buffers decodificados por URL: repetir la misma frase suena
    // al instante (sin volver a descargar ni decodificar).
    const _ttsCache = new Map();
    // Resuelve un constructor del navegador prefiriendo el realm de la
    // pagina (necesario con el sandbox de Tampermonkey) y cayendo al global
    // del script si PAGE no lo expone.
    function pageCtor(nombre) {
        try { if (PAGE && typeof PAGE[nombre] === 'function') return PAGE[nombre]; } catch (_) { /* noop */ }
        try { if (typeof window !== 'undefined' && typeof window[nombre] === 'function') return window[nombre]; } catch (_) { /* noop */ }
        try { if (typeof globalThis !== 'undefined' && typeof globalThis[nombre] === 'function') return globalThis[nombre]; } catch (_) { /* noop */ }
        return null;
    }
    function _ttsVolumen() {
        return Math.min(1, Math.max(0, Number(APP.config.vozVolumen == null ? 1 : APP.config.vozVolumen)));
    }
    function _ttsDetener() {
        _ttsGen++;
        _ttsSeq = [];
        if (_ttsBufSrc) { try { _ttsBufSrc.onended = null; _ttsBufSrc.stop(); } catch (_) { /* noop */ } _ttsBufSrc = null; }
        if (_ttsAudioEl) { try { _ttsAudioEl.onended = null; _ttsAudioEl.pause(); } catch (_) { /* noop */ } _ttsAudioEl = null; }
        try { if (PAGE.speechSynthesis) PAGE.speechSynthesis.cancel(); } catch (_) { /* noop */ }
    }
    // Trae los bytes de una URL de audio por GM_xmlhttpRequest (salta CORS y
    // la CSP de la pagina, que suele bloquear media-src/connect-src externo).
    // Reintenta ante 401/403/429/5xx (StreamElements se satura y luego se
    // recupera). Devuelve Promise<ArrayBuffer|null>, o null si no hay GM.
    function _ttsBytesViaGM(url, reintentos) {
        const gm = gmXhr();
        if (!gm) return null;
        const max = reintentos == null ? 2 : reintentos;
        const intento = (n) => new Promise((resolve) => {
            let hecho = false;
            const fin = (v) => { if (!hecho) { hecho = true; resolve(v); } };
            try {
                gm({
                    method: 'GET', url: url, responseType: 'arraybuffer', timeout: 15000,
                    onload: (r) => {
                        if (r.status >= 200 && r.status < 300 && r.response) { fin(r.response); return; }
                        const recuperable = (r.status === 401 || r.status === 403 || r.status === 429 || r.status >= 500);
                        if (recuperable && n < max) {
                            _ttsLastErr = 'TTS HTTP ' + r.status + ' (reintentando)';
                            setTimeout(() => { intento(n + 1).then(fin); }, 800 + n * 700);
                        } else { _ttsLastErr = 'TTS HTTP ' + r.status; fin(null); }
                    },
                    onerror: () => {
                        if (n < max) setTimeout(() => { intento(n + 1).then(fin); }, 800 + n * 700);
                        else { _ttsLastErr = 'TTS fallo de red'; fin(null); }
                    },
                    ontimeout: () => { _ttsLastErr = 'TTS timeout'; fin(null); }
                });
            } catch (e) { _ttsLastErr = 'TTS: ' + (e && e.message || e); fin(null); }
        });
        return intento(0);
    }
    // Reproduce un <audio> desde una URL (blob o remota). Devuelve true si
    // pudo lanzar el play().
    function _ttsPlayUrl(src, onEnd, onError) {
        const A = pageCtor('Audio');
        if (!A) { _ttsLastErr = 'sin Audio'; if (onError) onError(); return false; }
        let a;
        try { a = new A(src); } catch (e) { _ttsLastErr = 'Audio: ' + (e && e.message || e); if (onError) onError(); return false; }
        a.volume = _ttsVolumen();
        _ttsAudioEl = a;
        if (onEnd) a.onended = onEnd;
        a.onerror = () => {
            const me = a.error;
            _ttsLastErr = me ? ('media ' + me.code) : 'error de audio';
            if (onError) onError();
        };
        const p = a.play();
        if (p && p.catch) p.catch((e) => { _ttsLastErr = 'play: ' + (e && e.message || e); if (onError) onError(); });
        return true;
    }
    // Reproduce un AudioBuffer por Web Audio.
    function _ttsPlayBuffer(buf, onEnd, onError) {
        const ctx = audioCtx();
        if (!ctx) { _ttsLastErr = 'sin AudioContext'; if (onError) onError(); return false; }
        if (ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (_) { /* noop */ } }
        try {
            const src = ctx.createBufferSource();
            src.buffer = buf;
            const g = ctx.createGain();
            g.gain.value = _ttsVolumen();
            src.connect(g); g.connect(ctx.destination);
            _ttsBufSrc = src;
            if (onEnd) src.onended = onEnd;
            src.start(0);
            return true;
        } catch (e) { _ttsLastErr = 'buffer: ' + (e && e.message || e); if (onError) onError(); return false; }
    }
    // Decodifica y reproduce bytes. Web Audio primero (no le afecta la CSP);
    // si no, <audio> con blob local.
    function _ttsPlayBytes(url, bytes, onEnd, onError, gen) {
        const ctx = audioCtx();
        if (ctx) {
            try {
                if (ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (_) { /* noop */ } }
                let ya = false;
                const done = (buf) => {
                    if (ya || gen !== _ttsGen) return; ya = true;
                    if (url) { _ttsCache.set(url, buf); if (_ttsCache.size > 40) _ttsCache.delete(_ttsCache.keys().next().value); }
                    _ttsPlayBuffer(buf, onEnd, onError);
                };
                const fail = () => {
                    if (ya || gen !== _ttsGen) return; ya = true;
                    _ttsLastErr = 'decode: audio no decodable';
                    _ttsPlayBlob(bytes, 'audio/mpeg', onEnd, onError);
                };
                const data = bytes && bytes.slice ? bytes.slice(0) : bytes;
                const p = ctx.decodeAudioData(data);
                if (p && p.then) p.then(done).catch(fail);
                else ctx.decodeAudioData(data, done, fail);
                return true;
            } catch (e) { _ttsLastErr = 'decode: ' + (e && e.message || e); }
        }
        return _ttsPlayBlob(bytes, 'audio/mpeg', onEnd, onError);
    }
    function _ttsPlayBlob(bytes, mime, onEnd, onError) {
        const B = pageCtor('Blob');
        const U = PAGE.URL || (typeof URL !== 'undefined' ? URL : null);
        if (!B || !U) { if (onError) onError(); return false; }
        let url;
        try { url = U.createObjectURL(new B([bytes], { type: mime || 'audio/mpeg' })); }
        catch (e) { _ttsLastErr = 'blob: ' + (e && e.message || e); if (onError) onError(); return false; }
        // Libera el object URL al terminar (o fallar) para no acumular
        // blobs en memoria durante sesiones largas.
        const liberar = () => { try { U.revokeObjectURL(url); } catch (_) { /* noop */ } };
        const fin = () => { liberar(); if (onEnd) onEnd(); };
        const err = () => { liberar(); if (onError) onError(); };
        return _ttsPlayUrl(url, fin, err);
    }
    // Reproduce una URL remota: cache -> GM+Web Audio -> blob -> directo.
    function _ttsPlay(url, onEnd, onError) {
        _ttsDetener();
        const gen = _ttsGen;
        const cache = _ttsCache.get(url);
        if (cache) { _ttsPlayBuffer(cache, onEnd, onError); return true; }
        const prom = _ttsBytesViaGM(url);
        if (prom) {
            prom.then((bytes) => {
                if (gen !== _ttsGen) return;
                if (bytes) _ttsPlayBytes(url, bytes, onEnd, onError, gen);
                else if (!_ttsPlayUrl(url, onEnd, onError) && onError) onError();
            });
            return true;
        }
        return _ttsPlayUrl(url, onEnd, onError);
    }
    // Encadena varios audios (Google Translate parte el texto).
    function _ttsPlaySeq(urls) {
        _ttsDetener();
        const gen = _ttsGen;
        _ttsSeq = urls.slice();
        const next = () => {
            if (gen !== _ttsGen || !_ttsSeq.length) return;
            const url = _ttsSeq.shift();
            const avanzar = () => { if (gen === _ttsGen) setTimeout(next, 10); };
            const cache = _ttsCache.get(url);
            if (cache) { _ttsPlayBuffer(cache, avanzar, avanzar); return; }
            const prom = _ttsBytesViaGM(url);
            if (prom) prom.then((bytes) => { if (gen === _ttsGen) { if (bytes) _ttsPlayBytes(url, bytes, avanzar, avanzar, gen); else _ttsPlayUrl(url, avanzar, avanzar); } });
            else _ttsPlayUrl(url, avanzar, avanzar);
        };
        next();
        return true;
    }
    // Parte un texto en trozos <= n (Google Translate tiene limite ~200).
    function _partirTexto(text, n) {
        const out = [];
        const palabras = String(text || '').split(/\s+/);
        let cur = '';
        palabras.forEach((p) => {
            if ((cur + ' ' + p).trim().length > n && cur) { out.push(cur.trim()); cur = p; }
            else cur = (cur ? cur + ' ' : '') + p;
        });
        if (cur.trim()) out.push(cur.trim());
        return out.length ? out : [String(text || '').slice(0, n)];
    }
    function speak(text) {
        const txt = String(text || '').trim();
        if (!APP.config.voice || !txt) return false;
        _ttsLastErr = '';
        _ttsUsandoGoogle = false;
        // Corta cualquier reproduccion previa (evita solapamientos).
        _ttsDetener();
        const motor = APP.config.vozMotor || 'online';
        if (motor === 'google') return speakGoogle(txt);
        if (motor === 'web') {
            // Si el navegador no tiene Web Speech API o no hay voces, cae a
            // online. NO hay watchdog (esperar causaba eco y retardo).
            if (speakWeb(txt)) return true;
            _ttsLastErr = '';
            return speakOnline(txt);
        }
        return speakOnline(txt);
    }
    // Devuelve true si pudo lanzar la sintesis de voz del navegador. La
    // decision de usar web u online es SINCRONA (voces disponibles o no),
    // nunca "espero 1 s a ver": asi no hay solapamiento ni retardo.
    function speakWeb(text) {
        const synth = PAGE.speechSynthesis;
        const Utter = pageCtor('SpeechSynthesisUtterance');
        if (!synth || !Utter) { _ttsLastErr = 'sin Web Speech API'; return false; }
        const voces = synth.getVoices() || [];
        if (!voces.length) { _ttsLastErr = 'sin voces del sistema'; return false; }
        try {
            _ttsDetener();
            // SpeechSynthesisUtterance del realm de la pagina (con el sandbox
            // de Tampermonkey, uno del realm del script puede no pronunciarse).
            const u = new Utter(text);
            const lang = APP.config.voiceLang || 'es-MX';
            u.lang = lang;
            u.rate = 1.05; u.pitch = 1.0;
            u.volume = _ttsVolumen();
            // Solo voces en espanol.
            const esVoces = voces.filter((v) => String(v.lang || '').toLowerCase().indexOf('es') === 0);
            const vozPorNombre = APP.config.voiceVoice && esVoces.find((v) => v.name === APP.config.voiceVoice);
            const voz = vozPorNombre
                || esVoces.find((v) => String(v.lang || '').toLowerCase().replace('_', '-') === lang.toLowerCase())
                || esVoces[0];
            if (voz) u.voice = voz;
            u.onerror = () => { _ttsLastErr = 'error de sintesis'; };
            synth.speak(u);
            return true;
        } catch (e) { _ttsLastErr = 'speak: ' + (e && e.message || e); return false; }
    }
    // Voz "online". Cadena de proveedores GRATIS y SIN API KEY:
    //   1) ttsmp3.com  (POST -> URL de MP3; el mas fiable, 7 voces es)
    //   2) StreamElements (Polly; a veces se satura)
    //   3) Google Translate TTS (una sola voz)
    // La voz elegida se respeta en 1 y 2; en 3 es generica (se avisa).
    function _vozOnlineValida() {
        const pedida = APP.config.vozOnline || '';
        return TTS_ONLINE_VOCES.some((v) => v.v === pedida) ? pedida : 'Mia';
    }
    function speakOnline(text) {
        _ttsUsandoGoogle = false;
        const voz = _vozOnlineValida();
        const aGoogle = () => {
            if (APP.config.vozMotor !== 'google') { _ttsUsandoGoogle = true; speakGoogle(text); }
        };
        const aStreamElements = () => {
            const url = 'https://api.streamelements.com/kappa/v2/speech?voice='
                + encodeURIComponent(voz) + '&text=' + encodeURIComponent(text);
            _ttsPlay(url, null, aGoogle);
        };
        return speakTtsmp3(text, voz, aStreamElements);
    }
    // ttsmp3.com: POST al formulario publico y obtiene la URL del MP3.
    // Gratis, sin key. Si falla, llama a onFail (siguiente proveedor).
    function speakTtsmp3(text, voz, onFail) {
        const gm = gmXhr();
        if (!gm) { if (onFail) onFail(); return false; }
        const gen = _ttsGen;
        const cuerpo = 'msg=' + encodeURIComponent(text) + '&lang=' + encodeURIComponent(voz) + '&source=ttsmp3';
        try {
            gm({
                method: 'POST',
                url: 'https://ttsmp3.com/makemp3_new.php',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                data: cuerpo,
                timeout: 15000,
                onload: (r) => {
                    if (gen !== _ttsGen) return;
                    let j = null;
                    try { j = JSON.parse(r.responseText || '{}'); } catch (_) { /* noop */ }
                    if (r.status >= 200 && r.status < 300 && j && j.URL) {
                        _ttsPlay(j.URL, null, onFail); // baja el MP3 (GM) y lo reproduce
                    } else {
                        _ttsLastErr = 'ttsmp3 HTTP ' + r.status;
                        if (onFail) onFail();
                    }
                },
                onerror: () => { if (gen === _ttsGen) { _ttsLastErr = 'ttsmp3 fallo de red'; if (onFail) onFail(); } },
                ontimeout: () => { if (gen === _ttsGen) { _ttsLastErr = 'ttsmp3 timeout'; if (onFail) onFail(); } }
            });
        } catch (e) { _ttsLastErr = 'ttsmp3: ' + (e && e.message || e); if (onFail) onFail(); }
        return true;
    }
    // Google Translate TTS. Se reproduce via <audio> (no requiere CORS).
    function speakGoogle(text) {
        try {
            const lang = APP.config.voiceLang || 'es-MX';
            const tl = String(lang).split('-')[0].toLowerCase();
            const partes = _partirTexto(text, 190);
            const urls = partes.map((p, i) =>
                'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob'
                + '&tl=' + encodeURIComponent(tl)
                + '&q=' + encodeURIComponent(p)
                + '&total=' + partes.length + '&idx=' + i + '&textlen=' + p.length);
            return _ttsPlaySeq(urls);
        } catch (e) { _ttsLastErr = 'google: ' + (e && e.message || e); return false; }
    }
    // Prueba de voz con feedback: lee la frase con el motor/idioma/voz
// configurados y refleja en #c-voz-status que paso (para no quedarse en
// silencio sin saber por que).
    function probarVoz() {
        const setStatus = (txt, ok) => {
            const el = byId('c-voz-status');
            if (el) { el.textContent = txt; el.style.color = ok ? 'var(--rondo-ok-fg)' : 'var(--rondo-warn-fg)'; }
        };
        const txtEl = byId('c-voz-test-text');
        const txt = String((txtEl && txtEl.value) || DEFAULTS.vozTest || '').trim();
        if (!txt) { setStatus('Escribe una frase de prueba.', false); return; }
        unlockAudio();
        // Leemos los valores ACTUALES de los desplegables (no la config
        // guardada): asi cambiar la voz y pulsar Probar suena esa voz, sin
        // necesidad de Guardar. Los restauramos despues para no ensuciar.
        const selMotor = byId('c-voz-motor');
        const selLang = byId('c-voz-lang');
        const selVoz = byId('c-voz-voice');
        const motor = (selMotor && selMotor.value) || APP.config.vozMotor || 'online';
        const lang = (selLang && selLang.value) || APP.config.voiceLang || 'es-MX';
        const voz = selVoz ? selVoz.value : '';
        const prev = {
            vozMotor: APP.config.vozMotor, voiceLang: APP.config.voiceLang,
            vozOnline: APP.config.vozOnline, voiceVoice: APP.config.voiceVoice, voice: APP.config.voice
        };
        APP.config.vozMotor = motor;
        APP.config.voiceLang = lang;
        APP.config.voice = true; // el test suena aunque "Voz" este desactivada
        if (motor === 'online') APP.config.vozOnline = voz || (prev.vozOnline || 'Mia');
        else if (motor === 'web') APP.config.voiceVoice = voz || '';
        const ok = speak(txt);
        Object.assign(APP.config, prev);
        if (!ok) { setStatus('No se pudo reproducir: ' + (_ttsLastErr || 'desconocido'), false); return; }
        const etq = (motor === 'online' && voz) ? (voz + ' · online') : motor;
        setStatus('Reproduciendo con ' + etq + '...', true);
        setTimeout(() => {
            if (_ttsUsandoGoogle) {
                setStatus('El proveedor online no respondio: sono la voz generica de Google (por eso todas suenan igual). Reintenta en unos segundos.', false);
            } else if (_ttsLastErr) {
                setStatus('Aviso de voz: ' + _ttsLastErr + '. Si no oyes nada, usa el motor Online.', false);
            } else if (!prev.voice) {
                setStatus('Suena (' + etq + '). Ojo: "Voz" esta desactivada; activala para los avisos.', true);
            } else {
                setStatus('Listo (' + etq + '). Pulsa Guardar para dejarlo fijo.', true);
            }
        }, 4500);
    }

    // Rellena el desplegable de voces segun el motor elegido.
    function poblarVozSelect() {
        const sel = byId('c-voz-voice');
        if (!sel) return;
        const motorEl = byId('c-voz-motor');
        const motor = (motorEl && motorEl.value) || (APP.config.vozMotor || 'web');
        const langEl = byId('c-voz-lang');
        const lang = (langEl && langEl.value) || APP.config.voiceLang || 'es-MX';
        if (motor === 'online') {
            const pref = lang.slice(0, 2).toLowerCase();
            const orden = TTS_ONLINE_VOCES.slice().sort((a, b) => {
                const pa = a.l.toLowerCase().indexOf(pref) === 0 ? 0 : 1;
                const pb = b.l.toLowerCase().indexOf(pref) === 0 ? 0 : 1;
                return pa - pb;
            });
            sel.disabled = false;
            sel.innerHTML = orden.map((v) => '<option value="' + esc(v.v) + '">' + esc(v.n) + '</option>').join('');
            const actual = APP.config.vozOnline || DEFAULTS.vozOnline;
            if (orden.some((v) => v.v === actual)) sel.value = actual;
        } else if (motor === 'google') {
            sel.disabled = true;
            sel.innerHTML = '<option value="">(usa el idioma de arriba)</option>';
        } else {
            sel.disabled = false;
            const synth = PAGE.speechSynthesis;
            const todas = (synth ? synth.getVoices() : []) || [];
            // Solo voces en ESPANOL (la interfaz y los avisos son en espanol).
            const voces = todas.filter((v) => String(v.lang || '').toLowerCase().indexOf('es') === 0);
            sel.innerHTML = '<option value="">Predeterminada</option>' +
                voces.map((v) => '<option value="' + esc(v.name) + '">' + esc(v.name) + ' (' + esc(v.lang) + ')</option>').join('');
            if (APP.config.voiceVoice) sel.value = APP.config.voiceVoice;
        }
    }
    function audioCtx() {
        try {
            const Ctor = PAGE.AudioContext || PAGE.webkitAudioContext;
            if (!Ctor) return null;
            return beep._ctx || (beep._ctx = new Ctor());
        } catch (_) { return null; }
    }
    function unlockAudio() {
        const ctx = audioCtx();
        if (ctx && ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (_) { /* noop */ } }
    }


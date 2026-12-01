/* ====================== ALERTAS POR CORREO (V8.16) ======================
 * Envia las alertas de Rondo a una lista de correos usando una API gratuita.
 *
 * Dos proveedores, elegidos en Ajustes > Avisos > Correo:
 *   - Brevo (recomendado): 300 correos/dia gratis, destinatarios libres y un
 *     remitente verificado. Se configura con una API key y el correo remitente.
 *     La peticion va por GM_xmlhttpRequest, asi que no depende de CORS.
 *   - FormSubmit: sin cuenta ni API key; el primer envio pide confirmar el
 *     correo al destinatario. Util para salir del paso.
 *
 * La API key se guarda en el localStorage de ESTE navegador (igual que la de
 * IA) y solo se manda al endpoint del proveedor. No pasa por Rondo.
 *
 * El envio es inmediato al aceptar la alerta (pushAlert), con cola para no
 * solapar peticiones, reintento una vez y un tope por hora para no inundar el
 * buzon si una regla entra en bucle.
 */
/* === BEGIN: correo === */
const CORREO_SEV = Object.freeze({ bajo: 0, medio: 1, alto: 2, critico: 3 });
const CORREO_SEV_TXT = Object.freeze({ bajo: 'Baja', medio: 'Media', alto: 'Alta', critico: 'Crítica' });
const CORREO_MAX_COLA = 20;
const CORREO_MAX_DEST = 10;

function correoSevRank(v) {
    const k = String(v == null ? '' : v).toLowerCase();
    return (CORREO_SEV[k] == null) ? 2 : CORREO_SEV[k];
}
// Lista de correos separada por comas, punto y coma, espacios o saltos de
// linea. Se valida con una regla simple (no RFC completa): lo que no parezca
// un correo se descarta en silencio para no romper el envio de los demas.
function correoDestinatarios(txt) {
    const out = [];
    const vistos = {};
    String(txt == null ? '' : txt).split(/[,;\s]+/).forEach((x) => {
        const e = String(x || '').trim();
        if (!e || e.length > 160) return;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return;
        const k = e.toLowerCase();
        if (vistos[k]) return;
        vistos[k] = 1;
        if (out.length < CORREO_MAX_DEST) out.push(e);
    });
    return out;
}
// Reglas que se envian: 'combustible', 'combustible+riesgo' o 'todas'.
function correoReglaOk(regla, cfg) {
    const r = String(regla || '');
    const modo = String((cfg && cfg.reglas) || 'combustible');
    if (modo === 'todas') return true;
    if (modo === 'combustible+riesgo') {
        return r === 'combustible' || r.indexOf('riesgo') === 0 || r === 'geoAlerta';
    }
    return r === 'combustible';
}
// Una alerta se manda si el correo esta activo, la regla entra en el filtro y
// la severidad alcanza el minimo. No depende de la voz ni del modo No molestar:
// el correo es para la oficina, no para el ruido local.
function correoDebe(item, cfg) {
    const c = cfg || {};
    if (!c.on) return false;
    if (!item) return false;
    if (!correoDestinatarios(c.destinatarios).length) return false;
    if (!correoReglaOk(item.regla, c)) return false;
    return correoSevRank(item.sev) >= correoSevRank(c.sevMin == null ? 'alto' : c.sevMin);
}
function correoFecha(ts) {
    try {
        const d = new Date(Number(ts) || Date.now());
        const p2 = (x) => (x < 10 ? '0' + x : String(x));
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
            p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    } catch (_) { return ''; }
}
function correoAsunto(item, cfg) {
    const pre = String((cfg && cfg.asuntoPrefijo) || '[Rondo]').trim();
    const tit = String((item && item.titulo) || 'Alerta de flota');
    const eco = String((item && item.eco) || '').trim();
    return (pre ? pre + ' ' : '') + tit + (eco && tit.indexOf(eco) < 0 ? ' · ' + eco : '');
}
function correoMapa(item) {
    const lat = Number(item && item.lat), lon = Number(item && item.lon);
    if (!isFinite(lat) || !isFinite(lon)) return null;
    return {
        lat: lat, lon: lon,
        osm: 'https://www.openstreetmap.org/?mlat=' + lat.toFixed(5) + '&mlon=' + lon.toFixed(5) + '#map=16/' + lat.toFixed(5) + '/' + lon.toFixed(5),
        google: 'https://www.google.com/maps?q=' + lat.toFixed(5) + ',' + lon.toFixed(5)
    };
}
function correoTexto(item, cfg) {
    const i = item || {};
    const m = correoMapa(i);
    const lineas = [
        'Rondo · Alerta de flota',
        correoFecha(i.ts),
        '',
        'Titulo: ' + (i.titulo || '-'),
        'Severidad: ' + (CORREO_SEV_TXT[i.sev] || i.sev || '-'),
        'Unidad: ' + (i.eco || '-'),
        'Regla: ' + (i.regla || '-'),
        'Detalle: ' + (i.detalle || '-')
    ];
    if (i.zona) lineas.push('Zona: ' + i.zona);
    if (m) {
        lineas.push('Coordenadas: ' + m.lat.toFixed(5) + ', ' + m.lon.toFixed(5));
        lineas.push('Mapa: ' + m.osm);
        lineas.push('Google Maps: ' + m.google);
    }
    lineas.push('', 'Generado por Rondo. Correo automatico, no responder.');
    return lineas.join('\n');
}
function correoEsc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}
function correoHtml(item, cfg) {
    const i = item || {};
    const m = correoMapa(i);
    const fila = (k, v) => '<tr><td style="padding:6px 10px;color:#667;border-bottom:1px solid #e6e8ee;white-space:nowrap">' +
        correoEsc(k) + '</td><td style="padding:6px 10px;color:#1b2230;border-bottom:1px solid #e6e8ee">' + correoEsc(v || '-') + '</td></tr>';
    let h = '<div style="font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto">' +
        '<div style="background:#b30b27;color:#fff;padding:14px 18px;border-radius:8px 8px 0 0">' +
        '<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">Rondo · Alerta de flota</div>' +
        '<div style="font-size:20px;font-weight:700;margin-top:4px">' + correoEsc(i.titulo || 'Alerta') + '</div>' +
        '<div style="font-size:13px;opacity:.9;margin-top:2px">' + correoEsc(correoFecha(i.ts)) + '</div></div>' +
        '<table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6e8ee;border-top:0">' +
        fila('Severidad', CORREO_SEV_TXT[i.sev] || i.sev) +
        fila('Unidad', i.eco) +
        fila('Regla', i.regla) +
        fila('Detalle', i.detalle) +
        (i.zona ? fila('Zona', i.zona) : '') +
        (m ? fila('Coordenadas', m.lat.toFixed(5) + ', ' + m.lon.toFixed(5)) : '') +
        '</table>';
    if (m) {
        h += '<div style="padding:14px 0;text-align:center">' +
            '<a href="' + correoEsc(m.osm) + '" style="display:inline-block;background:#b30b27;color:#fff;text-decoration:none;padding:9px 16px;border-radius:6px;font-size:14px;margin:0 4px">Ver en el mapa</a>' +
            '<a href="' + correoEsc(m.google) + '" style="display:inline-block;background:#eef1f6;color:#1b2230;text-decoration:none;padding:9px 16px;border-radius:6px;font-size:14px;margin:0 4px">Google Maps</a>' +
            '</div>';
    }
    h += '<div style="font-size:11px;color:#889;text-align:center;padding-top:6px">Generado por Rondo. Correo automatico, no responder.</div></div>';
    return h;
}
// Configuracion normalizada desde APP.config.correo.
function correoConfig() {
    const c = (APP.config && APP.config.correo) || {};
    return {
        on: !!c.on,
        proveedor: (c.proveedor === 'formsubmit') ? 'formsubmit' : 'brevo',
        apiKey: String(c.apiKey || '').trim(),
        remitente: String(c.remitente || '').trim(),
        nombreRemitente: String(c.nombreRemitente || 'Rondo').trim() || 'Rondo',
        destinatarios: String(c.destinatarios || ''),
        reglas: String(c.reglas || 'combustible'),
        sevMin: String(c.sevMin || 'alto'),
        maxHora: Math.max(1, Math.min(200, Number(c.maxHora) || 20)),
        asuntoPrefijo: String(c.asuntoPrefijo || '[Rondo]')
    };
}
// Payload de Brevo: una sola peticion para todos los destinatarios.
function correoPayloadBrevo(cfg, item) {
    const c = cfg || {};
    const to = correoDestinatarios(c.destinatarios).map((email) => ({ email: email }));
    return {
        url: 'https://api.brevo.com/v3/smtp/email',
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'api-key': String(c.apiKey || '')
        },
        body: {
            sender: { name: String(c.nombreRemitente || 'Rondo'), email: String(c.remitente || '') },
            to: to,
            subject: correoAsunto(item, c),
            htmlContent: correoHtml(item, c),
            textContent: correoTexto(item, c)
        }
    };
}
// Payload de FormSubmit: un envio por destinatario (su API acepta uno solo).
function correoPayloadFormSubmit(cfg, item, destinatario) {
    const c = cfg || {};
    const to = String(destinatario || '');
    return {
        url: 'https://formsubmit.co/ajax/' + encodeURIComponent(to),
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: {
            name: String(c.nombreRemitente || 'Rondo'),
            email: String(c.remitente || to),
            _subject: correoAsunto(item, c),
            message: correoTexto(item, c),
            _template: 'table',
            _captcha: 'false'
        }
    };
}
// Estado del envio: cola, marcas de los ultimos envios y ultimo error.
function correoEstado() {
    if (!APP.correo || typeof APP.correo !== 'object') {
        APP.correo = { cola: [], enviados: [], busy: false, ultimoOk: 0, ultimoError: '' };
    }
    const s = APP.correo;
    if (!Array.isArray(s.cola)) s.cola = [];
    if (!Array.isArray(s.enviados)) s.enviados = [];
    if (typeof s.busy !== 'boolean') s.busy = false;
    if (typeof s.ultimoError !== 'string') s.ultimoError = '';
    return s;
}
function correoRecortaError(res) {
    const t = String((res && res.texto) || '').replace(/\s+/g, ' ').trim();
    return t ? t.slice(0, 220) : ((res && res.status) ? ('HTTP ' + res.status) : 'sin respuesta');
}
// Envia UNA alerta con el proveedor configurado. Devuelve {ok, status, error}.
async function correoEnvia(item, cfg) {
    const c = cfg || correoConfig();
    const dest = correoDestinatarios(c.destinatarios);
    if (!dest.length) return { ok: false, status: 0, error: 'sin destinatarios validos' };
    if (c.proveedor === 'brevo') {
        if (!c.apiKey) return { ok: false, status: 0, error: 'falta la API key de Brevo' };
        if (!c.remitente) return { ok: false, status: 0, error: 'falta el remitente verificado en Brevo' };
        const p = correoPayloadBrevo(c, item);
        const res = await httpRequest({
            url: p.url, method: 'POST', headers: p.headers,
            body: JSON.stringify(p.body), timeoutMs: 20000
        });
        return { ok: !!(res && res.ok), status: (res && res.status) || 0, error: (res && res.ok) ? '' : correoRecortaError(res) };
    }
    // FormSubmit: una peticion por correo; si una falla, se informa la primera.
    let error = '';
    let status = 0;
    for (const to of dest) {
        const p = correoPayloadFormSubmit(c, item, to);
        const res = await httpRequest({
            url: p.url, method: 'POST', headers: p.headers,
            body: JSON.stringify(p.body), timeoutMs: 20000
        });
        if (!res || !res.ok) {
            status = (res && res.status) || 0;
            error = correoRecortaError(res);
            break;
        }
        status = (res && res.status) || 0;
    }
    return { ok: !error, status: status, error: error };
}
// Procesa la cola de una en una. Un fallo no bloquea el resto.
async function correoProcesa() {
    const st = correoEstado();
    if (st.busy) return;
    st.busy = true;
    try {
        while (st.cola.length) {
            const t = st.cola.shift();
            let res = null;
            try { res = await correoEnvia(t.item, t.cfg); } catch (e) { res = { ok: false, error: (e && e.message) || 'error de red' }; }
            if (res && res.ok) { st.ultimoOk = Date.now(); st.ultimoError = ''; }
            else {
                // Un reintento inmediato: la mayoria de fallos son de red.
                try { res = await correoEnvia(t.item, t.cfg); } catch (e) { res = { ok: false, error: (e && e.message) || 'error de red' }; }
                if (res && res.ok) { st.ultimoOk = Date.now(); st.ultimoError = ''; }
                else { st.ultimoError = (res && res.error) || 'no se pudo enviar'; }
            }
        }
    } finally {
        st.busy = false;
    }
}
// Punto de entrada desde pushAlert. Filtra, cuenta el tope por hora y encola.
function correoAlerta(item) {
    let cfg = null;
    try { cfg = correoConfig(); } catch (_) { return false; }
    if (!correoDebe(item, cfg)) return false;
    const st = correoEstado();
    const ahora = Date.now();
    st.enviados = st.enviados.filter((t) => ahora - t < 3600000);
    if (st.enviados.length >= cfg.maxHora) {
        st.ultimoError = 'tope de ' + cfg.maxHora + ' correos por hora';
        return false;
    }
    st.enviados.push(ahora);
    st.cola.push({ item: item, cfg: cfg });
    if (st.cola.length > CORREO_MAX_COLA) st.cola.shift();
    correoProcesa();
    return true;
}
// Envio de prueba con la configuracion que llega (la del formulario, aunque no
// se haya guardado). No cuenta para el tope por hora.
async function correoPrueba(cfg) {
    const c = cfg || correoConfig();
    const item = {
        regla: 'prueba', sev: 'alto', ts: Date.now(),
        titulo: 'Prueba de correo de Rondo',
        eco: '', detalle: 'Si recibes este correo, las alertas por correo estan configuradas correctamente.',
        lat: null, lon: null, zona: ''
    };
    return await correoEnvia(item, c);
}
/* === END: correo === */

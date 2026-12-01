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
function correoFechaHora(t) {
    try {
        const d = new Date((Number(t) || 0) * 1000);
        const p2 = (x) => (x < 10 ? '0' + x : String(x));
        const fecha = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
        const hora = p2(d.getHours()) + ':' + p2(d.getMinutes());
        return { fecha: fecha, hora: hora, texto: fecha + ' ' + hora };
    } catch (_) { return { fecha: '-', hora: '-', texto: '-' }; }
}
function correoHoraEtiqueta(t) {
    try {
        const d = new Date((Number(t) || 0) * 1000);
        const p2 = (x) => (x < 10 ? '0' + x : String(x));
        return p2(d.getHours()) + ':' + p2(d.getMinutes());
    } catch (_) { return ''; }
}
// Campos que pide el correo: vehiculo, fecha, hora, incidencia, datos y chofer.
// Si llega el detalle de la incidencia (62 lo recibe del vivo o del informe) se
// usa; si no, se cae al texto del aviso.
function correoCampos(item, inc) {
    const i = item || {};
    const x = inc || null;
    const ts = (x && x.t != null) ? x.t : (i.ts ? i.ts / 1000 : 0);
    const fh = correoFechaHora(ts);
    let ver = '';
    if (x && x.veredicto) {
        ver = (typeof rxFuelVeredictoTxt === 'function') ? rxFuelVeredictoTxt(x.veredicto) : String(x.veredicto);
    }
    if (!ver) ver = i.titulo || 'Alerta de flota';
    let datos = '';
    if (x && typeof rxFuelIncidenciaDatos === 'function') {
        try { datos = rxFuelIncidenciaDatos(x); } catch (_) { datos = ''; }
    }
    if (!datos) datos = i.detalle || '';
    let chofer = (x && x.chofer) ? x.chofer : '';
    let fuente = (x && x.choferFuente) ? x.choferFuente : '';
    if (!chofer && typeof rxChoferDe === 'function') {
        try {
            const c = rxChoferDe(i.eco, ts);
            if (c && c.nombre) { chofer = c.nombre; fuente = c.fuente; }
        } catch (_) { /* noop */ }
    }
    const lat = (x && x.lat != null) ? x.lat : i.lat;
    const lon = (x && x.lon != null) ? x.lon : i.lon;
    return {
        vehiculo: (x && x.eco) || i.eco || '-',
        fecha: fh.fecha, hora: fh.hora,
        incidencia: ver, datos: datos,
        chofer: chofer || 'Sin chofer registrado', choferFuente: fuente,
        zona: (x && (x.zona || x.ubi)) || i.zona || '',
        lat: (lat != null && isFinite(Number(lat))) ? Number(lat) : null,
        lon: (lon != null && isFinite(Number(lon))) ? Number(lon) : null,
        fuente: (x && x.fuente) || ''
    };
}
// Grafica del correo como imagen (QuickChart, gratis y sin clave): los clientes
// de correo no dibujan SVG. La franja roja marca el escalon.
function correoChartURL(inc) {
    const s = ((inc && inc.serie) || []).filter((p) => p && isFinite(Number(p.n)));
    if (s.length < 2) return '';
    const labels = s.map((p) => correoHoraEtiqueta(p.t));
    const data = s.map((p) => Math.round(Number(p.n) * 10) / 10);
    let i0 = 0, i1 = labels.length - 1;
    const cerca = (t) => {
        let best = Infinity, idx = 0;
        s.forEach((p, i) => { const d = Math.abs(p.t - t); if (d < best) { best = d; idx = i; } });
        return idx;
    };
    if (inc.t != null) i0 = cerca(inc.t);
    if (inc.t1 != null) i1 = Math.max(i0, cerca(inc.t1));
    const cfg = {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Nivel (L)', data: data, borderColor: '#1f4e79',
                backgroundColor: 'rgba(31,78,121,.08)', fill: true,
                pointRadius: 0, borderWidth: 2, tension: 0.15
            }]
        },
        options: {
            legend: { display: false },
            plugins: {
                title: { display: true, text: 'Nivel de combustible (L): antes / durante / despues', font: { size: 12 } },
                annotation: {
                    annotations: {
                        perdida: { type: 'box', xMin: i0, xMax: i1, backgroundColor: 'rgba(179,11,39,.12)', borderColor: 'rgba(179,11,39,.55)', borderWidth: 1 },
                        inicio: { type: 'line', scaleID: 'x', value: i0, borderColor: '#b30b27', borderWidth: 1.5, borderDash: [5, 3] }
                    }
                }
            },
            scales: {
                y: { ticks: { font: { size: 9 } } },
                x: { ticks: { autoSkip: true, maxTicksLimit: 6, font: { size: 9 } } }
            }
        }
    };
    return 'https://quickchart.io/chart?w=640&h=240&bkg=white&c=' + encodeURIComponent(JSON.stringify(cfg));
}
function correoMapaURL(inc) {
    try {
        if (inc && typeof rxFuelMapaURL === 'function') return rxFuelMapaURL(inc, 600, 280);
    } catch (_) { /* noop */ }
    return '';
}
function correoTexto(item, cfg, inc) {
    const c = correoCampos(item, inc);
    const lineas = [
        'Rondo \u00b7 Alerta de flota',
        c.fecha + ' ' + c.hora,
        '',
        'Vehiculo: ' + c.vehiculo,
        'Fecha: ' + c.fecha,
        'Hora: ' + c.hora,
        'Incidencia: ' + c.incidencia,
        'Datos de la incidencia: ' + c.datos,
        'Chofer: ' + c.chofer +
            (c.choferFuente === 'local' ? ' (registro local)' : (c.choferFuente === 'wialon' ? ' (Wialon, actual)' : ''))
    ];
    if (c.zona) lineas.push('Zona: ' + c.zona);
    if (c.lat != null && c.lon != null) {
        lineas.push('Coordenadas: ' + c.lat.toFixed(5) + ', ' + c.lon.toFixed(5));
        lineas.push('Mapa: https://www.openstreetmap.org/?mlat=' + c.lat.toFixed(5) + '&mlon=' + c.lon.toFixed(5) + '#map=16/' + c.lat.toFixed(5) + '/' + c.lon.toFixed(5));
    }
    const ch = correoChartURL(inc);
    const mp = correoMapaURL(inc);
    if (ch) lineas.push('', 'Grafica: ' + ch);
    if (mp) lineas.push('Mapa: ' + mp);
    lineas.push('', 'Generado por Rondo. Correo automatico, no responder.');
    return lineas.join('\n');
}
// Escapa valores para el HTML del correo (incluye comillas para atributos).
function correoEsc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}
function correoHtml(item, cfg, inc) {
    const c = correoCampos(item, inc);
    const ch = correoChartURL(inc);
    const mp = correoMapaURL(inc);
    const fila = (k, v) => '<tr><td style="padding:6px 10px;color:#667;border-bottom:1px solid #e6e8ee;white-space:nowrap;vertical-align:top">' +
        correoEsc(k) + '</td><td style="padding:6px 10px;color:#1b2230;border-bottom:1px solid #e6e8ee">' + correoEsc(v || '-') + '</td></tr>';
    const nota = (c.choferFuente === 'local') ? ' (registro local)' : ((c.choferFuente === 'wialon') ? ' (Wialon, actual)' : '');
    let h = '<div style="font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:680px;margin:0 auto">' +
        '<div style="background:#b30b27;color:#fff;padding:14px 18px;border-radius:8px 8px 0 0">' +
        '<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">Rondo \u00b7 Alerta de flota</div>' +
        '<div style="font-size:20px;font-weight:700;margin-top:4px">' + correoEsc(c.incidencia) + '</div>' +
        '<div style="font-size:13px;opacity:.9;margin-top:2px">' + correoEsc(c.vehiculo + ' \u00b7 ' + c.fecha + ' ' + c.hora) + '</div></div>' +
        '<table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6e8ee;border-top:0">' +
        fila('Vehiculo', c.vehiculo) +
        fila('Fecha', c.fecha) +
        fila('Hora', c.hora) +
        fila('Incidencia', c.incidencia) +
        fila('Datos de la incidencia', c.datos) +
        fila('Chofer', c.chofer + nota) +
        (c.zona ? fila('Zona', c.zona) : '') +
        (c.lat != null && c.lon != null ? fila('Coordenadas', c.lat.toFixed(5) + ', ' + c.lon.toFixed(5)) : '') +
        '</table>';
    if (ch) {
        h += '<div style="padding:14px 0 4px">' +
            '<div style="font-size:12px;font-weight:700;color:#3b4655;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px">Nivel de combustible: antes, durante y despues</div>' +
            '<img src="' + correoEsc(ch) + '" alt="Grafica del nivel de combustible antes, durante y despues" style="width:100%;max-width:640px;border:1px solid #e6e8ee;border-radius:6px;background:#fff">' +
            '</div>';
    }
    if (mp) {
        h += '<div style="padding:8px 0 4px">' +
            '<div style="font-size:12px;font-weight:700;color:#3b4655;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px">Mapa de la incidencia</div>' +
            '<img src="' + correoEsc(mp) + '" alt="Mapa de la incidencia" style="width:100%;max-width:600px;border:1px solid #e6e8ee;border-radius:6px;background:#fff">' +
            '</div>';
    }
    if (c.lat != null && c.lon != null) {
        const osm = 'https://www.openstreetmap.org/?mlat=' + c.lat.toFixed(5) + '&mlon=' + c.lon.toFixed(5) + '#map=16/' + c.lat.toFixed(5) + '/' + c.lon.toFixed(5);
        const gm = 'https://www.google.com/maps?q=' + c.lat.toFixed(5) + ',' + c.lon.toFixed(5);
        h += '<div style="padding:12px 0;text-align:center">' +
            '<a href="' + correoEsc(osm) + '" style="display:inline-block;background:#b30b27;color:#fff;text-decoration:none;padding:9px 16px;border-radius:6px;font-size:14px;margin:0 4px">Ver en OpenStreetMap</a>' +
            '<a href="' + correoEsc(gm) + '" style="display:inline-block;background:#eef1f6;color:#1b2230;text-decoration:none;padding:9px 16px;border-radius:6px;font-size:14px;margin:0 4px">Google Maps</a>' +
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
function correoPayloadBrevo(cfg, item, inc) {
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
            htmlContent: correoHtml(item, c, inc),
            textContent: correoTexto(item, c, inc)
        }
    };
}
function correoPayloadFormSubmit(cfg, item, destinatario, inc) {
    const c = cfg || {};
    const to = String(destinatario || '');
    return {
        url: 'https://formsubmit.co/ajax/' + encodeURIComponent(to),
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: {
            name: String(c.nombreRemitente || 'Rondo'),
            email: String(c.remitente || to),
            _subject: correoAsunto(item, c),
            message: correoTexto(item, c, inc),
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
async function correoEnvia(item, cfg, inc) {
    const c = cfg || correoConfig();
    const dest = correoDestinatarios(c.destinatarios);
    if (!dest.length) return { ok: false, status: 0, error: 'sin destinatarios validos' };
    if (c.proveedor === 'brevo') {
        if (!c.apiKey) return { ok: false, status: 0, error: 'falta la API key de Brevo' };
        if (!c.remitente) return { ok: false, status: 0, error: 'falta el remitente verificado en Brevo' };
        const p = correoPayloadBrevo(c, item, inc);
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
        const p = correoPayloadFormSubmit(c, item, to, inc);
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
            try { res = await correoEnvia(t.item, t.cfg, t.incidencia); } catch (e) { res = { ok: false, error: (e && e.message) || 'error de red' }; }
            if (res && res.ok) { st.ultimoOk = Date.now(); st.ultimoError = ''; }
            else {
                // Un reintento inmediato: la mayoria de fallos son de red.
                try { res = await correoEnvia(t.item, t.cfg, t.incidencia); } catch (e) { res = { ok: false, error: (e && e.message) || 'error de red' }; }
                if (res && res.ok) { st.ultimoOk = Date.now(); st.ultimoError = ''; }
                else { st.ultimoError = (res && res.error) || 'no se pudo enviar'; }
            }
        }
    } finally {
        st.busy = false;
    }
}
// Punto de entrada desde pushAlert. Filtra, cuenta el tope por hora y encola.
function correoAlerta(item, incidencia) {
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
    st.cola.push({ item: item, incidencia: incidencia || null, cfg: cfg });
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

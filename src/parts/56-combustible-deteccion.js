/* ====================== COMBUSTIBLE: DETECCION PROPIA (V8.3) ======================
 * v8.3: algoritmo PROPIO de deteccion de robo/perdida de combustible. Mejora el
 * detector simple de 55 (rxFuelDetecta, "referencia + anti-rebote") con:
 *   - limpieza de la serie con mediana movil 3 y banda de ruido adaptativa (MAD);
 *   - deteccion de mesetas inicial y final (una caida solo cuenta si sale de una
 *     base firme y termina en un nivel firme);
 *   - features por caida (delta, duracion, ritmo, velocidad, motor, estabilidad
 *     de la meseta posterior, banda previa, cercania a un llenado, plausibilidad
 *     por capacidad, entorno de geocerca y recurrencia del punto);
 *   - cruce con las unidades carnada (sensor integro) detenidas en el mismo punto
 *     y tramo horario, reutilizando la triangulacion existente (haversine);
 *   - un VEREDICTO razonado (descarga_no_autorizada | llenado_contiguo |
 *     error_sensor | fuga | ruido) y un puntaje de sospecha 0-9 con los mismos
 *     componentes del informe (entorno 0-2, recurrencia 0-2, volumen 0-3 y
 *     convergencia 0-2).
 *
 * Por que: el detector anterior marcaba como perdida cualquier caida >= 10 L con
 * la unidad parada, y eso produce falsos positivos por picos/escalones del
 * sensor, por salpicaduras (el nivel rebota en segundos) y por llenados
 * contiguos. Aqui se descartan esos casos con evidencia y se deja el robo
 * "firme" solo cuando no hay ninguna salvedad.
 *
 * Todas las funciones son PURAS: sin red, sin DOM y sin estado. No cambian el
 * comportamiento por defecto (se activan con APP.config.combustible.on); sirven
 * al informe de combustible y a su suite (tests/combustible.test.js).
 */
/* === BEGIN: combustible === */
// Veredictos posibles: un evento SIEMPRE cae en uno de estos cinco.
const COMB_VEREDICTOS = ['descarga_no_autorizada', 'llenado_contiguo', 'error_sensor', 'fuga', 'ruido'];
// Tunables por defecto (espejo de APP.config.combustible).
const COMB_DEF = Object.freeze({
    litrosMin: 3,
    ventanaMin: 2,
    ritmoMax: 60,
    radioM: 30,
    reversionMin: 5,
    llenadoMin: 30,
    fugaRitmo: 2,
    fugaMinSeg: 1800,
    capacidadL: 400,
    bandaMin: 0.5,
    bandaK: 3,
    convVentanaMin: 0
});
const COMB_UMBRAL = Object.freeze({ alta: 5, media: 3 });
const COMB_TXT = Object.freeze({
    descarga_no_autorizada: 'Descarga no autorizada',
    llenado_contiguo: 'Llenado contiguo',
    error_sensor: 'Error de sensor',
    fuga: 'Fuga',
    ruido: 'Ruido'
});
const COMB_CSV_COLS = ['veredicto', 'firme', 'candidato', 'delta', 'durSeg', 'ritmo',
    'entorno', 'recurrencia', 'carnada', 'puntaje', 'nivel', 'lat', 'lon', 'geocerca',
    'salvedades', 'evidencia'];
function combNum(v, def) {
    const n = Number(String(v == null ? '' : v).replace(',', '.'));
    return isFinite(n) ? n : (def === undefined ? 0 : def);
}
function combNumOrNull(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'object') {
        if (v.v != null) return combNumOrNull(v.v);
        if (v.n != null) return combNumOrNull(v.n);
        return null;
    }
    const n = Number(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
}
function combFmt(v) {
    const n = combNumOrNull(v);
    if (n == null) return '-';
    return String(Math.round(n * 100) / 100);
}
function combOpts(opts) {
    const o = opts || {};
    const out = {};
    Object.keys(COMB_DEF).forEach((k) => { out[k] = (o[k] == null) ? COMB_DEF[k] : combNum(o[k], COMB_DEF[k]); });
    return out;
}
function combMediana(valores) {
    const a = (valores || []).map((v) => combNumOrNull(v)).filter((v) => v != null).sort((x, y) => x - y);
    const n = a.length;
    if (!n) return null;
    const m = Math.floor(n / 2);
    return (n % 2) ? a[m] : (a[m - 1] + a[m]) / 2;
}
// Mediana movil de ventana 3: quita el pico de UN SOLO dato (el ruido tipico del
// sensor de nivel) sin desplazar la rampa de una caida real.
function combMedianaMovil3(serie) {
    const a = (serie || []).map((v) => combNumOrNull(v));
    const out = [];
    for (let i = 0; i < a.length; i++) {
        const win = [];
        for (let j = Math.max(0, i - 1); j <= Math.min(a.length - 1, i + 1); j++) if (a[j] != null) win.push(a[j]);
        out.push(win.length ? combMediana(win) : null);
    }
    return out;
}
// Desviacion absoluta mediana (MAD): robusta ante valores extremos, a diferencia
// de la desviacion estandar. sigma = 1.4826 * MAD es su equivalente gaussiano.
function combMAD(valores) {
    const a = (valores || []).map((v) => combNumOrNull(v)).filter((v) => v != null);
    const med = combMediana(a);
    if (med == null) return { mediana: null, mad: 0, sigma: 0, n: 0 };
    const mad = combMediana(a.map((v) => Math.abs(v - med))) || 0;
    return { mediana: med, mad: mad, sigma: mad * 1.4826, n: a.length };
}
// Banda de ruido adaptativa: centro +- bandaK sigmas (con un minimo). Todo lo que
// quepa dentro de la banda no es una caida, es fluctuacion del sensor.
function combBandaRuido(valores, opts) {
    const o = combOpts(opts);
    const m = combMAD(valores);
    const banda = Math.max(o.bandaMin, o.bandaK * (m.sigma || 0));
    return { centro: (m.mediana == null ? 0 : m.mediana), mad: m.mad, sigma: m.sigma, banda: banda, n: m.n };
}
// Meseta inicial o final: tramo contiguo y estable (dentro de la banda) desde un
// extremo de la serie. Sirve para saber si la caida arranca de una base firme.
function combMeseta(serie, banda, desdeFin) {
    const n = serie.length;
    if (!n) return { desde: 0, hasta: 0, n: 0, nivel: null };
    const b = Math.max(0.001, combNum(banda, 0.5));
    if (!desdeFin) {
        const base = serie[0].nivel;
        let fin = 0;
        for (let i = 0; i < n; i++) { if (Math.abs(serie[i].nivel - base) <= b) fin = i; else break; }
        return { desde: 0, hasta: fin, n: fin + 1, nivel: base };
    }
    const base = serie[n - 1].nivel;
    let ini = n - 1;
    for (let i = n - 1; i >= 0; i--) { if (Math.abs(serie[i].nivel - base) <= b) ini = i; else break; }
    return { desde: ini, hasta: n - 1, n: n - ini, nivel: base };
}
// Limpia y normaliza una serie de nivel y calcula su banda de ruido y sus
// mesetas. La mediana movil va sobre el nivel, no sobre el tiempo.
function combLimpiaSerie(muestras, opts) {
    const o = combOpts(opts);
    // El nivel puede llegar con el nombre del sensor (fuel), como `nivel` o como
    // `value`: se aceptan los tres nombres para no atar el algoritmo a una sola
    // fuente. combNumOrNull ya resuelve los objetos {v:...} de la API.
    const crudo = (m) => combNumOrNull(m.fuel != null ? m.fuel : (m.nivel != null ? m.nivel : m.value));
    const arr = (muestras || [])
        .filter((m) => m && crudo(m) != null && isFinite(Number(m.t)))
        .map((m) => ({
            t: Number(m.t), fuel: crudo(m),
            lat: (m.lat == null ? null : combNum(m.lat)), lon: (m.lon == null ? null : combNum(m.lon)),
            s: (m.s == null ? 0 : combNum(m.s)),
            motor: (m.motor === true || m.motor === false) ? m.motor : null
        }))
        .sort((a, b) => a.t - b.t);
    const nivel = combMedianaMovil3(arr.map((m) => m.fuel));
    const banda = combBandaRuido(nivel, o);
    const serie = arr.map((m, i) => ({
        t: m.t, fuel: m.fuel, nivel: (nivel[i] == null ? m.fuel : nivel[i]),
        lat: m.lat, lon: m.lon, s: m.s, motor: m.motor
    }));
    return {
        serie: serie, banda: banda,
        mesetaIni: combMeseta(serie, banda.banda, false),
        mesetaFin: combMeseta(serie, banda.banda, true)
    };
}
// Si el nivel vuelve a su base poco despues de la caida, fue una salpicadura o
// un rebote del sensor, no una descarga. Devuelve los segundos que tardo.
function combReversion(serie, iFin, nivelIni, banda, o) {
    const lim = combNum(o.reversionMin, COMB_DEF.reversionMin) * 60;
    const t0 = serie[iFin].t;
    const umbral = nivelIni - Math.max(banda, combNum(o.litrosMin, COMB_DEF.litrosMin) / 2);
    for (let j = iFin + 1; j < serie.length; j++) {
        const dt = serie[j].t - t0;
        if (dt > lim) break;
        if (serie[j].nivel >= umbral) return { seg: dt, salpicadura: true };
    }
    return { seg: null, salpicadura: false };
}
// La meseta posterior a la caida se mantiene dentro de una banda? Si rebota mas
// alla de la banda, el nivel no es fiable (salpicadura) y hay que mirarlo.
function combEstablePost(serie, iFin, banda, win) {
    const t0 = serie[iFin].t;
    const vals = [];
    for (let j = iFin; j < serie.length; j++) {
        if (serie[j].t - t0 > win) break;
        vals.push(serie[j].nivel);
    }
    if (vals.length < 2) return true;
    const mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    return (mx - mn) <= Math.max(banda * 2, 1);
}
// Caidas candidatas con "referencia + banda": se guarda el ultimo nivel estable
// y, cuando el nivel cae mas de litrosMin fuera de la banda con la unidad
// detenida, se marca la caida y la referencia pasa al nivel bajo (asi una caida
// escalonada se cuenta entera y no se solapa). Para cada caida mide las features.
function combCaidas(limpia, opts) {
    const o = combOpts(opts);
    const serie = limpia.serie;
    const banda = limpia.banda.banda;
    const out = [];
    const win = o.ventanaMin * 60;
    let ref = -1;
    for (let k = 0; k < serie.length; k++) {
        const cur = serie[k];
        if (ref < 0) { ref = k; continue; }
        const r = serie[ref];
        if (cur.s > 3 || r.s > 3) { ref = k; continue; }
        if (cur.nivel >= r.nivel - banda / 2) {
            if (cur.nivel > r.nivel + banda / 2 || (cur.t - r.t) >= win) ref = k;
            continue;
        }
        const dt = cur.t - r.t;
        if (dt <= 0) { ref = k; continue; }
        // Base efectiva de la caida. Con la unidad parada mucho tiempo, o con
        // muestreo disperso (una muestra cada 5 min), la referencia queda fuera
        // de la ventana: la caida empieza en la muestra anterior si esa sigue en
        // el nivel alto. Sin esto se perdia la descarga completa, que es el caso
        // normal (la unidad lleva media hora detenida y despues baja el nivel).
        let base = r, iBase = ref;
        if (dt > win) {
            const prev = serie[k - 1];
            if (prev && (cur.t - prev.t) > 0 && prev.nivel >= r.nivel - banda / 2) { base = prev; iBase = k - 1; }
            else { ref = k; continue; }
        }
        const delta = base.nivel - cur.nivel;
        const dtm = cur.t - base.t;
        if (dtm <= 0) { ref = k; continue; }
        if (delta < o.litrosMin) continue;
        const rev = combReversion(serie, k, base.nivel, banda, o);
        out.push({
            iIni: iBase, iFin: k, tIni: base.t, tFin: cur.t, durSeg: dtm, delta: delta,
            ritmo: (delta / dtm) * 60, velIni: base.s, velFin: cur.s,
            motorIni: base.motor, motorFin: cur.motor, nivelIni: base.nivel, nivelFin: cur.nivel,
            bandaPrev: banda, reversionSeg: rev.seg, salpicadura: rev.salpicadura,
            establePost: combEstablePost(serie, k, banda, win), lat: cur.lat, lon: cur.lon
        });
        ref = k;
    }
    return out;
}
// ── Contexto: entorno de la geocerca y convergencia ──────────────────────────
// Entorno 0-2 segun el NOMBRE de la geocerca (misma escala del informe): campo
// abierto / acotamiento / carretera vale 2 (mas expuesto), calle o poblado 1,
// patio o instalacion propia 0. Una geocerca de PRUEBA se marca aparte: no es un
// punto de operacion y no debe sostener un hallazgo firme.
function combEntorno(geocerca) {
    const n = (typeof norm === 'function')
        ? norm(geocerca)
        : String(geocerca == null ? '' : geocerca).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    if (!n) return { puntos: 1, tipo: 'desconocido' };
    if (/(TESTEO|PRUEBA|PRUEBAS|TEST\b)/.test(n)) return { puntos: 0, tipo: 'prueba' };
    if (/(GENA|RASTRO|AGENCIA|CEDI|PREDIO|PLANTA|BODEGA|CORRAL|ESTABLO|PATIO|TALLER|GRANJA|DESCARGA|SUCURSAL|BASE)/.test(n)) {
        return { puntos: 0, tipo: 'patio' };
    }
    if (/(CARRETERA|LIBRAMIENTO|AUTOPISTA|ACOTAMIENTO|CAMINO|TERRACERIA|BRECHA|KILOMETRO|MEX-\s*\d|JAL-\s*\d|MEX\s*\d|JAL\s*\d)/.test(n)) {
        return { puntos: 2, tipo: 'carretera' };
    }
    if (/(CALLE|AVENIDA|BOULEVARD|PROLONGACION|FRACC|COLONIA|EJIDO|RANCHO|COMUNIDAD|CONG|BUENAVISTA|BARRIO|CENTRO)/.test(n)) {
        return { puntos: 1, tipo: 'poblado' };
    }
    return { puntos: 1, tipo: 'rural' };
}
// Un llenado es "contiguo" si cae dentro de llenadoMin minutos de la caida: el
// nivel que "baja" ahi es el artefacto de mezclar el repostaje con la caida.
function combLlenadoCerca(tEventoSeg, tLlenadoSeg, opts) {
    const o = combOpts(opts);
    const a = combNumOrNull(tEventoSeg), b = combNumOrNull(tLlenadoSeg);
    if (a == null || b == null) return false;
    return Math.abs(b - a) <= combNum(o.llenadoMin, COMB_DEF.llenadoMin) * 60;
}
// Distancia (m) entre dos coordenadas: fallback local de la triangulacion por si
// haversine no esta disponible (p. ej. al probar el fragmento aislado).
function combDistancia(lat1, lon1, lat2, lon2) {
    const a = combNumOrNull(lat1), b = combNumOrNull(lon1), c = combNumOrNull(lat2), d = combNumOrNull(lon2);
    if (a == null || b == null || c == null || d == null) return null;
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (c - a) * rad, dLon = (d - b) * rad;
    const s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
// Convergencia con unidades carnada (sensor integro): unidades DISTINTAS que
// llegaron al mismo punto dentro de radioM (30 m por defecto) y, si se pide, en
// el mismo tramo horario. Reutiliza la triangulacion existente (haversine) para
// la distancia. Devuelve las unidades, cuantas son y los litros que traian.
function combConvergencia(ev, llegadas, opts) {
    const o = combOpts(opts);
    const e = ev || {};
    const lat = combNumOrNull(e.lat), lon = combNumOrNull(e.lon), t = combNumOrNull(e.t);
    const radio = combNum(o.radioM, COMB_DEF.radioM);
    const ventana = combNum(o.convVentanaMin) * 60;
    const vistas = {};
    const unidades = [];
    let litros = 0;
    if (lat == null || lon == null) {
        return { n: 0, unidades: [], litros: 0, radioM: radio, puntos: 0 };
    }
    for (const g of (llegadas || [])) {
        if (!g) continue;
        const glat = combNumOrNull(g.lat), glon = combNumOrNull(g.lon);
        if (glat == null || glon == null) continue;
        let d = null;
        try {
            d = (typeof haversine === 'function') ? haversine(lat, lon, glat, glon) : combDistancia(lat, lon, glat, glon);
        } catch (_) {
            d = combDistancia(lat, lon, glat, glon); /* noop */
        }
        if (d == null || d > radio) continue;
        if (ventana > 0 && t != null) {
            const gt = combNumOrNull(g.t);
            if (gt != null && Math.abs(gt - t) > ventana) continue;
        }
        const u = String(g.unidad == null ? (g.eco == null ? '' : g.eco) : g.unidad).trim();
        const k = u || (glat.toFixed(5) + ',' + glon.toFixed(5));
        if (vistas[k]) continue;
        vistas[k] = 1;
        unidades.push({ unidad: u, lat: glat, lon: glon, m: Math.round(d), t: combNumOrNull(g.t) });
        litros += combNum(g.litros);
    }
    return { n: unidades.length, unidades: unidades, litros: litros, radioM: radio, puntos: combPuntosConvergencia(unidades.length) };
}
// ── Puntaje de sospecha 0-9 ──────────────────────────────────────────────────
function combPuntosVolumen(litros) {
    const l = combNum(litros);
    if (l >= 200) return 3;
    if (l >= 100) return 2;
    if (l >= 50) return 1;
    return 0;
}
function combPuntosRecurrencia(n) {
    const c = combNum(n);
    if (c >= 3) return 2;
    if (c >= 2) return 1;
    return 0;
}
function combPuntosConvergencia(n) {
    const c = combNum(n);
    if (c >= 5) return 2;
    if (c >= 3) return 1;
    return 0;
}
// Suma de los cuatro componentes (entorno 0-2, recurrencia 0-2, volumen 0-3 y
// convergencia 0-2) y su nivel. Tope 9.
function combPuntaje(componentes) {
    const c = componentes || {};
    const partes = {
        entorno: Math.min(2, Math.max(0, combNum(c.entorno))),
        recurrencia: Math.min(2, Math.max(0, combNum(c.recurrencia))),
        volumen: Math.min(3, Math.max(0, combNum(c.volumen))),
        convergencia: Math.min(2, Math.max(0, combNum(c.convergencia)))
    };
    let total = partes.entorno + partes.recurrencia + partes.volumen + partes.convergencia;
    if (total > 9) total = 9;
    const nivel = (total >= COMB_UMBRAL.alta) ? 'Alta' : ((total >= COMB_UMBRAL.media) ? 'Media' : 'Baja');
    return { puntaje: total, nivel: nivel, componentes: partes };
}
// ── Clasificacion con veredicto ──────────────────────────────────────────────
function combEvidencia(veredicto, f, base, salvedades) {
    const p = [];
    p.push('delta ' + combFmt(base.delta) + ' L en ' + combFmt(base.durSeg) + ' s');
    if (base.ritmo != null) p.push('ritmo ' + combFmt(base.ritmo) + ' L/min');
    if (f.reversionSeg != null) p.push('revierte en ' + combFmt(f.reversionSeg) + ' s');
    if (f.entornoTipo) p.push('entorno ' + f.entornoTipo);
    if (f.incoherente) p.push('niveles incoherentes con los viajes');
    if (salvedades && salvedades.length) p.push('salvedad ' + salvedades.join('+'));
    return COMB_TXT[veredicto] + ': ' + p.join('; ');
}
function combVeredicto(veredicto, firme, candidato, salvedades, delta, f, base) {
    return {
        veredicto: veredicto, firme: !!firme, candidato: !!candidato,
        salvedades: salvedades || [], delta: delta,
        evidencia: combEvidencia(veredicto, f, base, salvedades)
    };
}
// Orden de descartes pensado para que gane la explicacion mas simple:
// ruido -> escalon de sensor -> rebote/salpicadura -> llenado contiguo -> fuga ->
// delta imposible -> zona de prueba / niveles incoherentes -> descarga no
// autorizada. Solo la descarga sin salvedades es "firme".
function combClasifica(feat, opts) {
    const o = combOpts(opts);
    const f = feat || {};
    const delta = combNum(f.delta);
    const durSeg = combNum(f.durSeg);
    const ritmo = (f.ritmo == null ? null : combNum(f.ritmo));
    const salvedades = [];
    const base = { delta: delta, durSeg: durSeg, ritmo: ritmo };
    if (delta < combNum(o.litrosMin, COMB_DEF.litrosMin)) {
        return combVeredicto('ruido', false, false, ['delta_bajo'], delta, f, base);
    }
    if (durSeg <= 0 || (durSeg < 5 && ritmo != null && ritmo > combNum(o.ritmoMax, COMB_DEF.ritmoMax))) {
        return combVeredicto('error_sensor', false, true, ['escalon_sensor'], delta, f, base);
    }
    if (f.reversionSeg != null && combNum(f.reversionSeg) < combNum(o.reversionMin, COMB_DEF.reversionMin) * 60) {
        return combVeredicto('error_sensor', false, true, ['rebote_salpicadura'], delta, f, base);
    }
    if (f.llenadoCerca) return combVeredicto('llenado_contiguo', false, true, ['llenado_cercano'], delta, f, base);
    if (ritmo != null && ritmo <= combNum(o.fugaRitmo, COMB_DEF.fugaRitmo) && durSeg >= combNum(o.fugaMinSeg, COMB_DEF.fugaMinSeg)) {
        return combVeredicto('fuga', false, true, [], delta, f, base);
    }
    if (delta > combNum(o.capacidadL, COMB_DEF.capacidadL) * 1.05) {
        return combVeredicto('error_sensor', false, true, ['delta_imposible'], delta, f, base);
    }
    if (f.entornoTipo === 'prueba') salvedades.push('zona_de_prueba');
    if (f.incoherente) salvedades.push('niveles_incoherentes');
    if (salvedades.indexOf('niveles_incoherentes') >= 0) {
        return combVeredicto('error_sensor', false, true, salvedades.concat(['posible_artefacto']), delta, f, base);
    }
    return combVeredicto('descarga_no_autorizada', salvedades.length === 0, true, salvedades, delta, f, base);
}
// ── Evaluacion de un evento (serie o resumen) ────────────────────────────────
// Evalua un evento completo: features -> puntaje -> veredicto. `ev` puede venir
// de combCaidas (con serie) o ser un resumen externo (litros/min/ritmo) como el
// del informe nativo de la plataforma.
function combEvaluaEvento(ev, ctx) {
    const e = ev || {};
    const c = ctx || {};
    const o = combOpts(c.opts || c);
    const delta = combNum(e.delta != null ? e.delta : e.litros);
    const durSeg = combNum(e.durSeg != null ? e.durSeg : (e.min != null ? combNum(e.min) * 60 : 0));
    let ritmo = null;
    if (e.ritmo != null && e.ritmo !== '-' && e.ritmo !== '') {
        ritmo = combNum(e.ritmo);
    } else if (durSeg > 0) {
        ritmo = (delta / durSeg) * 60;
    }
    const geo = (e.geocerca != null ? e.geocerca : c.geocerca);
    const ent = combEntorno(geo);
    const recurrencia = (c.recurrencia != null) ? combNum(c.recurrencia) : combNum(e.recurrencia);
    const carnada = (e.carnada != null) ? combNum(e.carnada)
        : ((e.unidadesCarnada != null) ? combNum(e.unidadesCarnada) : combNum(c.carnada));
    const feat = {
        delta: delta, durSeg: durSeg, ritmo: ritmo,
        reversionSeg: (e.reversionSeg != null) ? combNum(e.reversionSeg) : null,
        salpicadura: !!e.salpicadura,
        establePost: (e.establePost == null ? true : !!e.establePost),
        motorIni: (e.motorIni != null ? e.motorIni : e.motor),
        motorFin: (e.motorFin != null ? e.motorFin : e.motor),
        velIni: combNum(e.velIni), velFin: combNum(e.velFin), bandaPrev: combNum(e.bandaPrev),
        entornoTipo: ent.tipo, entornoPuntos: ent.puntos,
        llenadoCerca: !!e.llenadoCerca, incoherente: !!e.incoherente,
        lat: (e.lat != null ? e.lat : null), lon: (e.lon != null ? e.lon : null),
        t: (e.tFin != null ? e.tFin : e.t)
    };
    const componentes = {
        entorno: ent.puntos,
        recurrencia: combPuntosRecurrencia(recurrencia),
        volumen: combPuntosVolumen(delta),
        convergencia: combPuntosConvergencia(carnada)
    };
    const cls = combClasifica(feat, o);
    const sc = combPuntaje(componentes);
    return {
        veredicto: cls.veredicto, firme: cls.firme, candidato: cls.candidato,
        salvedades: cls.salvedades, evidencia: cls.evidencia,
        delta: delta, durSeg: durSeg, ritmo: ritmo,
        entorno: ent.tipo, entornoPuntos: ent.puntos,
        recurrencia: combNum(recurrencia), carnada: carnada,
        componentes: sc.componentes, puntaje: sc.puntaje, nivel: sc.nivel,
        lat: feat.lat, lon: feat.lon, t: feat.t,
        geocerca: (geo == null ? '' : geo)
    };
}
// Pipeline completo de UNA unidad: limpia la serie, detecta las caidas y evalua
// cada una. `opts.ctx` aporta el contexto (geocerca, recurrencia, carnada,
// llenadoCerca, incoherente).
function combDetecta(muestras, opts) {
    const o = combOpts(opts);
    const limpia = combLimpiaSerie(muestras, o);
    const crudas = combCaidas(limpia, o);
    const ctx = (opts && opts.ctx) || {};
    const out = [];
    for (const c of crudas) out.push(combEvaluaEvento(c, Object.assign({}, ctx, { opts: o })));
    return out;
}
// ── Agregacion por punto y salidas ───────────────────────────────────────────
// Agrega los eventos por punto (coordenada redondeada a ~11 m) para el informe:
// cuantos eventos, cuantos litros, la peor sospecha y el veredicto dominante.
function combAgregaPuntos(eventos, opts) {
    const o = combOpts(opts);
    const dec = (o.dec == null ? 4 : o.dec);
    const map = {};
    for (const e of (eventos || [])) {
        if (!e) continue;
        const lat = combNumOrNull(e.lat), lon = combNumOrNull(e.lon);
        const k = (lat == null ? 's/lat' : lat.toFixed(dec)) + '|' + (lon == null ? 's/lon' : lon.toFixed(dec));
        const pt = map[k] || (map[k] = {
            clave: k, lat: lat, lon: lon, geocerca: e.geocerca || '', eventos: 0,
            litros: 0, carnada: 0, puntajeMax: 0, nivel: 'Baja',
            veredicto: e.veredicto || 'ruido', veredictos: {}
        });
        pt.eventos++;
        pt.litros += combNum(e.delta);
        pt.carnada = Math.max(pt.carnada, combNum(e.carnada));
        pt.veredictos[e.veredicto] = (pt.veredictos[e.veredicto] || 0) + 1;
        if (e.geocerca) pt.geocerca = e.geocerca;
        if (combNum(e.puntaje) > pt.puntajeMax) { pt.puntajeMax = combNum(e.puntaje); pt.nivel = e.nivel || pt.nivel; }
    }
    const out = Object.keys(map).map((k) => {
        const pt = map[k];
        let mejor = pt.veredicto, n = -1;
        Object.keys(pt.veredictos).forEach((v) => { if (pt.veredictos[v] > n) { n = pt.veredictos[v]; mejor = v; } });
        pt.veredicto = mejor;
        return pt;
    });
    out.sort((a, b) => (b.puntajeMax - a.puntajeMax) || (b.litros - a.litros));
    return out;
}
function combCsvCelda(v) {
    const s = String(v == null ? '' : v);
    return '"' + s.replace(/"/g, '""') + '"';
}
// Serializa los eventos evaluados a CSV (una fila por evento). Campos entre
// comillas para que la coma del texto no rompa las columnas.
function combCSV(eventos, opts) {
    const cols = (opts && opts.cols) || COMB_CSV_COLS;
    const filas = [cols.join(',')];
    for (const e of (eventos || [])) {
        if (!e) continue;
        filas.push(cols.map((c) => {
            if (c === 'salvedades') return combCsvCelda((e.salvedades || []).join('+'));
            if (c === 'lat' || c === 'lon') {
                const n = combNumOrNull(e[c]);
                return combCsvCelda(n == null ? '' : n.toFixed(5));
            }
            if (c === 'delta' || c === 'durSeg' || c === 'ritmo' || c === 'puntaje' ||
                c === 'recurrencia' || c === 'carnada') {
                const n = combNumOrNull(e[c]);
                return combCsvCelda(n == null ? '' : (Math.round(n * 100) / 100));
            }
            return combCsvCelda(e[c]);
        }).join(','));
    }
    return filas.join('\n') + '\n';
}
// Resumen de conteos por veredicto (para la cabecera del informe): cuantos
// eventos y cuantos litros en cada categoria, y cuantos firme/candidato.
function combResumen(eventos) {
    const out = { total: 0, litros: 0, firme: 0, candidato: 0, porVeredicto: {} };
    COMB_VEREDICTOS.forEach((v) => { out.porVeredicto[v] = { eventos: 0, litros: 0 }; });
    for (const e of (eventos || [])) {
        if (!e) continue;
        out.total++;
        out.litros += combNum(e.delta);
        if (e.firme) out.firme++;
        if (e.candidato) out.candidato++;
        const v = (COMB_VEREDICTOS.indexOf(e.veredicto) >= 0) ? e.veredicto : 'ruido';
        out.porVeredicto[v].eventos++;
        out.porVeredicto[v].litros += combNum(e.delta);
    }
    return out;
}
// ===================== V8.15: CALIBRACION Y DETECCION EN VIVO =====================
// El historial de Wialon trae el valor CRUDO del sensor (tipicamente 0..4095 de
// un ADC de 12 bits). Los litros salen de la tabla de calibracion del sensor
// (`tbl`, o el texto "raw:litros:..." que algunas instalaciones guardan en la
// descripcion). El detector antiguo comparaba crudos contra umbrales en litros:
// con un ADC, 10 "litros" eran 10 cuentas y cualquier ruido parecia una
// descarga. Aqui se calibra antes de decidir.
//
// La deteccion en vivo busca un ESCALON de nivel: la unidad parada, una meseta
// estable, una caida rapida y otra meseta estable mas abajo. Eso es lo que
// distingue un robo de la trepidacion del combustible (oscila y vuelve), del
// consumo (baja despacio y con la unidad en marcha) y del sensor que pierde
// senal (cae a 0 y luego reaparece).
const COMB_VIVO_DEF = Object.freeze({
    litrosMin: 25,      // caida minima (L) para hablar de descarga
    ruidoK: 6,          // umbral = max(litrosMin, ruidoK * sigma del sensor)
    antMin: 30,         // minutos de meseta estable antes del escalon
    postMin: 15,        // minutos de meseta estable despues (confirmacion)
    estabL: 3,          // desviacion maxima (L) dentro de una meseta
    velMax: 3,          // km/h: por encima, la unidad se movia
    paso: 60,           // segundos por balde de la serie
    suaveLado: 4,       // baldes a cada lado del suavizado (mediana)
    recuperaMin: 120,   // si el nivel vuelve antes, no fue una perdida
    repostajeL: 15,     // subida (L) que delata un repostaje cercano
    capacidadL: 900,    // tope de cordura para una flota de tractocamiones
    fusionMin: 30,      // dos escalones a menos de N min son el mismo evento
    puntajeMin: 5       // puntaje minimo para avisar (confianza 5/7)
});
const COMB_VIVO_TXT = Object.freeze({
    robo: 'Descarga no autorizada',
    sensor: 'Fallo del sensor',
    rebote: 'Rebote del nivel',
    consumo: 'Consumo en marcha',
    repostaje: 'Repostaje cercano',
    tanque: 'Un solo tanque',
    ruido: 'Ruido'
});
function combVivoOpts(opts) {
    const o = opts || {};
    const out = {};
    Object.keys(COMB_VIVO_DEF).forEach((k) => { out[k] = (o[k] == null) ? COMB_VIVO_DEF[k] : combNum(o[k], COMB_VIVO_DEF[k]); });
    return out;
}
// Normalizador local: el bloque de combustible se prueba aislado del resto del
// script, asi que no puede depender de `norm`.
function combNorm(v) {
    return String(v == null ? '' : v).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}
// Pares "crudo:litros" de un texto de calibracion. Se usa cuando el sensor no
// trae `tbl` pero la descripcion guarda la tabla ("tanque izq|1:0:70:5:...").
function combParesTexto(txt) {
    const nums = String(txt == null ? '' : txt).match(/-?\d+(?:[.,]\d+)?/g) || [];
    const out = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
        const x = combNum(nums[i], NaN), y = combNum(nums[i + 1], NaN);
        if (isFinite(x) && isFinite(y)) out.push([x, y]);
    }
    return out;
}
// Tabla de calibracion de un sensor: pares [crudo, litros] ordenados y
// crecientes. Prioriza `tbl` (la usa la plataforma) y cae a la descripcion.
function combTablaSensor(s) {
    if (!s || typeof s !== 'object') return [];
    let pts = [];
    const tbl = s.tbl;
    if (Array.isArray(tbl)) {
        for (const seg of tbl) {
            if (!seg || typeof seg !== 'object') continue;
            const x = combNumOrNull(seg.x), a = combNumOrNull(seg.a), b = combNumOrNull(seg.b);
            if (x == null) continue;
            if (a == null) {
                const y = combNumOrNull(seg.y);
                if (y != null) pts.push([x, y]);
                continue;
            }
            pts.push([x, a * x + (b || 0)]);
        }
    }
    if (pts.length < 2) {
        const d = String(s.d || '');
        if (d.indexOf('|') >= 0) pts = combParesTexto(d.slice(d.indexOf('|') + 1));
    }
    if (pts.length < 2 && s.c != null) {
        const c = s.c;
        if (typeof c === 'object' && Array.isArray(c.tbl)) {
            c.tbl.forEach((p) => {
                if (Array.isArray(p) && p.length >= 2) {
                    const x = combNumOrNull(p[0]), y = combNumOrNull(p[1]);
                    if (x != null && y != null) pts.push([x, y]);
                }
            });
        } else if (typeof c === 'string') {
            const m = c.match(/"tbl"\s*:\s*(\[[^\]]*\])/);
            if (m) {
                try {
                    const arr = JSON.parse(m[1]);
                    if (Array.isArray(arr)) arr.forEach((p) => {
                        if (Array.isArray(p) && p.length >= 2) {
                            const x = combNumOrNull(p[0]), y = combNumOrNull(p[1]);
                            if (x != null && y != null) pts.push([x, y]);
                        }
                    });
                } catch (_) { /* noop */ }
            }
        }
    }
    pts.sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const p of pts) {
        if (!isFinite(p[0]) || !isFinite(p[1])) continue;
        if (out.length && p[0] <= out[out.length - 1][0]) continue;
        out.push(p);
    }
    return out;
}
// Interpola el crudo en la tabla. Fuera de rango se recorta al extremo (el
// sensor no puede dar mas litros que su calibracion).
function combCalibra(raw, tabla) {
    const x = combNumOrNull(raw);
    if (x == null) return null;
    if (!Array.isArray(tabla) || tabla.length < 2) return x;
    if (x <= tabla[0][0]) return tabla[0][1];
    for (let i = 1; i < tabla.length; i++) {
        const x0 = tabla[i - 1][0], y0 = tabla[i - 1][1];
        const x1 = tabla[i][0], y1 = tabla[i][1];
        if (x <= x1) {
            if (x1 === x0) return y1;
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
        }
    }
    return tabla[tabla.length - 1][1];
}
// Sensores de nivel de combustible UNICOS por parametro. Varias filas del
// catalogo pueden compartir el mismo parametro (p. ej. "DIESEL TOTAL" y
// "SENSOR COMBUSTIBLE DER" sobre io_273): sumarlas contaria el tanque dos
// veces. Se queda la que tiene tabla de calibracion y, si empatan, la que no
// se llama "TOTAL". Los sensores de CONSUMO, temperatura o voltaje no son
// nivel aunque su nombre lleve la palabra "combustible".
function combSensoresComb(sens) {
    let s = sens;
    if (typeof s === 'string') { try { s = JSON.parse(s); } catch (_) { s = null; } }
    const out = {};
    if (!s || typeof s !== 'object') return out;
    const NO_NIVEL = /^(FUEL CONSUMPTION|CONSUMO|CONSUMPTION|TEMPERATURE|TEMP|VOLTAGE|ENGINE OPERATION|MILEAGE|RPM|PRESSURE)$/;
    Object.keys(s).forEach((seq) => {
        const x = s[seq];
        if (!x || typeof x !== 'object') return;
        const tipo = combNorm(x.t);
        const nombre = combNorm([x.n, x.name].filter(Boolean).join(' '));
        if (tipo && tipo !== 'FUEL LEVEL' && NO_NIVEL.test(tipo)) return;
        const esFuel = (tipo === 'FUEL LEVEL') ||
            ((tipo !== 'FUEL LEVEL') && /(COMBUSTIBLE|FUEL|DIESEL|GASOLINA|TANQUE)/.test(tipo + ' ' + nombre));
        if (!esFuel) return;
        const p = String(x.p == null ? '' : x.p).trim();
        if (!p) return;
        const tabla = combTablaSensor(x);
        const cap = tabla.length ? tabla[tabla.length - 1][1] : 0;
        const cand = {
            n: String(x.n || x.name || p), p: p, tabla: tabla, cap: cap,
            total: /TOTAL/.test(nombre) ? 1 : 0,
            unidad: String(x.m || '')
        };
        const prev = out[p];
        if (!prev) { out[p] = cand; return; }
        const mejor = (cand.tabla.length > prev.tabla.length) ||
            (cand.tabla.length === prev.tabla.length && prev.total && !cand.total);
        if (mejor) out[p] = cand;
    });
    return out;
}
// Estado del motor a partir del catalogo (sensor tipo "engine operation") o de
// los parametros tipicos. true = encendido, false = apagado, null = sin dato.
function combMotorMsg(m, sens) {
    const p = (m && (m.params || m.p)) || null;
    if (!p || typeof p !== 'object') return (m && typeof m.eng === 'boolean') ? m.eng : null;
    let s = sens;
    if (typeof s === 'string') { try { s = JSON.parse(s); } catch (_) { s = null; } }
    const leer = (v) => {
        if (v === true || v === 1 || v === '1') return true;
        if (v === false || v === 0 || v === '0') return false;
        const t = combNorm(v);
        if (t === 'ON' || t === 'ENCENDIDO' || t === 'TRUE') return true;
        if (t === 'OFF' || t === 'APAGADO' || t === 'FALSE') return false;
        return null;
    };
    if (s && typeof s === 'object') {
        for (const k of Object.keys(s)) {
            const x = s[k];
            if (!x || typeof x !== 'object') continue;
            if (combNorm(x.t) !== 'ENGINE OPERATION' && !/IGNICION|ENCENDIDO/.test(combNorm(x.n))) continue;
            const kk = String(x.p || '');
            if (kk && p[kk] != null) {
                const r = leer(p[kk]);
                if (r != null) return r;
            }
        }
    }
    for (const kk of ['io_1', 'in1', 'engine', 'ignicion']) {
        if (p[kk] != null) {
            const r = leer(p[kk]);
            if (r != null) return r;
        }
    }
    return (m && typeof m.eng === 'boolean') ? m.eng : null;
}
// Muestra normalizada de un mensaje con TODOS los tanques calibrados. `nivel`
// es el total del vehiculo (suma de tanques unicos), que es lo que la
// plataforma muestra como *TOTAL*. `sensores` es opcional: si el llamador ya
// calculo combSensoresComb (el vigilante lo hace una vez por unidad), se pasa
// para no reconstruir la tabla de calibracion en cada mensaje.
function combNivelMsg(m, sens, sensores) {
    if (!m || !m.pos) return null;
    const t = Number(m.t) || 0;
    if (!t) return null;
    const p = m.params || m.p || {};
    const map = (sensores && typeof sensores === 'object') ? sensores : combSensoresComb(sens);
    const tanques = {};
    let total = null;
    Object.keys(map).forEach((k) => {
        if (p[k] == null) return;
        const v = combCalibra(p[k], map[k].tabla);
        if (v == null) return;
        tanques[k] = v;
        total = (total == null ? 0 : total) + v;
    });
    if (total == null) return null;
    return {
        t: t,
        lat: (m.pos.y != null && isFinite(+m.pos.y)) ? +m.pos.y : null,
        lon: (m.pos.x != null && isFinite(+m.pos.x)) ? +m.pos.x : null,
        s: Number(m.pos.s) || 0,
        nivel: total, tanques: tanques,
        motor: combMotorMsg(m, sens)
    };
}
// ── Serie por minuto ─────────────────────────────────────────────────────────
// Baldes de `paso` segundos con la MEDIANA de las muestras. La mediana absorbe
// el pico de una sola muestra sin desplazar un escalon real.
function combMinuto(muestras, paso) {
    const p = Math.max(10, combNum(paso, 60));
    const grupos = {};
    for (const m of (muestras || [])) {
        if (!m || !isFinite(Number(m.t))) continue;
        const n = combNumOrNull(m.nivel != null ? m.nivel : (m.fuel != null ? m.fuel : m.value));
        if (n == null) continue;
        const t = Number(m.t);
        const b = t - (t % p);
        const g = grupos[b] || (grupos[b] = { nivel: [], s: 0, motor: null, lat: null, lon: null, tanques: {} });
        g.nivel.push(n);
        if (m.s != null) g.s = Math.max(g.s, combNum(m.s));
        if (m.motor === true || m.motor === false) g.motor = m.motor;
        if (m.lat != null) g.lat = combNum(m.lat);
        if (m.lon != null) g.lon = combNum(m.lon);
        if (m.tanques && typeof m.tanques === 'object') {
            Object.keys(m.tanques).forEach((k) => {
                const v = combNumOrNull(m.tanques[k]);
                if (v == null) return;
                (g.tanques[k] || (g.tanques[k] = [])).push(v);
            });
        }
    }
    const out = [];
    Object.keys(grupos).map(Number).sort((a, b) => a - b).forEach((t) => {
        const g = grupos[t];
        const tanques = {};
        Object.keys(g.tanques).forEach((k) => { const v = combMediana(g.tanques[k]); if (v != null) tanques[k] = v; });
        out.push({ t: t, nivel: combMediana(g.nivel), s: g.s, motor: g.motor, lat: g.lat, lon: g.lon, tanques: tanques });
    });
    return out;
}
// Mediana movil centrada: quita el diente de sierra del sensor sin retrasar el
// escalon mas de `lado` baldes.
function combSuave(serie, lado) {
    const l = Math.max(0, combNum(lado, 4));
    const out = [];
    for (let i = 0; i < serie.length; i++) {
        const win = [];
        for (let j = Math.max(0, i - l); j <= Math.min(serie.length - 1, i + l); j++) win.push(serie[j].nivel);
        out.push(Object.assign({}, serie[i], { nivel: combMediana(win) }));
    }
    return out;
}
// Ruido del sensor: MAD del residuo contra la mediana de una ventana amplia.
// sigma = 1.4826 * MAD (equivalente gaussiano robusto).
function combRuidoSerie(serie, ventana) {
    const v = Math.max(3, combNum(ventana, 15));
    const res = [];
    for (let i = 0; i < serie.length; i++) {
        const win = [];
        for (let j = Math.max(0, i - v); j <= Math.min(serie.length - 1, i + v); j++) win.push(serie[j].nivel);
        if (win.length < 5) continue;
        res.push(serie[i].nivel - combMediana(win));
    }
    const m = combMAD(res);
    return { sigma: m.sigma, mad: m.mad, n: res.length };
}
// Escalones de nivel. Para cada balde compara la meseta de antes con la de
// despues y solo acepta el cambio si: la unidad estaba parada, las dos mesetas
// son estables, la caida supera el ruido del sensor y no hay un repostaje
// inmediatamente anterior. Devuelve eventos crudos con su evidencia.
function combPasos(muestras, opts) {
    const o = combVivoOpts(opts);
    const min = combMinuto(muestras, o.paso);
    if (min.length < 8) return [];
    const s = combSuave(min, o.suaveLado);
    const ruido = combRuidoSerie(s, Math.round(o.antMin / 2));
    const umbral = Math.max(o.litrosMin, o.ruidoK * (ruido.sigma || 0));
    const paso = o.paso;
    const out = [];
    const med = (arr) => combMediana(arr);
    // Ventanas deslizantes: antes de esta version cada i recorria TODA la serie
    // dos veces (O(n^2)). Con informes de varios dias son decenas de miles de
    // baldes; aqui los indices solo avanzan y el coste baja a O(n * ventana).
    let loA = 0, hiA = -1, loD = 0, hiD = -1;
    for (let i = 0; i < s.length; i++) {
        const m = s[i];
        const desde = m.t - o.antMin * 60;
        const hasta = m.t + o.postMin * 60;
        while (loA < s.length && s[loA].t < desde) loA++;
        if (hiA < loA) hiA = loA - 1;
        while (hiA + 1 < i && s[hiA + 1].t <= m.t - 2 * paso) hiA++;
        if (loD < i) loD = i;
        while (loD < s.length && s[loD].t < m.t + 2 * paso) loD++;
        if (hiD < loD) hiD = loD - 1;
        while (hiD + 1 < s.length && s[hiD + 1].t <= hasta) hiD++;
        if (hiA - loA + 1 < 4 || hiD - loD + 1 < 4) continue;
        const na = [], nd = [];
        for (let j = loA; j <= hiA; j++) na.push(s[j].nivel);
        for (let j = loD; j <= hiD; j++) nd.push(s[j].nivel);
        const a = med(na), d = med(nd);
        if (a == null || d == null) continue;
        const delta = a - d;
        if (delta < umbral) continue;
        if (combMAD(na).mad > o.estabL || combMAD(nd).mad > o.estabL) continue;
        // Duracion del escalon: ultimo punto alto y primero bajo, con busqueda
        // acotada a la ventana (no se recorre la serie entera).
        let iAlto = i, iBajo = i;
        const tol = Math.max(1, o.estabL);
        for (let j = i; j >= 0; j--) {
            if (s[j].t < m.t - 2 * o.antMin * 60) break;
            if (s[j].nivel >= a - tol) { iAlto = j; break; }
        }
        for (let j = i; j < s.length; j++) {
            if (s[j].t > m.t + o.postMin * 60) break;
            if (s[j].nivel <= d + tol) { iBajo = j; break; }
        }
        const tAlto = s[iAlto].t, tBajo = s[iBajo].t;
        const durSeg = Math.max(paso, tBajo - tAlto);
        // Velocidad SOLO alrededor del escalon (no en toda la meseta previa:
        // un robo al llegar al patio tiene la unidad en marcha 20 min antes).
        let vDesde = iAlto;
        while (vDesde > 0 && s[vDesde - 1].t >= tAlto - 5 * 60) vDesde--;
        let vHasta = iBajo;
        while (vHasta + 1 < s.length && s[vHasta + 1].t <= tBajo + o.postMin * 60) vHasta++;
        let vel = 0;
        for (let j = vDesde; j <= vHasta; j++) vel = Math.max(vel, combNum(s[j].s));
        if (vel > o.velMax) continue;
        // Recuperacion: si el nivel regresa a la meseta alta, no hubo perdida.
        let recSeg = null;
        for (let j = iBajo + 1; j < s.length; j++) {
            if (s[j].t - m.t > o.recuperaMin * 60) break;
            if (s[j].nivel >= a - Math.max(3, delta * 0.15)) { recSeg = s[j].t - m.t; break; }
        }
        // Repostaje cercano por detras: una subida fuerte justo antes del
        // escalon explica la caida (espuma que se asienta).
        let repuestoCerca = false;
        for (let j = iAlto; j > 0; j--) {
            if (s[j].t < m.t - o.antMin * 2 * 60) break;
            if (s[j].nivel - s[j - 1].nivel >= o.repostajeL) { repuestoCerca = true; break; }
        }
        // Tanques: se miden en las mesetas "core" (desde el ultimo punto alto
        // hasta 30 min antes y desde el primer punto bajo hasta 15 min despues).
        let a0 = iAlto;
        while (a0 > 0 && s[a0 - 1].t >= tAlto - o.antMin * 60) a0--;
        let d1 = iBajo;
        while (d1 + 1 < s.length && s[d1 + 1].t <= tBajo + o.postMin * 60) d1++;
        const antesTanque = s.slice(a0, iAlto);
        const despTanque = s.slice(iBajo + 1, d1 + 1);
        const tanques = {};
        const claves = {};
        antesTanque.concat(despTanque).forEach((x) => Object.keys(x.tanques || {}).forEach((k) => { claves[k] = 1; }));
        Object.keys(claves).forEach((k) => {
            const va = antesTanque.map((x) => (x.tanques || {})[k]).filter((v) => v != null);
            const vd = despTanque.map((x) => (x.tanques || {})[k]).filter((v) => v != null);
            if (va.length < 2 || vd.length < 2) return;
            tanques[k] = med(va) - med(vd);
        });
        // Un tanque que DESAPARECE de los mensajes parte el total en dos y
        // parece una descarga. Se marca para que no quede como firme.
        const tanquesCambian = (Object.keys(tanques).length < Object.keys(claves).length);
        const nTanques = Object.keys(tanques).length;
        let tanquesOk = true;
        if (nTanques >= 2) {
            let suma = 0, mayor = 0;
            Object.keys(tanques).forEach((k) => { suma += Math.abs(tanques[k]); mayor = Math.max(mayor, Math.abs(tanques[k])); });
            tanquesOk = suma > 0 && (mayor / suma) <= 0.8;
        }
        out.push({
            t: tAlto, tFin: tBajo, tAlto: tAlto, tBajo: tBajo, durSeg: durSeg,
            delta: delta, nivelAntes: a, nivelDespues: d,
            velMax: vel, motor: m.motor, lat: m.lat, lon: m.lon,
            umbral: umbral, ruido: ruido.sigma || 0,
            estabAntes: combMAD(na).mad, estabDespues: combMAD(nd).mad,
            recSeg: recSeg, repuestoCerca: repuestoCerca,
            tanques: tanques, nTanques: nTanques, tanquesOk: tanquesOk,
            tanquesCambian: tanquesCambian,
            capacidad: o.capacidadL
        });
    }
    // Fusiona escalones contiguos (una descarga que el sensor entrega en dos
    // tramos es UN evento).
    const fin = [];
    for (const e of out) {
        const last = fin[fin.length - 1];
        if (last && e.t - last.t <= o.fusionMin * 60) {
            if (e.delta > last.delta) fin[fin.length - 1] = e;
            else { last.tBajo = Math.max(last.tBajo, e.tBajo); last.durSeg = last.tBajo - last.tAlto; }
            continue;
        }
        fin.push(e);
    }
    return fin;
}
// Clasificacion de un escalon: descarta sensores perdidos, rebotes, consumo y
// repostajes, y deja como "firme" solo la descarga sin salvedades.
function combClasificaPaso(ev, opts) {
    const o = combVivoOpts(opts);
    const e = ev || {};
    const delta = combNum(e.delta);
    const cap = combNum(e.capacidad, o.capacidadL);
    const sal = [];
    if (delta > cap * 1.05) sal.push('delta_imposible');
    if (e.nivelDespues != null && combNum(e.nivelDespues) <= Math.max(1, cap * 0.01)) sal.push('sensor_perdido');
    if (e.tanquesCambian) sal.push('sensor_perdido');
    if (e.tanquesOk === false) sal.push('tanque_unico');
    if (e.recSeg != null) sal.push('recupera');
    if (e.repuestoCerca) sal.push('repostaje_cerca');
    if (combNum(e.velMax) > o.velMax) sal.push('movimiento');
    if (delta < combNum(e.umbral, o.litrosMin)) sal.push('delta_bajo');
    let veredicto = 'robo';
    const firme = sal.length === 0;
    if (sal.indexOf('sensor_perdido') >= 0 || sal.indexOf('delta_imposible') >= 0) veredicto = 'sensor';
    else if (sal.indexOf('recupera') >= 0) veredicto = 'rebote';
    else if (sal.indexOf('movimiento') >= 0) veredicto = 'consumo';
    else if (sal.indexOf('repostaje_cerca') >= 0) veredicto = 'repostaje';
    else if (sal.indexOf('tanque_unico') >= 0) veredicto = 'tanque';
    else if (sal.indexOf('delta_bajo') >= 0) veredicto = 'ruido';
    return { veredicto: veredicto, firme: firme, candidato: delta >= combNum(e.umbral, o.litrosMin), salvedades: sal };
}
// Puntaje de confianza 0-7: volumen, estabilidad de las mesetas, acuerdo entre
// tanques y contexto (motor apagado, horario nocturno).
function combPuntajePaso(ev, opts) {
    const e = ev || {};
    const delta = combNum(e.delta);
    const vol = (delta >= 150) ? 3 : ((delta >= 80) ? 2 : ((delta >= 40) ? 1 : 0));
    const estab = (combNum(e.estabAntes) <= 1.5 && combNum(e.estabDespues) <= 1.5) ? 2 : 1;
    let tanques;
    if (combNum(e.nTanques) >= 2) tanques = e.tanquesOk ? 2 : 0;
    else tanques = 1;
    let hora = 12;
    try { hora = new Date((combNum(e.t) || 0) * 1000).getHours(); } catch (_) { /* noop */ }
    const nocturno = (hora >= 20 || hora < 6) ? 1 : 0;
    const apagado = (e.motor === false) ? 1 : 0;
    const total = vol + estab + tanques + nocturno + apagado;
    return {
        puntaje: total, max: 7,
        nivel: (total >= 5) ? 'Alta' : ((total >= 3) ? 'Media' : 'Baja'),
        componentes: { volumen: vol, estabilidad: estab, tanques: tanques, nocturno: nocturno, apagado: apagado }
    };
}
// Texto de la alerta: litros, tiempo que duro el escalon, tanques afectados,
// motor y puntaje. Es lo que viaja al toast, la voz y el historial.
function combTextoPaso(ev, cls, score) {
    const e = ev || {};
    const litros = Math.round(combNum(e.delta) * 10) / 10;
    const min = Math.max(1, Math.round(combNum(e.durSeg) / 60));
    const partes = [];
    partes.push(litros + ' L en ' + min + ' min');
    if (e.nivelAntes != null && e.nivelDespues != null) {
        partes.push(Math.round(combNum(e.nivelAntes)) + ' -> ' + Math.round(combNum(e.nivelDespues)) + ' L');
    }
    const tk = Object.keys(e.tanques || {});
    if (tk.length >= 2) {
        partes.push('tanques: ' + tk.map((k) => Math.round(combNum(e.tanques[k])) + ' L').join(' + '));
    }
    partes.push(e.motor === false ? 'motor apagado' : (e.motor === true ? 'motor encendido' : 'motor sin dato'));
    if (score) partes.push('confianza ' + score.puntaje + '/' + score.max);
    return {
        titulo: 'Robo de combustible: ' + (cls && cls.firme ? 'confirmado' : (COMB_VIVO_TXT[(cls || {}).veredicto] || 'revisar')),
        detalle: partes.join('; ')
    };
}
// Pipeline de la alerta en vivo: escalones -> clasificacion -> puntaje. Devuelve
// solo los eventos que superan el umbral de aviso, ordenados del mas nuevo al
// mas viejo.
function combDetectaVivo(muestras, opts) {
    const o = combVivoOpts(opts);
    const evs = combPasos(muestras, o);
    const out = [];
    for (const e of evs) {
        const cls = combClasificaPaso(e, o);
        const score = combPuntajePaso(e, o);
        if (!cls.candidato) continue;
        if (score.puntaje < o.puntajeMin) continue;
        out.push(Object.assign({}, e, cls, score, combTextoPaso(e, cls, score)));
    }
    out.sort((a, b) => b.t - a.t);
    return out;
}
/* === END: combustible === */

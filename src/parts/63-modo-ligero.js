    /* ====================== MODO LIGERO (Canvas 2D + lista virtual) ======================
     * Vista de monitoreo alternativa opt-in para paginas muy pesadas (AE-Track /
     * Wialon). No depende del mapa de la plataforma: dibuja tiles OSM, geocercas
     * y unidades sobre un solo canvas 2D y pinta la lista con virtualizacion
     * (solo las filas visibles existen en el DOM). Mientras esta abierto oculta
     * los hijos directos del body de la plataforma para sacar de layout/paint
     * el mapa y los cientos de marcadores DOM.
     *
     * Por que Canvas 2D y no WebGL: el Chrome auditado no pudo crear contexto
     * WebGL (causa del bucle de Mapbox); Canvas 2D funciona en todos los equipos.
     * Los datos siguen viniendo del refresco normal de Rondo (APP.unidades y
     * APP.zonas): este modo no abre polling ni conexiones nuevas.
     *
     * Memoria acotada: cache LRU de 96 tiles (~25 MB maximo decodificado),
     * canvas con DPR <= 2, cero nodos DOM por unidad en el mapa y una cola de
     * filas reutilizadas en la lista.
     */
    /* === BEGIN: modo-ligero === */
    const RX_LIGERO_FILA = 56;
    const RX_LIGERO_TILES_MAX = 96;
    const RX_LIGERO_ZOOM_MIN = 3;
    const RX_LIGERO_ZOOM_MAX = 19;
    const RX_LIGERO_MAX_ZONAS = 400;
    const RX_LIGERO_MARGEN = 36;
    let _rxLigero = null;

    function rxLigeroClaveTile(z, x, y) {
        return z + '/' + x + '/' + y;
    }
    // Ventana de filas visible (con una fila de overscan arriba y otra abajo).
    // Asi la lista solo crea los nodos que caben en pantalla.
    function rxLigeroRangoVisible(scrollTop, viewH, total, alto) {
        const n = Math.max(0, Math.floor(Number(total) || 0));
        const h = Number(alto);
        const vh = Number(viewH);
        if (!n || !(h > 0) || !(vh > 0)) return { ini: 0, fin: 0 };
        const top = Math.max(0, Number(scrollTop) || 0);
        const ini = Math.min(n - 1, Math.max(0, Math.floor(top / h) - 1));
        const fin = Math.min(n, Math.max(ini + 1, Math.ceil((top + vh) / h) + 1));
        return { ini: ini, fin: fin };
    }
    // Zoom manteniendo fijo el punto (mx, my) bajo el cursor.
    function rxLigeroZoomEn(z, ox, oy, mx, my, nz) {
        const f = Math.pow(2, nz - z);
        return { z: nz, ox: (ox + mx) * f - mx, oy: (oy + my) * f - my };
    }
    function rxLigeroZoomPaso(z, delta) {
        const v = Math.round((Number(z) || 0) + (Number(delta) || 0));
        return v < RX_LIGERO_ZOOM_MIN ? RX_LIGERO_ZOOM_MIN
            : (v > RX_LIGERO_ZOOM_MAX ? RX_LIGERO_ZOOM_MAX : v);
    }
    // Inserta/renueva una entrada en la cache LRU (Map conserva el orden de
    // insercion) y limpia los handlers de las imagenes desalojadas.
    function rxLigeroPonerTile(cache, clave, val, max) {
        if (!cache || !clave) return 0;
        if (cache.has(clave)) cache.delete(clave);
        cache.set(clave, val);
        const tope = Number(max) > 0 ? Number(max) : RX_LIGERO_TILES_MAX;
        let quitados = 0;
        while (cache.size > tope) {
            const k = cache.keys().next().value;
            const v = cache.get(k);
            if (v && v.img) {
                try { v.img.onload = null; v.img.onerror = null; } catch (_) { /* noop */ }
            }
            cache.delete(k);
            quitados++;
        }
        return quitados;
    }
    function rxLigeroEtiqueta(info) {
        if (!info) return '';
        return info.eco || info.placa || info.nombre || String(info.id == null ? '' : info.id);
    }
    function rxLigeroClaseEstado(estado) {
        if (estado === 'moviendo') return 'mov';
        if (estado === 'detenida') return 'det';
        return 'off';
    }
    function rxLigeroLonDeX(x, z) {
        return (x / (256 * Math.pow(2, z))) * 360 - 180;
    }
    function rxLigeroLatDeY(y, z) {
        const n = Math.PI - 2 * Math.PI * y / (256 * Math.pow(2, z));
        return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    }

    function rxLigeroInyectarCSS() {
        if (document.getElementById('rondo-ligero-css')) return;
        const css = [
            'body.rondo-ligero-activo{overflow:hidden !important;}',
            '.rondo-lg-oculto{display:none !important;}',
            'body.rondo-ligero-activo #rondo-panel,body.rondo-ligero-activo #rondo-barra,body.rondo-ligero-activo #rondo-rail{display:none !important;}',
            '#rondo-ligero{position:fixed;inset:0;z-index:1000003;display:flex;flex-direction:column;background:var(--rondo-bg);color:var(--rondo-fg);font:12.5px/1.4 var(--rondo-font);overflow:hidden;}',
            '#rondo-ligero *{box-sizing:border-box;}',
            '#rondo-ligero .rlg-top{display:flex;align-items:center;gap:8px;padding:8px 12px;background:linear-gradient(180deg,var(--rondo-bg-strong),var(--rondo-bg-soft));border-bottom:1px solid var(--rondo-border-soft);box-shadow:0 1px 0 rgba(255,255,255,.03);flex-wrap:wrap;flex:0 0 auto;}',
            '#rondo-ligero .rlg-logo{display:inline-flex;align-items:center;color:var(--rondo-accent-2);}',
            '#rondo-ligero .rlg-logo svg{height:16px;width:auto;display:block;}',
            '#rondo-ligero .rlg-title{font-weight:700;font-size:13px;letter-spacing:.2px;}',
            '#rondo-ligero .rlg-sub{font-size:11px;color:var(--rondo-fg-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
            '#rondo-ligero .rlg-esp{flex:1;min-width:8px;}',
            '#rondo-ligero .rlg-btn,#rondo-ligero .rlg-ctrl button{display:inline-flex;align-items:center;justify-content:center;gap:4px;background:var(--rondo-bg-strong);color:var(--rondo-fg);border:1px solid var(--rondo-border);border-radius:var(--rondo-radius-sm);padding:5px 10px;cursor:pointer;font:600 11.5px var(--rondo-font);transition:background .12s,border-color .12s;}',
            '#rondo-ligero .rlg-btn:hover,#rondo-ligero .rlg-ctrl button:hover{background:var(--rondo-bg);border-color:var(--rondo-fg-dim);}',
            '#rondo-ligero .rlg-btn.salir{background:var(--rondo-accent-grad);color:var(--rondo-accent-fg);border-color:transparent;}',
            '#rondo-ligero .rlg-body{flex:1;min-height:0;display:flex;}',
            '#rondo-ligero .rlg-mapa{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;background:#10141d;}',
            '#rlg-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;touch-action:none;}',
            '#rlg-canvas.arrastrando{cursor:grabbing;}',
            '#rondo-ligero .rlg-atrib{position:absolute;left:7px;bottom:5px;font-size:9px;color:#222;background:rgba(255,255,255,.72);padding:0 4px;border-radius:3px;pointer-events:none;}',
            '#rondo-ligero .rlg-ctrl{position:absolute;right:10px;bottom:10px;display:flex;flex-direction:column;gap:5px;}',
            '#rondo-ligero .rlg-ctrl button{width:32px;height:30px;padding:0;font-size:16px;line-height:1;}',
            '#rondo-ligero .rlg-card{position:absolute;left:10px;bottom:10px;max-width:min(360px,calc(100% - 70px));background:var(--rondo-bg-soft);border:1px solid var(--rondo-border);border-left:4px solid var(--rondo-accent);border-radius:var(--rondo-radius);box-shadow:var(--rondo-elev);padding:8px 10px;display:none;pointer-events:auto;}',
            '#rondo-ligero .rlg-card-h{display:flex;align-items:center;gap:6px;margin-bottom:3px;}',
            '#rondo-ligero .rlg-card-h b{font-size:13px;}',
            '#rondo-ligero .rlg-card-b{font-size:11px;color:var(--rondo-fg-dim);display:flex;flex-direction:column;gap:1px;word-break:break-word;}',
            '#rondo-ligero .rlg-x{margin-left:auto;background:transparent;border:none;color:var(--rondo-fg-mute);cursor:pointer;font-size:15px;line-height:1;padding:0 2px;}',
            '#rondo-ligero .rlg-lado{width:340px;max-width:45vw;display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--rondo-border-soft);background:var(--rondo-bg-soft);}',
            '#rondo-ligero .rlg-lado-head{padding:8px;border-bottom:1px solid var(--rondo-border-soft);}',
            '#rondo-ligero #rlg-buscar{width:100%;background:var(--rondo-bg);color:var(--rondo-fg);border:1px solid var(--rondo-border);border-radius:var(--rondo-radius-sm);padding:6px 8px;font:12px var(--rondo-font);outline:none;}',
            '#rondo-ligero #rlg-buscar:focus{border-color:var(--rondo-accent);}',
            '#rondo-ligero #rlg-lista{position:relative;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;contain:strict;scrollbar-width:thin;scrollbar-color:var(--rondo-border) transparent;}',
            '#rondo-ligero #rlg-espacio{position:relative;width:100%;}',
            '#rondo-ligero .rlg-row{position:absolute;left:0;right:0;height:56px;padding:5px 9px;display:flex;align-items:center;gap:7px;border-bottom:1px solid var(--rondo-border-soft);cursor:pointer;overflow:hidden;}',
            '#rondo-ligero .rlg-row:hover{background:var(--rondo-bg-strong);}',
            '#rondo-ligero .rlg-row.sel{background:var(--rondo-bg-strong);box-shadow:inset 3px 0 0 var(--rondo-accent);}',
            '#rondo-ligero .rlg-dot{width:10px;height:10px;border-radius:50%;flex:0 0 auto;background:var(--rondo-fg-mute);border:1.5px solid rgba(255,255,255,.55);display:inline-block;}',
            '#rondo-ligero .rlg-dot.mov{background:var(--rondo-ok);}',
            '#rondo-ligero .rlg-dot.det{background:var(--rondo-warn);}',
            '#rondo-ligero .rlg-dot.off{background:var(--rondo-bad);}',
            '#rondo-ligero .rlg-row-main{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px;}',
            '#rondo-ligero .rlg-eco{font:700 12px var(--rondo-font);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
            '#rondo-ligero .rlg-sub{font:11px var(--rondo-font);color:var(--rondo-fg-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
            '#rondo-ligero .rlg-est{font:700 9px var(--rondo-font);letter-spacing:.4px;border:1px solid var(--rondo-border);border-radius:8px;padding:1px 5px;color:var(--rondo-fg-dim);background:var(--rondo-bg);white-space:nowrap;}',
            '#rondo-ligero .rlg-est.mov{color:var(--rondo-ok-fg);border-color:rgba(67,160,71,.45);}',
            '#rondo-ligero .rlg-est.det{color:var(--rondo-warn-fg);border-color:rgba(249,168,37,.45);}',
            '#rondo-ligero .rlg-est.off{color:var(--rondo-bad-fg);border-color:rgba(229,57,53,.45);}',
            '#rondo-ligero .rlg-pie{flex:0 0 auto;padding:5px 9px;border-top:1px solid var(--rondo-border-soft);font-size:10.5px;color:var(--rondo-fg-mute);}',
            '@media (max-width:760px){#rondo-ligero .rlg-lado{width:260px;max-width:55vw;}#rondo-ligero .rlg-title{display:none;}}',
            '@media (prefers-reduced-motion: reduce){#rondo-ligero *{transition:none !important;}}'
        ].join('\n');
        const el = document.createElement('style');
        el.id = 'rondo-ligero-css';
        el.textContent = css;
        (document.head || document.documentElement).appendChild(el);
    }

    function rxLigeroColores(overlay) {
        const out = {
            bg: '#1f2330', soft: '#272d3c', strong: '#313849', border: '#3a4252',
            fg: '#e8ecf3', dim: '#9aa4b5', accent: '#850D22', accent2: '#B52C44',
            ok: '#43a047', warn: '#f9a825', bad: '#e53935'
        };
        try {
            const cs = getComputedStyle(overlay || document.body);
            const v = (n) => String(cs.getPropertyValue(n) || '').trim();
            if (v('--rondo-bg')) out.bg = v('--rondo-bg');
            if (v('--rondo-bg-soft')) out.soft = v('--rondo-bg-soft');
            if (v('--rondo-bg-strong')) out.strong = v('--rondo-bg-strong');
            if (v('--rondo-border')) out.border = v('--rondo-border');
            if (v('--rondo-fg')) out.fg = v('--rondo-fg');
            if (v('--rondo-fg-dim')) out.dim = v('--rondo-fg-dim');
            if (v('--rondo-accent')) out.accent = v('--rondo-accent');
            if (v('--rondo-accent-2')) out.accent2 = v('--rondo-accent-2');
            if (v('--rondo-ok')) out.ok = v('--rondo-ok');
            if (v('--rondo-warn')) out.warn = v('--rondo-warn');
            if (v('--rondo-bad')) out.bad = v('--rondo-bad');
        } catch (_) { /* noop */ }
        out.mov = out.ok; out.det = out.warn; out.off = out.bad;
        return out;
    }

    function rxLigeroOcultarHost(inst) {
        inst.ocultos = [];
        const body = document.body;
        if (!body) return;
        const noVisual = /^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE)$/;
        const keepIds = /^rondo-(ligero|toasts|aviso|dialog|modal|contexto|ayuda|config)$/;
        const hijos = Array.prototype.slice.call(body.children);
        for (let i = 0; i < hijos.length; i++) {
            const el = hijos[i];
            if (!el || el.nodeType !== 1) continue;
            if (noVisual.test(el.tagName)) continue;
            if (el.id && keepIds.test(el.id)) continue;
            el.classList.add('rondo-lg-oculto');
            inst.ocultos.push(el);
        }
    }
    function rxLigeroMostrarHost(inst) {
        if (!inst || !inst.ocultos) return;
        for (let i = 0; i < inst.ocultos.length; i++) {
            try { inst.ocultos[i].classList.remove('rondo-lg-oculto'); } catch (_) { /* noop */ }
        }
        inst.ocultos = [];
    }

    function rxLigeroRecolectar(inst) {
        const q = String(inst.filtro || '').trim().toLowerCase();
        const out = [];
        const uds = Array.isArray(APP.unidades) ? APP.unidades : [];
        for (let i = 0; i < uds.length; i++) {
            const u = uds[i];
            if (!u) continue;
            let info = null, st = null;
            try { info = parseUnitName(u); st = unitState(u); } catch (_) { continue; }
            if (!info || !st) continue;
            const etq = rxLigeroEtiqueta(info);
            if (q) {
                const texto = (etq + ' ' + (info.nombre || '') + ' ' + (st.estado || '')).toLowerCase();
                if (texto.indexOf(q) < 0) continue;
            }
            let wat = false, dest = '';
            try { wat = typeof shouldWatch === 'function' ? !!shouldWatch(u) : false; } catch (_) { wat = false; }
            try { if (typeof watchDest === 'function') dest = watchDest(info) || ''; } catch (_) { dest = ''; }
            out.push({ u: u, info: info, st: st, wat: wat, dest: dest, etq: etq });
        }
        inst.lista = out;
        if (inst.sel) {
            let hay = false;
            for (let i = 0; i < out.length; i++) {
                if (out[i].info.clave === inst.sel) { hay = true; break; }
            }
            if (!hay) inst.sel = '';
        }
        return out;
    }
    function rxLigeroResumen(inst) {
        const el = inst.resumen;
        if (!el) return;
        const lista = inst.lista || [];
        let mov = 0, det = 0, off = 0, wat = 0;
        for (let i = 0; i < lista.length; i++) {
            const cls = rxLigeroClaseEstado(lista[i].st.estado);
            if (cls === 'mov') mov++;
            else if (cls === 'det') det++;
            else off++;
            if (lista[i].wat) wat++;
        }
        el.textContent = lista.length + ' unidades · ' + (mov + det) + ' en linea · ' +
            mov + ' mov · ' + det + ' det · ' + off + ' sin senal' + (wat ? ' · ' + wat + ' vigiladas' : '');
    }
    function rxLigeroCrearFila() {
        const row = document.createElement('div');
        row.className = 'rlg-row';
        row.setAttribute('role', 'option');
        const dot = document.createElement('span');
        dot.className = 'rlg-dot';
        const main = document.createElement('div');
        main.className = 'rlg-row-main';
        const eco = document.createElement('b');
        eco.className = 'rlg-eco';
        const sub = document.createElement('span');
        sub.className = 'rlg-sub';
        main.appendChild(eco);
        main.appendChild(sub);
        const est = document.createElement('span');
        est.className = 'rlg-est';
        row.appendChild(dot);
        row.appendChild(main);
        row.appendChild(est);
        row._dot = dot; row._eco = eco; row._sub = sub; row._est = est;
        return row;
    }
    function rxLigeroPintaLista(inst) {
        if (!inst || !inst.listaEl || !inst.espacio) return;
        const lista = inst.lista || [];
        const total = lista.length;
        inst.espacio.style.height = (total * RX_LIGERO_FILA) + 'px';
        const viewH = inst.listaEl.clientHeight || 400;
        const r = rxLigeroRangoVisible(inst.listaEl.scrollTop, viewH, total, RX_LIGERO_FILA);
        const n = Math.max(0, r.fin - r.ini);
        while (inst.filasDOM.length < n) {
            const row = rxLigeroCrearFila();
            inst.espacio.appendChild(row);
            inst.filasDOM.push(row);
        }
        for (let i = 0; i < inst.filasDOM.length; i++) {
            const row = inst.filasDOM[i];
            if (i >= n) { row.style.display = 'none'; continue; }
            const idx = r.ini + i;
            const it = lista[idx];
            if (!it) { row.style.display = 'none'; continue; }
            row.style.display = '';
            row.style.transform = 'translateY(' + (idx * RX_LIGERO_FILA) + 'px)';
            row.dataset.idx = String(idx);
            row.dataset.clave = it.info.clave;
            const cls = rxLigeroClaseEstado(it.st.estado);
            row.className = 'rlg-row' + (inst.sel === it.info.clave ? ' sel' : '') + (it.wat ? ' wat' : '');
            row._dot.className = 'rlg-dot ' + cls;
            row._est.className = 'rlg-est ' + cls;
            row._est.textContent = cls === 'mov' ? 'MOV' : (cls === 'det' ? 'DET' : 'OFF');
            row._eco.textContent = it.etq;
            let sub = '';
            if (cls === 'mov') sub = Math.round(it.st.vel || 0) + ' km/h';
            else if (cls === 'det') sub = 'Detenida';
            else {
                sub = 'Sin senal';
                try { if (typeof ageText === 'function' && isFinite(it.st.edadMin)) sub += ' ' + ageText(it.st.edadMin); } catch (_) { /* noop */ }
            }
            if (it.wat) sub += ' · vigilada';
            if (it.dest) sub += ' · ' + it.dest;
            row._sub.textContent = sub;
            row.title = (it.info.nombre || it.etq) + (it.wat ? ' · vigilada' : '') + (it.dest ? ' · ' + it.dest : '');
        }
        if (inst.pie) {
            inst.pie.textContent = total
                ? ('Mostrando ' + (r.fin - r.ini) + ' de ' + total + ' · rueda para zoom, arrastra para mover')
                : (inst.filtro ? 'Sin coincidencias' : 'Sin unidades cargadas');
        }
    }
    function rxLigeroProgramarLista(inst) {
        if (!inst || !inst.abierto || inst.rafLista) return;
        const ejecutar = () => { inst.rafLista = 0; if (inst.abierto) rxLigeroPintaLista(inst); };
        try {
            if (typeof requestAnimationFrame === 'function') inst.rafLista = requestAnimationFrame(ejecutar);
            else inst.rafLista = setTimeout(ejecutar, 16);
        } catch (_) { inst.rafLista = 0; }
    }
    function rxLigeroPintaFicha(inst, item) {
        const el = inst.card;
        if (!el) return;
        if (!item) { el.style.display = 'none'; el.innerHTML = ''; return; }
        const st = item.st;
        const cls = rxLigeroClaseEstado(st.estado);
        const estadoTxt = st.estado === 'moviendo' ? 'En movimiento'
            : (st.estado === 'detenida' ? 'Detenida' : 'Sin senal');
        const lat = st.lat != null && isFinite(st.lat) ? st.lat.toFixed(5) : '-';
        const lon = st.lon != null && isFinite(st.lon) ? st.lon.toFixed(5) : '-';
        let zona = '';
        try {
            if (st.lat != null && st.lon != null && typeof zoneAt === 'function') zona = zoneAt(st.lat, st.lon) || '';
        } catch (_) { zona = ''; }
        const lineas = [];
        if (item.info.nombre && item.info.nombre !== item.etq) lineas.push(item.info.nombre);
        lineas.push(estadoTxt + ' · ' + Math.round(st.vel || 0) + ' km/h');
        if (zona) lineas.push('Zona: ' + zona);
        if (item.dest) lineas.push('Destino: ' + item.dest);
        lineas.push('Lat, Lon: ' + lat + ', ' + lon);
        try {
            if (typeof ageText === 'function' && isFinite(st.edadMin)) lineas.push('Ultimo reporte: hace ' + ageText(st.edadMin));
        } catch (_) { /* noop */ }
        el.innerHTML = '<div class="rlg-card-h"><span class="rlg-dot ' + cls + '"></span><b>' +
            (typeof esc === 'function' ? esc(item.etq) : item.etq) + '</b>' +
            '<button type="button" class="rlg-x" id="rlg-card-x" title="Cerrar">\u00d7</button></div>' +
            '<div class="rlg-card-b">' + lineas.map((l) => '<div>' +
                (typeof esc === 'function' ? esc(l) : l) + '</div>').join('') + '</div>';
        el.style.display = 'block';
        const bx = el.querySelector('#rlg-card-x');
        if (bx) {
            bx.addEventListener('click', () => {
                inst.sel = '';
                rxLigeroPintaFicha(inst, null);
                rxLigeroPintaLista(inst);
                rxLigeroProgramar(inst);
            });
        }
    }
    function rxLigeroSeleccionar(inst, item, centrar) {
        inst.sel = item ? item.info.clave : '';
        rxLigeroPintaFicha(inst, item);
        rxLigeroPintaLista(inst);
        if (item && centrar) rxLigeroCentrarEn(inst, item);
        rxLigeroProgramar(inst);
    }
    function rxLigeroMedir(inst) {
        const w = Math.max(1, Math.round(inst.mapa.clientWidth || 800));
        const h = Math.max(1, Math.round(inst.mapa.clientHeight || 500));
        let dpr = 1;
        try { dpr = Math.min(2, Number(window.devicePixelRatio) || 1); } catch (_) { dpr = 1; }
        if (inst.W !== w || inst.H !== h || inst.dpr !== dpr) {
            inst.W = w; inst.H = h; inst.dpr = dpr;
            inst.canvas.width = Math.round(w * dpr);
            inst.canvas.height = Math.round(h * dpr);
        }
        return { w: w, h: h };
    }
    function rxLigeroEncuadrar(inst) {
        rxLigeroMedir(inst);
        let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
        const lista = inst.lista || [];
        for (let i = 0; i < lista.length; i++) {
            const st = lista[i].st;
            if (st.lat == null || st.lon == null || !isFinite(st.lat) || !isFinite(st.lon)) continue;
            if (st.lat < minLat) minLat = st.lat;
            if (st.lat > maxLat) maxLat = st.lat;
            if (st.lon < minLon) minLon = st.lon;
            if (st.lon > maxLon) maxLon = st.lon;
        }
        if (!isFinite(minLat) || !isFinite(minLon)) {
            // Sin posiciones: centro de Mexico y zoom pais.
            inst.z = 5;
            inst.ox = rxMMLonX(-102.5528, 5) - inst.W / 2;
            inst.oy = rxMMLatY(23.6345, 5) - inst.H / 2;
            return;
        }
        let z;
        const W = Math.max(120, inst.W - 80), H = Math.max(120, inst.H - 80);
        if ((maxLat - minLat) < 1e-5 && (maxLon - minLon) < 1e-5) {
            z = 14;
        } else {
            z = RX_LIGERO_ZOOM_MAX;
            for (; z > RX_LIGERO_ZOOM_MIN; z--) {
                const pw = rxMMLonX(maxLon, z) - rxMMLonX(minLon, z);
                const ph = rxMMLatY(minLat, z) - rxMMLatY(maxLat, z);
                if (pw <= W && ph <= H) break;
            }
        }
        z = Math.max(RX_LIGERO_ZOOM_MIN, Math.min(RX_LIGERO_ZOOM_MAX, z));
        inst.z = z;
        inst.ox = (rxMMLonX(minLon, z) + rxMMLonX(maxLon, z)) / 2 - inst.W / 2;
        inst.oy = (rxMMLatY(minLat, z) + rxMMLatY(maxLat, z)) / 2 - inst.H / 2;
    }
    function rxLigeroCentrarEn(inst, item) {
        if (!item || item.st.lat == null || item.st.lon == null || !isFinite(item.st.lat) || !isFinite(item.st.lon)) return;
        rxLigeroMedir(inst);
        const z = Math.max(inst.z, 13);
        inst.z = Math.max(RX_LIGERO_ZOOM_MIN, Math.min(RX_LIGERO_ZOOM_MAX, z));
        inst.ox = rxMMLonX(item.st.lon, inst.z) - inst.W / 2;
        inst.oy = rxMMLatY(item.st.lat, inst.z) - inst.H / 2;
    }
    function rxLigeroBoundsVista(inst) {
        return {
            minLon: rxLigeroLonDeX(inst.ox, inst.z),
            maxLon: rxLigeroLonDeX(inst.ox + inst.W, inst.z),
            minLat: rxLigeroLatDeY(inst.oy + inst.H, inst.z),
            maxLat: rxLigeroLatDeY(inst.oy, inst.z)
        };
    }
    function rxLigeroDibujarTiles(inst) {
        const ctx = inst.ctx;
        const z = inst.z;
        const n = Math.pow(2, z);
        const x0 = Math.floor(inst.ox / 256), x1 = Math.floor((inst.ox + inst.W) / 256);
        const y0 = Math.floor(inst.oy / 256), y1 = Math.floor((inst.oy + inst.H) / 256);
        for (let ty = y0; ty <= y1; ty++) {
            if (ty < 0 || ty >= n) continue;
            for (let tx = x0; tx <= x1; tx++) {
                const wx = ((tx % n) + n) % n;
                const key = rxLigeroClaveTile(z, wx, ty);
                let t = inst.tiles.get(key);
                if (!t) {
                    t = { img: new Image(), ok: false, err: false };
                    t.img.onload = () => { t.ok = true; if (inst.abierto) rxLigeroProgramar(inst); };
                    t.img.onerror = () => { t.err = true; };
                    try { t.img.decoding = 'async'; } catch (_) { /* noop */ }
                    t.img.src = 'https://tile.openstreetmap.org/' + key + '.png';
                    rxLigeroPonerTile(inst.tiles, key, t, RX_LIGERO_TILES_MAX);
                } else {
                    rxLigeroPonerTile(inst.tiles, key, t, RX_LIGERO_TILES_MAX);
                }
                const px = Math.round(tx * 256 - inst.ox);
                const py = Math.round(ty * 256 - inst.oy);
                if (t && t.ok && t.img) {
                    try { ctx.drawImage(t.img, px, py, 256, 256); } catch (_) { /* noop */ }
                }
            }
        }
    }
    function rxLigeroDibujarZonas(inst) {
        const zonas = Array.isArray(APP.zonas) ? APP.zonas : [];
        if (!zonas.length) return;
        const ctx = inst.ctx;
        const view = rxLigeroBoundsVista(inst);
        let pintadas = 0;
        for (let i = 0; i < zonas.length && pintadas < RX_LIGERO_MAX_ZONAS; i++) {
            const z = zonas[i];
            if (!z) continue;
            const b = z.b;
            if (b && b.min_x != null && b.max_x != null && b.min_y != null && b.max_y != null) {
                if (b.max_x < view.minLon || b.min_x > view.maxLon || b.max_y < view.minLat || b.min_y > view.maxLat) continue;
            }
            let pts = z.p;
            try { if (typeof _rxZonaPuntos === 'function') pts = _rxZonaPuntos(z); } catch (_) { pts = z.p; }
            const t = z.t;
            const cenX = (z.c && z.c.x != null) ? +z.c.x : (b && b.cen_x != null ? +b.cen_x : null);
            const cenY = (z.c && z.c.y != null) ? +z.c.y : (b && b.cen_y != null ? +b.cen_y : null);
            const radio = (z.w != null) ? +z.w : (z.r != null ? +z.r : null);
            if (t === 3 || (t == null && cenX != null && cenY != null && radio != null)) {
                if (cenX == null || cenY == null || !(radio > 0)) continue;
                const p = rxMMPt(inst, cenY, cenX);
                const mpp = 40075016.686 * Math.cos(cenY * Math.PI / 180) / (256 * Math.pow(2, inst.z)) || 1;
                const rp = radio / mpp;
                if (p[0] + rp < 0 || p[0] - rp > inst.W || p[1] + rp < 0 || p[1] - rp > inst.H) continue;
                ctx.beginPath();
                ctx.arc(p[0], p[1], Math.max(2, rp), 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(106,184,246,0.12)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(106,184,246,0.55)';
                ctx.lineWidth = 1.2;
                ctx.stroke();
                pintadas++;
                continue;
            }
            if (!Array.isArray(pts) || pts.length < 2) continue;
            const paso = Math.max(1, Math.ceil(pts.length / 500));
            ctx.beginPath();
            let movio = false;
            for (let j = 0; j < pts.length; j += paso) {
                const q = pts[j];
                if (!q) continue;
                const x = (q.x != null) ? +q.x : +q[0];
                const y = (q.y != null) ? +q.y : +q[1];
                if (!isFinite(x) || !isFinite(y)) continue;
                const p = rxMMPt(inst, y, x);
                if (!movio) { ctx.moveTo(p[0], p[1]); movio = true; }
                else ctx.lineTo(p[0], p[1]);
            }
            if (!movio) continue;
            if (t === 1) {
                ctx.strokeStyle = 'rgba(106,184,246,0.7)';
                ctx.lineWidth = 1.6;
                ctx.stroke();
            } else {
                ctx.closePath();
                ctx.fillStyle = 'rgba(106,184,246,0.10)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(106,184,246,0.55)';
                ctx.lineWidth = 1.2;
                ctx.stroke();
            }
            pintadas++;
        }
    }
    function rxLigeroDibujarRuta(inst) {
        if (!inst.sel || typeof rutaDe !== 'function') return;
        let item = null;
        const lista = inst.lista || [];
        for (let i = 0; i < lista.length; i++) {
            if (lista[i].info.clave === inst.sel) { item = lista[i]; break; }
        }
        if (!item) return;
        const r = rutaDe(item.info);
        if (!r || !Array.isArray(r.coords) || r.coords.length < 2) return;
        const ctx = inst.ctx;
        const coords = r.coords;
        const paso = Math.max(1, Math.ceil(coords.length / 1500));
        ctx.beginPath();
        let movio = false;
        for (let i = 0; i < coords.length; i += paso) {
            const c = coords[i];
            if (!c) continue;
            const p = rxMMPt(inst, +c[1], +c[0]);
            if (!movio) { ctx.moveTo(p[0], p[1]); movio = true; }
            else ctx.lineTo(p[0], p[1]);
        }
        if (!movio) return;
        ctx.strokeStyle = inst.col.accent2;
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.9;
        ctx.stroke();
        ctx.globalAlpha = 1;
    }
    function rxLigeroDibujarUnidades(inst) {
        const ctx = inst.ctx;
        const col = inst.col;
        const lista = inst.lista || [];
        const out = [];
        const conEtiquetas = lista.length <= 120;
        const fuente = inst.fuente || 'sans-serif';
        for (let i = 0; i < lista.length; i++) {
            const it = lista[i];
            const st = it.st;
            if (st.lat == null || st.lon == null || !isFinite(st.lat) || !isFinite(st.lon)) continue;
            const p = rxMMPt(inst, st.lat, st.lon);
            if (p[0] < -RX_LIGERO_MARGEN || p[0] > inst.W + RX_LIGERO_MARGEN ||
                p[1] < -RX_LIGERO_MARGEN || p[1] > inst.H + RX_LIGERO_MARGEN) continue;
            const cls = rxLigeroClaseEstado(st.estado);
            const color = cls === 'mov' ? col.mov : (cls === 'det' ? col.det : col.off);
            const sel = inst.sel === it.info.clave;
            const r = sel ? 8 : (it.wat ? 6.5 : 5.5);
            if (sel) {
                ctx.beginPath();
                ctx.arc(p[0], p[1], r + 4, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(255,255,255,0.18)';
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.lineWidth = sel ? 2.4 : 1.4;
            ctx.strokeStyle = sel ? col.accent : '#ffffff';
            ctx.stroke();
            out.push({ x: p[0], y: p[1], r: r + 4, item: it });
            // Con flotas grandes solo la unidad seleccionada lleva etiqueta:
            // cientos de textos por frame cuestan mas que los propios puntos.
            if (conEtiquetas || sel) {
                const txt = it.etq;
                try { ctx.font = '700 10px ' + fuente; } catch (_) { /* noop */ }
                let tw = txt.length * 6;
                try { tw = ctx.measureText(txt).width; } catch (_) { /* noop */ }
                const bx = p[0] + r + 3, by = p[1] - 9;
                ctx.fillStyle = sel ? col.accent : 'rgba(20,24,32,0.78)';
                ctx.fillRect(bx - 2, by - 9, tw + 4, 14);
                ctx.fillStyle = '#ffffff';
                ctx.textBaseline = 'middle';
                ctx.fillText(txt, bx, by - 2);
            }
        }
        return out;
    }
    function rxLigeroDibujar(inst) {
        if (!inst || !inst.abierto || !inst.ctx) return;
        rxLigeroMedir(inst);
        const ctx = inst.ctx;
        ctx.setTransform(inst.dpr, 0, 0, inst.dpr, 0, 0);
        ctx.clearRect(0, 0, inst.W, inst.H);
        ctx.fillStyle = inst.col.bg;
        ctx.fillRect(0, 0, inst.W, inst.H);
        rxLigeroDibujarTiles(inst);
        rxLigeroDibujarZonas(inst);
        rxLigeroDibujarRuta(inst);
        inst.marcadores = rxLigeroDibujarUnidades(inst);
    }
    function rxLigeroProgramar(inst) {
        if (!inst || !inst.abierto || inst.raf) return;
        const ejecutar = () => { inst.raf = 0; if (inst.abierto) rxLigeroDibujar(inst); };
        try {
            if (typeof requestAnimationFrame === 'function') inst.raf = requestAnimationFrame(ejecutar);
            else inst.raf = setTimeout(ejecutar, 16);
        } catch (_) { inst.raf = 0; }
    }
    function rxLigeroHit(inst, x, y) {
        const m = inst.marcadores || [];
        let best = null, bestD = Infinity;
        for (let i = 0; i < m.length; i++) {
            const dx = m[i].x - x, dy = m[i].y - y;
            const d = dx * dx + dy * dy;
            if (d <= m[i].r * m[i].r && d < bestD) { bestD = d; best = m[i].item; }
        }
        return best;
    }

    function rxLigeroAbrir() {
        if (_rxLigero && _rxLigero.abierto) return _rxLigero;
        if (!document.body) return null;
        rxLigeroInyectarCSS();
        const inst = {
            abierto: false,
            overlay: null, mapa: null, canvas: null, ctx: null, card: null, listaEl: null,
            espacio: null, buscar: null, resumen: null, pie: null,
            W: 0, H: 0, dpr: 1, z: 5, ox: 0, oy: 0,
            tiles: new Map(), col: null, fuente: 'sans-serif',
            lista: [], filtro: '', sel: '', marcadores: [],
            filasDOM: [], ocultos: [], raf: 0, rafLista: 0,
            obsResize: null, arrastre: null, onKey: null, onResize: null
        };
        const logo = (typeof rondoLogoSVG === 'function') ? rondoLogoSVG('currentColor') : '';
        const overlay = document.createElement('div');
        overlay.id = 'rondo-ligero';
        overlay.setAttribute('role', 'application');
        overlay.setAttribute('aria-label', 'Monitoreo ligero');
        overlay.innerHTML =
            '<div class="rlg-top">' +
                '<span class="rlg-logo">' + logo + '</span>' +
                '<span class="rlg-title">Modo ligero</span>' +
                '<span class="rlg-sub" id="rlg-resumen"></span>' +
                '<span class="rlg-esp"></span>' +
                '<button type="button" class="rlg-btn salir" id="rlg-salir" title="Volver a la plataforma">Salir</button>' +
            '</div>' +
            '<div class="rlg-body">' +
                '<div class="rlg-mapa" id="rlg-mapa">' +
                    '<canvas id="rlg-canvas"></canvas>' +
                    '<div class="rlg-atrib">\u00a9 OpenStreetMap</div>' +
                    '<div class="rlg-card" id="rlg-card"></div>' +
                    '<div class="rlg-ctrl">' +
                        '<button type="button" id="rlg-mas" title="Acercar">+</button>' +
                        '<button type="button" id="rlg-menos" title="Alejar">\u2212</button>' +
                        '<button type="button" id="rlg-fit" title="Ajustar a todas las unidades">\u2316</button>' +
                    '</div>' +
                '</div>' +
                '<aside class="rlg-lado">' +
                    '<div class="rlg-lado-head"><input id="rlg-buscar" type="search" placeholder="Buscar unidad..." autocomplete="off" spellcheck="false"></div>' +
                    '<div class="rlg-lista" id="rlg-lista" role="listbox" aria-label="Unidades"><div class="rlg-espacio" id="rlg-espacio"></div></div>' +
                    '<div class="rlg-pie" id="rlg-pie">Cargando...</div>' +
                '</aside>' +
            '</div>';
        _rxLigero = inst;
        inst.overlay = overlay;
        document.body.classList.add('rondo-ligero-activo');
        document.body.appendChild(overlay);
        rxLigeroOcultarHost(inst);
        inst.mapa = overlay.querySelector('#rlg-mapa');
        inst.canvas = overlay.querySelector('#rlg-canvas');
        inst.card = overlay.querySelector('#rlg-card');
        inst.listaEl = overlay.querySelector('#rlg-lista');
        inst.espacio = overlay.querySelector('#rlg-espacio');
        inst.buscar = overlay.querySelector('#rlg-buscar');
        inst.resumen = overlay.querySelector('#rlg-resumen');
        inst.pie = overlay.querySelector('#rlg-pie');
        inst.ctx = inst.canvas ? inst.canvas.getContext('2d') : null;
        if (!inst.ctx) {
            try { _rxLigero = null; } catch (_) { /* noop */ }
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            document.body.classList.remove('rondo-ligero-activo');
            rxLigeroMostrarHost(inst);
            const css = document.getElementById('rondo-ligero-css');
            if (css && css.parentNode) css.parentNode.removeChild(css);
            try { if (typeof adviceErr === 'function') adviceErr('Modo ligero', 'Canvas 2D no disponible'); } catch (_) { /* noop */ }
            return null;
        }
        inst.col = rxLigeroColores(overlay);
        try { inst.fuente = getComputedStyle(overlay).fontFamily || 'sans-serif'; } catch (_) { inst.fuente = 'sans-serif'; }
        inst.abierto = true;

        // Busqueda y lista virtualizada.
        if (inst.buscar) {
            inst.buscar.addEventListener('input', () => {
                inst.filtro = inst.buscar.value || '';
                rxLigeroRecolectar(inst);
                if (inst.listaEl) inst.listaEl.scrollTop = 0;
                rxLigeroResumen(inst);
                rxLigeroPintaLista(inst);
                rxLigeroProgramar(inst);
            });
        }
        if (inst.listaEl) {
            inst.listaEl.addEventListener('scroll', () => rxLigeroProgramarLista(inst), { passive: true });
            inst.listaEl.addEventListener('click', (e) => {
                const row = e.target && e.target.closest ? e.target.closest('.rlg-row') : null;
                if (!row) return;
                const idx = parseInt(row.dataset.idx || '', 10);
                const it = inst.lista[idx];
                if (it) rxLigeroSeleccionar(inst, it, true);
            });
        }
        // Pan / zoom con puntero.
        if (inst.canvas) {
            inst.canvas.addEventListener('pointerdown', (e) => {
                if (e.button !== 0) return;
                inst.arrastre = { x: e.clientX, y: e.clientY, ox: inst.ox, oy: inst.oy, movio: false };
                try { inst.canvas.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
                inst.canvas.classList.add('arrastrando');
                e.preventDefault();
            });
            inst.canvas.addEventListener('pointermove', (e) => {
                const a = inst.arrastre;
                if (!a) return;
                const dx = e.clientX - a.x, dy = e.clientY - a.y;
                if (Math.abs(dx) + Math.abs(dy) > 3) a.movio = true;
                if (!a.movio) return;
                inst.ox = a.ox - dx;
                inst.oy = a.oy - dy;
                rxLigeroProgramar(inst);
            });
            const soltar = (e) => {
                const a = inst.arrastre;
                inst.arrastre = null;
                if (inst.canvas) {
                    try { inst.canvas.classList.remove('arrastrando'); } catch (_) { /* noop */ }
                }
                if (!a || a.movio) return;
                if (!inst.canvas) return;
                const rect = inst.canvas.getBoundingClientRect();
                const x = e.clientX - rect.left, y = e.clientY - rect.top;
                const hit = rxLigeroHit(inst, x, y);
                if (hit) rxLigeroSeleccionar(inst, hit, false);
                else { inst.sel = ''; rxLigeroPintaFicha(inst, null); rxLigeroPintaLista(inst); rxLigeroProgramar(inst); }
            };
            inst.canvas.addEventListener('pointerup', soltar);
            inst.canvas.addEventListener('pointercancel', () => {
                inst.arrastre = null;
                if (inst.canvas) {
                    try { inst.canvas.classList.remove('arrastrando'); } catch (_) { /* noop */ }
                }
            });
            inst.canvas.addEventListener('wheel', (e) => {
                e.preventDefault();
                const rect = inst.canvas.getBoundingClientRect();
                const mx = e.clientX - rect.left, my = e.clientY - rect.top;
                const nz = rxLigeroZoomPaso(inst.z, e.deltaY < 0 ? 1 : -1);
                if (nz === inst.z) return;
                const r = rxLigeroZoomEn(inst.z, inst.ox, inst.oy, mx, my, nz);
                inst.z = r.z; inst.ox = r.ox; inst.oy = r.oy;
                rxLigeroProgramar(inst);
            }, { passive: false });
            inst.canvas.addEventListener('dblclick', (e) => {
                const rect = inst.canvas.getBoundingClientRect();
                const mx = e.clientX - rect.left, my = e.clientY - rect.top;
                const nz = rxLigeroZoomPaso(inst.z, 1);
                if (nz === inst.z) return;
                const r = rxLigeroZoomEn(inst.z, inst.ox, inst.oy, mx, my, nz);
                inst.z = r.z; inst.ox = r.ox; inst.oy = r.oy;
                rxLigeroProgramar(inst);
            });
        }
        const boton = (id, fn) => {
            const b = overlay.querySelector('#' + id);
            if (b) b.addEventListener('click', fn);
        };
        boton('rlg-mas', () => {
            const nz = rxLigeroZoomPaso(inst.z, 1);
            if (nz === inst.z) return;
            const r = rxLigeroZoomEn(inst.z, inst.ox, inst.oy, inst.W / 2, inst.H / 2, nz);
            inst.z = r.z; inst.ox = r.ox; inst.oy = r.oy;
            rxLigeroProgramar(inst);
        });
        boton('rlg-menos', () => {
            const nz = rxLigeroZoomPaso(inst.z, -1);
            if (nz === inst.z) return;
            const r = rxLigeroZoomEn(inst.z, inst.ox, inst.oy, inst.W / 2, inst.H / 2, nz);
            inst.z = r.z; inst.ox = r.ox; inst.oy = r.oy;
            rxLigeroProgramar(inst);
        });
        boton('rlg-fit', () => {
            rxLigeroEncuadrar(inst);
            rxLigeroProgramar(inst);
        });
        boton('rlg-salir', () => rxLigeroCerrar());

        inst.onResize = () => {
            if (!inst.abierto) return;
            rxLigeroMedir(inst);
            rxLigeroPintaLista(inst);
            rxLigeroProgramar(inst);
        };
        try { window.addEventListener('resize', inst.onResize); } catch (_) { /* noop */ }
        if (typeof ResizeObserver === 'function' && inst.mapa) {
            try {
                inst.obsResize = new ResizeObserver(() => {
                    if (!inst.abierto) return;
                    rxLigeroMedir(inst);
                    rxLigeroProgramar(inst);
                });
                inst.obsResize.observe(inst.mapa);
            } catch (_) { inst.obsResize = null; }
        }
        inst.onKey = (e) => {
            if (e.key === 'Escape') {
                try { e.preventDefault(); e.stopPropagation(); } catch (_) { /* noop */ }
                rxLigeroCerrar();
            }
        };
        try { document.addEventListener('keydown', inst.onKey, true); } catch (_) { /* noop */ }

        rxLigeroRecolectar(inst);
        rxLigeroMedir(inst);
        rxLigeroEncuadrar(inst);
        rxLigeroResumen(inst);
        rxLigeroPintaLista(inst);
        rxLigeroPintaFicha(inst, null);
        rxLigeroProgramar(inst);
        return inst;
    }

    function rxLigeroCerrar() {
        const inst = _rxLigero;
        if (!inst) return;
        inst.abierto = false;
        try { if (inst.raf) { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(inst.raf); else clearTimeout(inst.raf); } } catch (_) { /* noop */ }
        try { if (inst.rafLista) { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(inst.rafLista); else clearTimeout(inst.rafLista); } } catch (_) { /* noop */ }
        try { if (inst.obsResize) inst.obsResize.disconnect(); } catch (_) { /* noop */ }
        try { if (inst.onKey) document.removeEventListener('keydown', inst.onKey, true); } catch (_) { /* noop */ }
        try { if (inst.onResize) window.removeEventListener('resize', inst.onResize); } catch (_) { /* noop */ }
        try {
            inst.tiles.forEach((t) => {
                if (t && t.img) {
                    try { t.img.onload = null; t.img.onerror = null; } catch (_) { /* noop */ }
                }
            });
        } catch (_) { /* noop */ }
        try { inst.tiles.clear(); } catch (_) { /* noop */ }
        rxLigeroMostrarHost(inst);
        try { if (inst.overlay && inst.overlay.parentNode) inst.overlay.parentNode.removeChild(inst.overlay); } catch (_) { /* noop */ }
        try { document.body.classList.remove('rondo-ligero-activo'); } catch (_) { /* noop */ }
        try {
            const css = document.getElementById('rondo-ligero-css');
            if (css && css.parentNode) css.parentNode.removeChild(css);
        } catch (_) { /* noop */ }
        _rxLigero = null;
    }

    function rxLigeroAlternar() {
        if (_rxLigero && _rxLigero.abierto) rxLigeroCerrar();
        else rxLigeroAbrir();
    }

    // Lo llama refresh() despues de actualizar APP.unidades/APP.zonas.
    function rxLigeroSync() {
        const inst = _rxLigero;
        if (!inst || !inst.abierto) return;
        inst.col = rxLigeroColores(inst.overlay);
        rxLigeroRecolectar(inst);
        rxLigeroResumen(inst);
        rxLigeroPintaLista(inst);
        if (inst.sel) {
            let it = null;
            for (let i = 0; i < inst.lista.length; i++) {
                if (inst.lista[i].info.clave === inst.sel) { it = inst.lista[i]; break; }
            }
            rxLigeroPintaFicha(inst, it);
        } else {
            rxLigeroPintaFicha(inst, null);
        }
        rxLigeroProgramar(inst);
    }
    /* === END: modo-ligero === */

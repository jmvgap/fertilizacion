// SPDX-License-Identifier: GPL-3.0-or-later
// Muestreo de suelos · © 2026 Juan Manuel Vázquez
// Mapa liviano propio (sin bibliotecas externas): teselas de fondo en
// proyección Web Mercator, una capa SVG que dibuja la app, desplazamiento,
// zoom con dos dedos o la rueda, toques y arrastre de vértices.
// Las teselas vistas se guardan en el teléfono (Cache API) para usarlas sin señal.

const Mapa = (() => {
  const T = 256;
  const lon2x = (lon) => (lon + 180) / 360;
  const lat2y = (lat) => {
    const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };
  const x2lon = (x) => x * 360 - 180;
  const y2lat = (y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y));

  const FUENTES = {
    satelite: {
      nombre: "Satélite",
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      max: 19, atrib: "Imágenes © Esri, Maxar, Earthstar Geographics", descargable: true,
    },
    calles: {
      nombre: "Calles",
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      max: 19, atrib: "© colaboradores de OpenStreetMap", descargable: false,
    },
    ninguno: { nombre: "Sin mapa", url: null, max: 21, atrib: "" },
  };
  const urlDe = (f, z, x, y) => f.url.replace("{z}", z).replace("{x}", x).replace("{y}", y);

  // ---------- Teselas guardadas ----------
  const CACHE = "muestreo-teselas-v1";
  const MAX_TESELAS = 6000;
  const hayCache = typeof caches !== "undefined";
  async function traerTesela(url) {
    if (!hayCache) return null;
    try {
      const c = await caches.open(CACHE);
      let r = await c.match(url);
      if (!r) {
        r = await fetch(url, { mode: "cors", credentials: "omit" });
        if (!r.ok) return null;
        await c.put(url, r.clone());
      }
      return URL.createObjectURL(await r.blob());
    } catch (e) {
      return null; // sin conexión, o el servidor no permite CORS: el <img> lo intenta directo
    }
  }
  async function recortarCache() {
    if (!hayCache) return;
    try {
      const c = await caches.open(CACHE);
      const ks = await c.keys();
      for (let i = 0; i < ks.length - MAX_TESELAS; i++) await c.delete(ks[i]);
    } catch (e) { /* nada */ }
  }
  async function borrarCache() { if (hayCache) await caches.delete(CACHE); }
  async function contarCache() {
    if (!hayCache) return 0;
    try { return (await (await caches.open(CACHE)).keys()).length; } catch (e) { return 0; }
  }

  // Teselas que cubren un rectángulo [lon0, lat0, lon1, lat1] entre dos zooms.
  function teselasDe(lim, zmin, zmax) {
    const res = [];
    for (let z = zmin; z <= zmax; z++) {
      const n = 2 ** z;
      const x0 = Math.floor(lon2x(lim[0]) * n), x1 = Math.floor(lon2x(lim[2]) * n);
      const y0 = Math.floor(lat2y(lim[3]) * n), y1 = Math.floor(lat2y(lim[1]) * n);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) res.push([z, x, y]);
    }
    return res;
  }
  async function descargar(fuente, lim, zmin, zmax, progreso) {
    const f = FUENTES[fuente];
    const ts = teselasDe(lim, zmin, Math.min(zmax, f.max));
    const c = await caches.open(CACHE);
    let hechas = 0, fallas = 0;
    const cola = ts.slice();
    const trabajar = async () => {
      while (cola.length) {
        const [z, x, y] = cola.shift();
        const url = urlDe(f, z, x, y);
        try {
          if (!(await c.match(url))) {
            const r = await fetch(url, { mode: "cors", credentials: "omit" });
            if (r.ok) await c.put(url, r); else fallas++;
          }
        } catch (e) { fallas++; }
        hechas++;
        progreso && progreso(hechas, ts.length);
      }
    };
    await Promise.all([1, 2, 3, 4].map(trabajar));
    return { total: ts.length, fallas };
  }

  // ---------- Mapa ----------
  function crear(el, op = {}) {
    el.classList.add("mapa");
    el.innerHTML = '<div class="mapa-teselas"></div><svg class="mapa-capa" xmlns="http://www.w3.org/2000/svg"></svg><div class="mapa-atrib"></div>';
    const capaT = el.querySelector(".mapa-teselas");
    const svg = el.querySelector(".mapa-capa");
    const atrib = el.querySelector(".mapa-atrib");
    let cx = lon2x(-60), cy = lat2y(-34.6), z = 5;
    let w = el.clientWidth || 300, h = el.clientHeight || 300;
    let fuente = FUENTES[op.fuente] ? op.fuente : "satelite";
    const imgs = new Map(); // clave -> img
    let pendiente = false;

    const W = () => T * 2 ** z;
    const px = (c) => [(lon2x(c[0]) - cx) * W() + w / 2, (lat2y(c[1]) - cy) * W() + h / 2];
    const lonlat = (sx, sy) => [x2lon(cx + (sx - w / 2) / W()), y2lat(cy + (sy - h / 2) / W())];
    const metrosPorPixel = () => (40075016.7 * Math.cos((y2lat(cy) * Math.PI) / 180)) / W();

    function pedir() {
      if (pendiente) return;
      pendiente = true;
      requestAnimationFrame(() => { pendiente = false; dibujar(); });
    }

    function teselas() {
      const f = FUENTES[fuente];
      atrib.textContent = f.atrib;
      if (!f.url) { imgs.forEach((im) => quitar(im)); imgs.clear(); return; }
      const tz = Math.max(0, Math.min(f.max, Math.round(z)));
      const n = 2 ** tz;
      const esc = 2 ** (z - tz);
      const cxp = cx * n * T, cyp = cy * n * T;
      const i0 = Math.floor((cxp - w / 2 / esc) / T), i1 = Math.floor((cxp + w / 2 / esc) / T);
      const j0 = Math.max(0, Math.floor((cyp - h / 2 / esc) / T)), j1 = Math.min(n - 1, Math.floor((cyp + h / 2 / esc) / T));
      const necesarias = new Set();
      let todasCargadas = true;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const xi = ((i % n) + n) % n;
        const clave = `${fuente}/${tz}/${i}/${j}`;
        necesarias.add(clave);
        let im = imgs.get(clave);
        if (!im) {
          im = document.createElement("img");
          im.alt = ""; im.draggable = false; im.decoding = "async";
          im.dataset.tz = tz; im.dataset.i = i; im.dataset.j = j;
          im.className = "tesela";
          im.onload = () => { im.dataset.ok = "1"; pedir(); };
          im.onerror = () => { im.dataset.ok = "1"; };
          const url = urlDe(f, tz, xi, j);
          traerTesela(url).then((obj) => { if (im.isConnected || imgs.get(clave) === im) im.src = obj || url; if (obj) im.dataset.obj = obj; });
          imgs.set(clave, im);
          capaT.appendChild(im);
        }
        if (!im.dataset.ok) todasCargadas = false;
      }
      // Ubica todas (las de otro zoom quedan debajo hasta que carguen las nuevas).
      for (const [clave, im] of imgs) {
        const tzi = +im.dataset.tz;
        const viejaFuente = !clave.startsWith(fuente + "/");
        if (!necesarias.has(clave) && (tzi === tz || todasCargadas || viejaFuente || Math.abs(tzi - z) > 3)) {
          quitar(im); imgs.delete(clave); continue;
        }
        const e = 2 ** (z - tzi);
        const nn = 2 ** tzi;
        const x = (+im.dataset.i * T - cx * nn * T) * e + w / 2;
        const y = (+im.dataset.j * T - cy * nn * T) * e + h / 2;
        im.style.transform = `translate(${x}px, ${y}px) scale(${e})`;
        im.style.zIndex = tzi === tz ? 2 : 1;
      }
    }
    function quitar(im) {
      if (im.dataset.obj) URL.revokeObjectURL(im.dataset.obj);
      im.remove();
    }

    function dibujar() {
      teselas();
      svg.setAttribute("width", w);
      svg.setAttribute("height", h);
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
      svg.innerHTML = op.dibujar ? op.dibujar({ px, z, mpp: metrosPorPixel(), w, h }) : "";
    }

    // ---------- Gestos ----------
    const punteros = new Map();
    let gesto = null;
    const pos = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

    function empezarPan(id) {
      const p = punteros.get(id);
      gesto = { tipo: "pan", id, x0: p[0], y0: p[1], cx0: cx, cy0: cy, t0: Date.now(), movio: false, objetivo: gesto && gesto.objetivo };
    }
    function empezarPinch() {
      const [a, b] = [...punteros.values()];
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      gesto = { tipo: "pinch", d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z0: z,
        wx: cx + (m[0] - w / 2) / W(), wy: cy + (m[1] - h / 2) / W(), movio: true };
    }

    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".mapa-control")) return;
      el.setPointerCapture(e.pointerId);
      punteros.set(e.pointerId, pos(e));
      if (punteros.size === 1) {
        const asa = e.target.closest && e.target.closest("[data-asa]");
        if (asa && op.alArrastrar) {
          gesto = { tipo: "asa", id: e.pointerId, clave: asa.dataset.asa, movio: false, x0: pos(e)[0], y0: pos(e)[1] };
          return;
        }
        gesto = { objetivo: e.target };
        empezarPan(e.pointerId);
      } else if (punteros.size === 2) empezarPinch();
    });
    el.addEventListener("pointermove", (e) => {
      if (!punteros.has(e.pointerId)) return;
      const p = pos(e);
      punteros.set(e.pointerId, p);
      if (!gesto) return;
      if (gesto.tipo === "asa") {
        if (!gesto.movio && Math.hypot(p[0] - gesto.x0, p[1] - gesto.y0) < 4) return;
        gesto.movio = true;
        op.alArrastrar(gesto.clave, lonlat(p[0], p[1]));
        pedir();
      } else if (gesto.tipo === "pan" && e.pointerId === gesto.id) {
        const dx = p[0] - gesto.x0, dy = p[1] - gesto.y0;
        if (!gesto.movio && Math.hypot(dx, dy) < 7) return;
        if (!gesto.movio) op.alMover && op.alMover();
        gesto.movio = true;
        cx = gesto.cx0 - dx / W(); cy = Math.max(0, Math.min(1, gesto.cy0 - dy / W()));
        pedir();
      } else if (gesto.tipo === "pinch" && punteros.size >= 2) {
        const [a, b] = [...punteros.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        z = Math.max(2, Math.min(21, gesto.z0 + Math.log2(d / gesto.d0)));
        cx = gesto.wx - (m[0] - w / 2) / W(); cy = gesto.wy - (m[1] - h / 2) / W();
        op.alMover && op.alMover();
        pedir();
      }
    });
    const soltar = (e) => {
      if (!punteros.has(e.pointerId)) return;
      const p = punteros.get(e.pointerId);
      punteros.delete(e.pointerId);
      if (!gesto) return;
      if (gesto.tipo === "asa") {
        if (!gesto.movio && op.alTocarAsa) op.alTocarAsa(gesto.clave);
        else if (op.alSoltarAsa) op.alSoltarAsa(gesto.clave);
        gesto = null;
      } else if (gesto.tipo === "pan") {
        if (!gesto.movio && Date.now() - gesto.t0 < 700 && e.type === "pointerup" && op.alTocar) op.alTocar(lonlat(p[0], p[1]), gesto.objetivo, p);
        gesto = null;
      } else if (gesto.tipo === "pinch") {
        if (punteros.size === 1) { gesto = {}; empezarPan([...punteros.keys()][0]); gesto.movio = true; }
        else if (punteros.size === 0) gesto = null;
      }
    };
    el.addEventListener("pointerup", soltar);
    el.addEventListener("pointercancel", soltar);
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const p = pos(e);
      const wx = cx + (p[0] - w / 2) / W(), wy = cy + (p[1] - h / 2) / W();
      z = Math.max(2, Math.min(21, z - e.deltaY * 0.0025));
      cx = wx - (p[0] - w / 2) / W(); cy = wy - (p[1] - h / 2) / W();
      op.alMover && op.alMover();
      pedir();
    }, { passive: false });
    el.addEventListener("dblclick", (e) => {
      if (e.target.closest(".mapa-control")) return;
      const p = pos(e);
      const wx = cx + (p[0] - w / 2) / W(), wy = cy + (p[1] - h / 2) / W();
      z = Math.min(21, Math.round(z) + 1);
      cx = wx - (p[0] - w / 2) / W(); cy = wy - (p[1] - h / 2) / W();
      pedir();
    });

    const ro = new ResizeObserver(() => {
      const nw = el.clientWidth, nh = el.clientHeight;
      if (nw && nh && (nw !== w || nh !== h)) { w = nw; h = nh; pedir(); }
    });
    ro.observe(el);

    return {
      px, lonlat, metrosPorPixel, redibujar: pedir,
      zoom: () => z,
      centro: () => [x2lon(cx), y2lat(cy)],
      vista(c, nz) { cx = lon2x(c[0]); cy = lat2y(c[1]); if (nz !== undefined) z = Math.max(2, Math.min(21, nz)); pedir(); },
      // Encuadra [lon0, lat0, lon1, lat1] dejando un margen en píxeles.
      encuadrar(lim, margen = 30, zmax = 18) {
        w = el.clientWidth || w; h = el.clientHeight || h;
        const dx = Math.max(1e-9, lon2x(lim[2]) - lon2x(lim[0]));
        const dy = Math.max(1e-9, lat2y(lim[1]) - lat2y(lim[3]));
        const zx = Math.log2(Math.max(10, w - 2 * margen) / (dx * T));
        const zy = Math.log2(Math.max(10, h - 2 * margen) / (dy * T));
        z = Math.max(2, Math.min(zmax, zx, zy));
        cx = (lon2x(lim[0]) + lon2x(lim[2])) / 2; cy = (lat2y(lim[1]) + lat2y(lim[3])) / 2;
        pedir();
      },
      fuente(nombre) { if (nombre && FUENTES[nombre]) { fuente = nombre; pedir(); } return fuente; },
    };
  }

  return { crear, FUENTES, descargar, teselasDe, recortarCache, borrarCache, contarCache };
})();

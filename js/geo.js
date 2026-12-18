// SPDX-License-Identifier: GPL-3.0-or-later
// Muestreo de suelos · © 2026 Juan Manuel Vázquez
// Motor: geometría del lote, grillas, piques por ambiente, estadísticas,
// conversiones, lectura y escritura de archivos. Sin dependencias de pantalla
// (ver pruebas.html). Coordenadas geográficas como [lon, lat] (como GeoJSON);
// los cálculos se hacen en metros sobre una proyección local.

const Geo = (() => {
  const R = 6371008.8;
  const RAD = Math.PI / 180;

  // ---------- Números ----------
  // Acepta coma o punto decimal. Vacío -> null; inválido -> NaN.
  function leerNumero(texto) {
    if (texto === null || texto === undefined) return null;
    const s = String(texto).trim().replace(/\s/g, "");
    if (s === "") return null;
    const t = s.replace(",", ".");
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
    return parseFloat(t);
  }
  function fmt(v, dec = 1) {
    if (v === null || v === undefined || !isFinite(v)) return "—";
    return v.toFixed(dec).replace(".", ",").replace(/^-(0,?0*)$/, "$1");
  }

  // ---------- Proyección local ----------
  // Equirectangular centrada en el lote: el error es despreciable para lotes
  // de algunos kilómetros.
  function proyeccion(lon0, lat0) {
    const kx = RAD * R * Math.cos(lat0 * RAD), ky = RAD * R;
    return {
      lon0, lat0,
      a: (c) => [(c[0] - lon0) * kx, (c[1] - lat0) * ky],
      de: (p) => [lon0 + p[0] / kx, lat0 + p[1] / ky],
    };
  }
  function limites(anillos) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const a of anillos) for (const [x, y] of a) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  }
  function proyeccionDe(anillos) {
    const b = limites(anillos);
    return proyeccion((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
  }

  function distancia(c1, c2) {
    const f1 = c1[1] * RAD, f2 = c2[1] * RAD, df = f2 - f1, dl = (c2[0] - c1[0]) * RAD;
    const h = Math.sin(df / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // Rumbo de c1 a c2, en grados desde el norte (0-360).
  function rumbo(c1, c2) {
    const f1 = c1[1] * RAD, f2 = c2[1] * RAD, dl = (c2[0] - c1[0]) * RAD;
    const y = Math.sin(dl) * Math.cos(f2);
    const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }

  // ---------- Polígonos (anillos abiertos: el último vértice no repite el primero) ----------
  function abrir(anillo) {
    const a = anillo.slice();
    while (a.length > 1 && a[0][0] === a[a.length - 1][0] && a[0][1] === a[a.length - 1][1]) a.pop();
    return a;
  }
  function areaAnillo(a) {
    let s = 0;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) s += a[j][0] * a[i][1] - a[i][0] * a[j][1];
    return s / 2;
  }
  function perimetroAnillo(a) {
    let s = 0;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) s += Math.hypot(a[i][0] - a[j][0], a[i][1] - a[j][1]);
    return s;
  }
  function enAnillo(p, a) {
    let dentro = false;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
      const [xi, yi] = a[i], [xj, yj] = a[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
    }
    return dentro;
  }
  // anillos[0] = contorno, el resto = huecos.
  function enPoligono(p, anillos) {
    if (!anillos.length || !enAnillo(p, anillos[0])) return false;
    for (let k = 1; k < anillos.length; k++) if (enAnillo(p, anillos[k])) return false;
    return true;
  }
  function distSegmento(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  function distBorde(p, anillos) {
    let m = Infinity;
    for (const a of anillos) for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
      const d = distSegmento(p, a[j], a[i]);
      if (d < m) m = d;
    }
    return m;
  }
  function areaPoligono(anillos) {
    if (!anillos.length) return 0;
    let s = Math.abs(areaAnillo(anillos[0]));
    for (let k = 1; k < anillos.length; k++) s -= Math.abs(areaAnillo(anillos[k]));
    return Math.max(0, s);
  }
  function centroide(a) {
    let cx = 0, cy = 0, s = 0;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
      const f = a[j][0] * a[i][1] - a[i][0] * a[j][1];
      cx += (a[j][0] + a[i][0]) * f; cy += (a[j][1] + a[i][1]) * f; s += f;
    }
    if (Math.abs(s) < 1e-9) {
      const b = limites([a]);
      return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    }
    return [cx / (3 * s), cy / (3 * s)];
  }
  // ¿Se cruzan los lados del anillo? (polígono inválido)
  function seAutocruza(a) {
    const n = a.length;
    const cruza = (p1, p2, p3, p4) => {
      const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
      return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
    };
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (cruza(a[i], a[(i + 1) % n], a[j], a[(j + 1) % n])) return true;
    }
    return false;
  }

  // Medidas de un polígono geográfico: { ha, perimetro (m) }.
  function medidas(anillosGeo) {
    if (!anillosGeo.length || anillosGeo[0].length < 3) return { ha: 0, perimetro: 0 };
    const pr = proyeccionDe(anillosGeo);
    const xy = anillosGeo.map((a) => a.map(pr.a));
    return { ha: areaPoligono(xy) / 10000, perimetro: perimetroAnillo(xy[0]) };
  }

  // Superficie (ha) de la parte de A que cae dentro de B (por ejemplo, un
  // ambiente dibujado un poco más grande que el lote). Se cuenta sobre una
  // grilla fina de ~10.000 celdas: error menor al 1 %.
  function haDentro(anillosA, anillosB) {
    if (!anillosA.length || !anillosB.length) return 0;
    const pr = proyeccionDe(anillosA);
    const a = anillosA.map((r) => r.map(pr.a)), b = anillosB.map((r) => r.map(pr.a));
    const lim = limites([a[0]]);
    const area = areaPoligono(a);
    if (!(area > 0)) return 0;
    const paso = Math.max(0.5, Math.sqrt(area / 10000));
    let dentro = 0, total = 0;
    for (let x = lim.x0 + paso / 2; x < lim.x1; x += paso) for (let y = lim.y0 + paso / 2; y < lim.y1; y += paso) {
      if (!enPoligono([x, y], a)) continue;
      total++;
      if (enPoligono([x, y], b)) dentro++;
    }
    return total ? (area * dentro) / total / 10000 : 0;
  }

  // Rumbo (0-180°) del lado más largo del contorno: la grilla queda paralela al lote.
  function rumboLadoMasLargo(anilloXY) {
    let mejor = 0, ang = 0;
    for (let i = 0, j = anilloXY.length - 1; i < anilloXY.length; j = i++) {
      const dx = anilloXY[i][0] - anilloXY[j][0], dy = anilloXY[i][1] - anilloXY[j][1];
      const l = Math.hypot(dx, dy);
      if (l > mejor) { mejor = l; ang = Math.atan2(dx, dy) / RAD; }
    }
    return Math.round(((ang % 180) + 180) % 180);
  }

  // ---------- Intensidad de la grilla ----------
  // Grilla cuadrada: cada punto representa una celda de d × d.
  const puntosPorHa = (d) => (d > 0 ? 10000 / (d * d) : NaN);
  const distanciaDePuntosPorHa = (n) => (n > 0 ? 100 / Math.sqrt(n) : NaN);

  // ---------- Generación de puntos (en metros) ----------
  // contiene(p) decide si el punto vale (dentro del lote, del ambiente, lejos del borde).
  // Devuelve los nodos en orden de recorrido "en peine" (filas alternadas).
  function grilla({ anillos, contiene, distancia: d, angulo = 0, desfaseU = 0, desfaseV = 0, centro }) {
    if (!(d > 0)) return [];
    const u = [Math.sin(angulo * RAD), Math.cos(angulo * RAD)]; // a lo largo de la fila
    const v = [Math.cos(angulo * RAD), -Math.sin(angulo * RAD)]; // entre filas
    const c = centro || centroide(anillos[0]);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const a of anillos) for (const p of a) {
      const pu = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1];
      const pv = (p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1];
      if (pu < u0) u0 = pu; if (pu > u1) u1 = pu; if (pv < v0) v0 = pv; if (pv > v1) v1 = pv;
    }
    const i0 = Math.floor(u0 / d) - 1, i1 = Math.ceil(u1 / d) + 1;
    const j0 = Math.floor(v0 / d) - 1, j1 = Math.ceil(v1 / d) + 1;
    if ((i1 - i0) * (j1 - j0) > 400000) return null; // demasiados: distancia muy chica
    const filas = [];
    for (let j = j0; j <= j1; j++) {
      const fila = [];
      for (let i = i0; i <= i1; i++) {
        const a = (i + desfaseU) * d, b = (j + desfaseV) * d;
        const p = [c[0] + a * u[0] + b * v[0], c[1] + a * u[1] + b * v[1]];
        if (contiene(p)) fila.push(p);
      }
      if (fila.length) filas.push(fila);
    }
    const res = [];
    filas.forEach((f, k) => (k % 2 ? f.reverse() : f).forEach((p) => res.push(p)));
    return res;
  }

  // Piques de una muestra compuesta: grilla regular con la distancia que deja
  // la cantidad de piques más cercana a la pedida.
  function piquesEnGrilla({ anillos, contiene, area, n, angulo = 0 }) {
    if (!(n > 0) || !(area > 0)) return [];
    const d0 = Math.sqrt(area / n);
    // Se prueban distancias de mayor a menor y varios corrimientos: gana la
    // cantidad más cercana a n y, a igual cantidad, la mayor distancia.
    let mejor = null;
    const corr = [0.5, 0, 0.25, 0.75];
    for (let f = 1.6; f >= 0.5 && !(mejor && mejor.err === 0); f -= 0.01) {
      for (const du of corr) for (const dv of corr) {
        const pts = grilla({ anillos, contiene, distancia: d0 * f, angulo, desfaseU: du, desfaseV: dv });
        if (!pts) continue;
        const err = Math.abs(pts.length - n);
        if (!mejor || err < mejor.err) mejor = { err, pts };
        if (err === 0) break;
      }
    }
    return mejor ? mejor.pts : [];
  }

  // Generador pseudoaleatorio con semilla (para repetir el mismo diseño).
  function azar(semilla) {
    let a = semilla >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Piques al azar, separados entre sí (si no entran, se achica la separación).
  function piquesAlAzar({ anillos, contiene, area, n, semilla = 1 }) {
    if (!(n > 0)) return [];
    const rnd = azar(semilla);
    const b = limites(anillos);
    let sep = 0.6 * Math.sqrt(area / n);
    const pts = [];
    let intentos = 0;
    while (pts.length < n && intentos < 20000 * n) {
      intentos++;
      if (intentos % (2000 * n) === 0) sep *= 0.8;
      const p = [b.x0 + rnd() * (b.x1 - b.x0), b.y0 + rnd() * (b.y1 - b.y0)];
      if (!contiene(p)) continue;
      if (pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < sep)) continue;
      pts.push(p);
    }
    return ordenarVecinos(pts);
  }
  // Orden de recorrido: el vecino más cercano, empezando por el extremo.
  function ordenarVecinos(pts, inicio) {
    if (pts.length < 3) return pts.slice();
    const quedan = pts.slice();
    let i0 = 0;
    if (inicio) {
      let m = Infinity;
      quedan.forEach((p, i) => { const d = Math.hypot(p[0] - inicio[0], p[1] - inicio[1]); if (d < m) { m = d; i0 = i; } });
    } else {
      quedan.forEach((p, i) => { if (p[0] + p[1] < quedan[i0][0] + quedan[i0][1]) i0 = i; });
    }
    const res = [quedan.splice(i0, 1)[0]];
    while (quedan.length) {
      const u = res[res.length - 1];
      let k = 0, m = Infinity;
      quedan.forEach((p, i) => { const d = Math.hypot(p[0] - u[0], p[1] - u[1]); if (d < m) { m = d; k = i; } });
      res.push(quedan.splice(k, 1)[0]);
    }
    return res;
  }

  // ---------- Estadísticas ----------
  function estadisticas(valores) {
    const v = valores.filter((x) => x !== null && x !== undefined && isFinite(x));
    const n = v.length;
    if (!n) return { n: 0, media: null, min: null, max: null, de: null, cv: null };
    const media = v.reduce((s, x) => s + x, 0) / n;
    const de = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - media) ** 2, 0) / (n - 1)) : null;
    return { n, media, min: Math.min(...v), max: Math.max(...v), de, cv: de !== null && media ? (100 * de) / media : null };
  }

  // ---------- Conversiones ----------
  // N de nitratos en kg/ha de 0-60 cm a partir de las tres capas de 20 cm en
  // ppm (mg/kg): cada capa pesa 2000 × DA t/ha, así que 1 ppm = 2 × DA kg/ha.
  function nitratosKgHa(capas, densidad) {
    if (!capas || capas.length !== 3 || capas.some((x) => x === null || x === undefined || !isFinite(x))) return null;
    if (!(densidad > 0)) return null;
    return 2 * densidad * (capas[0] + capas[1] + capas[2]);
  }

  // Variables de laboratorio (unidades y rangos admitidos).
  const VARIABLES = [
    { id: "bray", nombre: "P Bray 1", unidad: "ppm", capa: "0–20 cm", min: 0, max: 300, dec: 1, alias: ["bray", "p", "pbray", "bray 1", "p bray 1", "fosforo", "fosforo extractable", "p extractable", "phosphorus", "phosphor_level"] },
    { id: "n020", nombre: "N-NO₃ 0–20", unidad: "ppm", capa: "0–20 cm", min: 0, max: 300, dec: 1, alias: ["n020", "n0_20", "n 0-20", "nitratos 0-20", "n-no3 0-20", "no3 0-20", "nitrogen", "n"] },
    { id: "n2040", nombre: "N-NO₃ 20–40", unidad: "ppm", capa: "20–40 cm", min: 0, max: 300, dec: 1, alias: ["n2040", "n20_40", "n 20-40", "nitratos 20-40", "n-no3 20-40", "no3 20-40"] },
    { id: "n4060", nombre: "N-NO₃ 40–60", unidad: "ppm", capa: "40–60 cm", min: 0, max: 300, dec: 1, alias: ["n4060", "n40_60", "n 40-60", "nitratos 40-60", "n-no3 40-60", "no3 40-60"] },
    { id: "mo", nombre: "Materia orgánica", unidad: "%", capa: "0–20 cm", min: 0, max: 20, dec: 2, alias: ["mo", "m.o.", "materia organica", "materia orgánica", "om"] },
    { id: "ph", nombre: "pH", unidad: "", capa: "0–20 cm", min: 3, max: 10, dec: 1, alias: ["ph", "ph_level", "ph agua"] },
    { id: "arcilla", nombre: "Arcilla", unidad: "%", capa: "0–20 cm", min: 0, max: 90, dec: 1, alias: ["arcilla", "clay", "arcilla %"] },
    { id: "k", nombre: "K intercambiable", unidad: "ppm", capa: "0–20 cm", min: 0, max: 3000, dec: 0, alias: ["k", "potasio", "k (ppm)", "potassium", "potasium"] },
  ];
  const variable = (id) => VARIABLES.find((v) => v.id === id);

  // ---------- CSV ----------
  function leerCSV(texto) {
    texto = texto.replace(/^\uFEFF/, "");
    const primera = texto.split(/\r?\n/)[0] || "";
    const sep = [";", "\t", ","].map((s) => [s, primera.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const filas = [];
    let fila = [], campo = "", comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const ch = texto[i];
      if (comillas) {
        if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
        else if (ch === '"') comillas = false;
        else campo += ch;
      } else if (ch === '"') comillas = true;
      else if (ch === sep) { fila.push(campo); campo = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && texto[i + 1] === "\n") i++;
        fila.push(campo); campo = "";
        if (fila.some((c) => c.trim() !== "")) filas.push(fila);
        fila = [];
      } else campo += ch;
    }
    fila.push(campo);
    if (fila.some((c) => c.trim() !== "")) filas.push(fila);
    return filas;
  }
  function escribirCSV(filas) {
    const celda = (v) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return "\uFEFF" + filas.map((f) => f.map(celda).join(";")).join("\r\n") + "\r\n";
  }
  const normalizar = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

  // Resultados de laboratorio: busca la columna de etiqueta y las de cada
  // variable (por nombre). Devuelve { filas: [{etiqueta, valores}], columnas, errores }.
  function leerLaboratorio(texto) {
    const filas = leerCSV(texto);
    if (filas.length < 2) return { filas: [], columnas: {}, errores: ["El archivo no tiene filas de datos."] };
    // Los encabezados se comparan sin espacios, signos ni unidades:
    // "P Bray (ppm)", "p_bray" y "PBRAY" son la misma columna.
    const compacto = (s) => normalizar(s).replace(/[^a-z0-9]/g, "");
    const sinUnidad = (s) => compacto(s).replace(/(ppm|mgkg|kgha|porcentaje)$/, "");
    const enc = filas[0].map((h) => [compacto(h), sinUnidad(h)]);
    const coincide = (h, nombres) => nombres.some((n) => h[0] === compacto(n) || h[1] === compacto(n));
    const iEtq = enc.findIndex((h) => coincide(h, ["etiqueta", "label", "muestra", "id", "codigo", "sample", "nombre", "name"]));
    const columnas = {};
    for (const v of VARIABLES) {
      const i = enc.findIndex((h, k) => k !== iEtq && !Object.values(columnas).includes(k) && coincide(h, [v.id, ...v.alias]));
      if (i >= 0) columnas[v.id] = i;
    }
    const errores = [];
    if (iEtq < 0) errores.push("Falta la columna de etiqueta (etiqueta, muestra o label).");
    if (!Object.keys(columnas).length) errores.push("No se reconoció ninguna columna de análisis (bray, n020, mo, ph, arcilla…).");
    if (errores.length) return { filas: [], columnas, errores };
    const res = [];
    for (const f of filas.slice(1)) {
      const etiqueta = (f[iEtq] || "").trim();
      if (!etiqueta) continue;
      const valores = {};
      for (const [id, i] of Object.entries(columnas)) {
        const x = leerNumero(f[i]);
        const def = variable(id);
        if (x === null) continue;
        if (!isFinite(x) || x < def.min || x > def.max) { errores.push(`${etiqueta}: ${def.nombre} inválido (${f[i]}).`); continue; }
        valores[id] = x;
      }
      res.push({ etiqueta, valores });
    }
    return { filas: res, columnas, errores };
  }

  // ---------- KML / GeoJSON ----------
  function coordsKML(texto) {
    return texto.trim().split(/\s+/).map((t) => t.split(",").map(Number)).filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1])).map((c) => [c[0], c[1]]);
  }
  // Devuelve [{tipo: "poligono"|"punto", nombre, descripcion, props, anillos | coord}].
  function leerKML(texto) {
    const doc = new DOMParser().parseFromString(texto, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("El archivo KML no se pudo leer.");
    const res = [];
    const hijo = (el, nombre) => Array.from(el.children).find((c) => c.localName === nombre);
    const todos = (el, nombre) => Array.from(el.getElementsByTagNameNS("*", nombre));
    for (const pm of todos(doc, "Placemark")) {
      const nombre = (hijo(pm, "name")?.textContent || "").trim();
      const descripcion = (hijo(pm, "description")?.textContent || "").trim();
      const props = {};
      for (const d of todos(pm, "Data")) props[d.getAttribute("name")] = (hijo(d, "value")?.textContent || "").trim();
      for (const d of todos(pm, "SimpleData")) props[d.getAttribute("name")] = d.textContent.trim();
      for (const pol of todos(pm, "Polygon")) {
        const ext = pol.getElementsByTagNameNS("*", "outerBoundaryIs")[0];
        if (!ext) continue;
        const anillos = [abrir(coordsKML(ext.getElementsByTagNameNS("*", "coordinates")[0]?.textContent || ""))];
        for (const h of Array.from(pol.getElementsByTagNameNS("*", "innerBoundaryIs"))) {
          anillos.push(abrir(coordsKML(h.getElementsByTagNameNS("*", "coordinates")[0]?.textContent || "")));
        }
        if (anillos[0].length >= 3) res.push({ tipo: "poligono", nombre, descripcion, props, anillos: anillos.filter((a) => a.length >= 3) });
      }
      for (const pt of todos(pm, "Point")) {
        const c = coordsKML(pt.getElementsByTagNameNS("*", "coordinates")[0]?.textContent || "");
        if (c.length) res.push({ tipo: "punto", nombre, descripcion, props, coord: c[0] });
      }
    }
    return res;
  }
  function leerGeoJSON(obj) {
    const res = [];
    const nombreDe = (p) => {
      if (!p) return "";
      for (const k of ["nombre", "name", "Name", "NOMBRE", "ambiente", "Ambiente", "AMBIENTE", "zona", "Zona", "clase", "label", "etiqueta", "id"]) if (p[k] !== undefined && p[k] !== null) return String(p[k]);
      return "";
    };
    const geom = (g, props) => {
      if (!g) return;
      const nombre = nombreDe(props);
      if (g.type === "Polygon") res.push({ tipo: "poligono", nombre, props: props || {}, anillos: g.coordinates.map((a) => abrir(a.map((c) => [c[0], c[1]]))).filter((a) => a.length >= 3) });
      else if (g.type === "MultiPolygon") g.coordinates.forEach((pol) => geom({ type: "Polygon", coordinates: pol }, props));
      else if (g.type === "Point") res.push({ tipo: "punto", nombre, props: props || {}, coord: [g.coordinates[0], g.coordinates[1]] });
      else if (g.type === "MultiPoint") g.coordinates.forEach((c) => geom({ type: "Point", coordinates: c }, props));
      else if (g.type === "GeometryCollection") g.geometries.forEach((x) => geom(x, props));
    };
    if (obj.type === "FeatureCollection") obj.features.forEach((f) => geom(f.geometry, f.properties));
    else if (obj.type === "Feature") geom(obj.geometry, obj.properties);
    else geom(obj, {});
    return res;
  }

  // ---------- ZIP (para KMZ) ----------
  async function leerZip(buffer) {
    const dv = new DataView(buffer);
    let fin = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) throw new Error("El archivo no es un ZIP/KMZ válido.");
    const total = dv.getUint16(fin + 10, true);
    let p = dv.getUint32(fin + 16, true);
    const archivos = [];
    for (let k = 0; k < total; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const metodo = dv.getUint16(p + 10, true);
      const tam = dv.getUint32(p + 20, true);
      const ln = dv.getUint16(p + 28, true), le = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const nombre = new TextDecoder().decode(new Uint8Array(buffer, p + 46, ln));
      archivos.push({ nombre, metodo, tam, local });
      p += 46 + ln + le + lc;
    }
    const leer = async (a) => {
      const ln = dv.getUint16(a.local + 26, true), le = dv.getUint16(a.local + 28, true);
      const datos = new Uint8Array(buffer, a.local + 30 + ln + le, a.tam);
      if (a.metodo === 0) return datos;
      if (a.metodo !== 8) throw new Error("Compresión ZIP no admitida.");
      const ds = new DecompressionStream("deflate-raw");
      const r = new Response(new Blob([datos]).stream().pipeThrough(ds));
      return new Uint8Array(await r.arrayBuffer());
    };
    return { archivos, leer };
  }

  // Lee un archivo de lote/ambientes/puntos: KML, KMZ o GeoJSON.
  async function leerArchivoGeo(nombre, buffer) {
    const ext = nombre.toLowerCase().split(".").pop();
    if (ext === "kmz" || ext === "zip") {
      const z = await leerZip(buffer);
      const kml = z.archivos.find((a) => /\.kml$/i.test(a.nombre));
      if (kml) return leerKML(new TextDecoder().decode(await z.leer(kml)));
      const gj = z.archivos.find((a) => /\.(geo)?json$/i.test(a.nombre));
      if (gj) return leerGeoJSON(JSON.parse(new TextDecoder().decode(await z.leer(gj))));
      if (z.archivos.some((a) => /\.shp$/i.test(a.nombre))) throw new Error("Los Shapefile no se leen todavía: convertirlo a KML o GeoJSON (por ejemplo en QGIS).");
      throw new Error("El ZIP no contiene un KML ni un GeoJSON.");
    }
    const texto = new TextDecoder().decode(buffer);
    if (ext === "kml") return leerKML(texto);
    if (ext === "geojson" || ext === "json") return leerGeoJSON(JSON.parse(texto));
    if (/^\s*</.test(texto)) return leerKML(texto);
    return leerGeoJSON(JSON.parse(texto));
  }

  // ---------- KML de salida ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kmlColor = (hex, alfa) => { // #rrggbb -> aabbggrr
    const h = (hex || "#ffffff").replace("#", "");
    return alfa + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2);
  };
  // capas: [{ nombre, poligonos: [{nombre, anillos, color, datos}], puntos: [{nombre, coord, color, datos}] }]
  function escribirKML(titulo, capas) {
    const estilos = new Set();
    const anillo = (a) => a.concat([a[0]]).map((c) => `${c[0].toFixed(8)},${c[1].toFixed(8)},0`).join(" ");
    const datos = (d) => (d && Object.keys(d).length
      ? `<ExtendedData>${Object.entries(d).map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join("")}</ExtendedData>` : "");
    let cuerpo = "";
    for (const capa of capas) {
      cuerpo += `<Folder><name>${esc(capa.nombre)}</name>`;
      for (const p of capa.poligonos || []) {
        const id = "pol" + (p.color || "#ffffff").replace("#", "");
        estilos.add(`<Style id="${id}"><LineStyle><color>${kmlColor(p.color, "ff")}</color><width>2</width></LineStyle><PolyStyle><color>${kmlColor(p.color, "40")}</color></PolyStyle></Style>`);
        cuerpo += `<Placemark><name>${esc(p.nombre)}</name><styleUrl>#${id}</styleUrl>${datos(p.datos)}<Polygon><outerBoundaryIs><LinearRing><coordinates>${anillo(p.anillos[0])}</coordinates></LinearRing></outerBoundaryIs>`
          + p.anillos.slice(1).map((h) => `<innerBoundaryIs><LinearRing><coordinates>${anillo(h)}</coordinates></LinearRing></innerBoundaryIs>`).join("")
          + `</Polygon></Placemark>`;
      }
      for (const p of capa.puntos || []) {
        const id = "pt" + (p.color || "#ffffff").replace("#", "");
        estilos.add(`<Style id="${id}"><IconStyle><color>${kmlColor(p.color, "ff")}</color><scale>0.8</scale></IconStyle></Style>`);
        cuerpo += `<Placemark><name>${esc(p.nombre)}</name><styleUrl>#${id}</styleUrl>${datos(p.datos)}<Point><coordinates>${p.coord[0].toFixed(8)},${p.coord[1].toFixed(8)},0</coordinates></Point></Placemark>`;
      }
      cuerpo += `</Folder>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(titulo)}</name>${[...estilos].join("")}${cuerpo}</Document></kml>\n`;
  }

  return {
    leerNumero, fmt, proyeccion, proyeccionDe, limites, distancia, rumbo,
    abrir, areaAnillo, perimetroAnillo, enAnillo, enPoligono, distBorde, areaPoligono, centroide, seAutocruza, medidas,
    haDentro, rumboLadoMasLargo, puntosPorHa, distanciaDePuntosPorHa,
    grilla, piquesEnGrilla, piquesAlAzar, ordenarVecinos, azar,
    estadisticas, nitratosKgHa, VARIABLES, variable,
    leerCSV, escribirCSV, leerLaboratorio, leerKML, leerGeoJSON, leerZip, leerArchivoGeo, escribirKML,
  };
})();

if (typeof module !== "undefined") module.exports = Geo;

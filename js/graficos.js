// SPDX-License-Identifier: GPL-3.0-or-later
// Calculadora de Fertilización · © 2026 Juan Manuel Vázquez
// Gráficos SVG livianos, sin librerías (la app tiene que andar sin conexión).

const Graficos = (() => {
  const NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, padre) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (padre) padre.appendChild(e);
    return e;
  }

  function color(nombre) {
    return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
  }

  // Marcas "lindas" para un eje entre 0 y max.
  function marcas(max, cantidad = 5) {
    if (!(max > 0)) return [0, 1];
    const bruto = max / cantidad;
    const pot = 10 ** Math.floor(Math.log10(bruto));
    const paso = [1, 2, 2.5, 5, 10].map((f) => f * pot).find((p) => p >= bruto);
    const res = [];
    for (let v = 0; v <= max + paso * 0.001; v += paso) res.push(+v.toFixed(10));
    if (res[res.length - 1] < max) res.push(+(res[res.length - 1] + paso).toFixed(10));
    return res;
  }

  // Números con coma decimal y sin separador de miles (1250,5), igual en
  // todos los teléfonos, sin depender de la configuración regional.
  const fmt = (v, dec = 1) => {
    if (v === null || v === undefined || !isFinite(v)) return "—";
    let t = Number(v).toFixed(dec);
    if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
    if (t === "-0") t = "0";
    return t.replace(".", ",");
  };

  // Prepara el lienzo y devuelve funciones de escala.
  function lienzo(svg, alto, xmin, xmax, ymax, opciones = {}) {
    svg.innerHTML = "";
    const ancho = opciones.anchoFijo || Math.max(svg.clientWidth || svg.parentNode.clientWidth || 320, 240);
    svg.setAttribute("viewBox", `0 0 ${ancho} ${alto}`);
    svg.setAttribute("height", alto);
    const m = { izq: 40, der: 10, arr: 10, aba: 28, ...opciones.margenes };
    // "ajustado": el eje llega apenas por encima del máximo (no se redondea
    // hacia arriba), para no dejar espacio vacío sobre el gráfico.
    let ym = marcas(ymax);
    let ytop = ym[ym.length - 1];
    if (opciones.ajustado) { ytop = ymax * 1.03; ym = ym.filter((v) => v <= ytop); }
    const sx = (x) => m.izq + ((x - xmin) / (xmax - xmin || 1)) * (ancho - m.izq - m.der);
    const sy = (y) => alto - m.aba - (y / ytop) * (alto - m.arr - m.aba);
    const ejes = el("g", {}, svg);
    for (const y of ym) {
      el("line", { x1: m.izq, x2: ancho - m.der, y1: sy(y), y2: sy(y), stroke: "#e3e8e4" }, ejes);
      const t = el("text", { x: m.izq - 4, y: sy(y) + 4, "text-anchor": "end" }, ejes);
      t.textContent = fmt(y, 2);
    }
    if ((opciones.ajustado || opciones.unidadEnEje) && opciones.etqY) {
      // Sin lugar arriba: la unidad va junto al número más alto del eje.
      const ultimo = ejes.querySelectorAll("text");
      if (ultimo.length) ultimo[ultimo.length - 1].textContent += " " + opciones.etqY;
    } else if (opciones.etqY) {
      const t = el("text", { x: 4, y: m.arr + 2, "text-anchor": "start", "dominant-baseline": "hanging" }, ejes);
      t.textContent = opciones.etqY;
    }
    return { ancho, alto, m, sx, sy, ytop, ejes };
  }

  function ejeX(c, xmin, xmax, sufijo = " m") {
    const rango = xmax - xmin;
    const xs = marcas(rango, Math.max(3, Math.floor(c.ancho / 70)));
    const paso = xs[1] - xs[0];
    const inicio = Math.ceil(xmin / paso) * paso;
    for (let x = inicio; x <= xmax + 1e-9; x += paso) {
      const t = el("text", { x: c.sx(x), y: c.alto - c.m.aba + 16, "text-anchor": "middle" }, c.ejes);
      t.textContent = fmt(+x.toFixed(6), 2) + sufijo;
    }
    el("line", { x1: c.m.izq, x2: c.ancho - c.m.der, y1: c.sy(0), y2: c.sy(0), stroke: "#9aa59d" }, c.ejes);
  }

  // ---------- Pasadas superpuestas ----------
  // Capas, de atrás hacia adelante: suma total (amarillo), pasadas vecinas
  // completas (rojo y azul) y pasada central (verde). Así se ve el perfil
  // entero de cada pasada y el amarillo es lo que la suma agrega por encima.
  // datos: resultado de Motor.graficoPasadas + { d, w, ciclo: [x0, x1], media,
  //        etqY, alto, marcada (índice de barra), onClick(índice) }
  function pasadas(svg, datos) {
    const { barras, d } = datos;
    const xmin = barras[0].x - d / 2, xmax = barras[barras.length - 1].x + d / 2;
    const ymax = Math.max(...barras.map((b) => b.total), 0.001);
    const c = lienzo(svg, datos.alto || 240, xmin, xmax, ymax,
      { etqY: datos.etqY, ajustado: true, margenes: { arr: 4, aba: 20 }, anchoFijo: datos.anchoFijo });
    // Ciclo evaluado (sombreado)
    if (datos.ciclo) {
      el("rect", { x: c.sx(datos.ciclo[0]), y: c.m.arr, width: c.sx(datos.ciclo[1]) - c.sx(datos.ciclo[0]),
        height: c.sy(0) - c.m.arr, fill: "#000", "fill-opacity": 0.05 }, c.ejes);
    }
    ejeX(c, xmin, xmax);
    const anchoBarra = Math.max(c.sx(xmin + d) - c.sx(xmin) - (d * 40 > 1 ? 1 : 0), 0.8);
    const colores = { izquierda: color("--p-izq"), centro: color("--p-cen"), derecha: color("--p-der") };
    const amarillo = color("--p-suma");
    const g = el("g", {}, svg);
    const barra = (x, v, fill) => {
      if (v > 1e-9) el("rect", { x, y: c.sy(v), width: anchoBarra, height: c.sy(0) - c.sy(v), fill }, g);
    };
    for (const b of barras) {
      const x = c.sx(b.x) - anchoBarra / 2;
      barra(x, b.total, amarillo);
      barra(x, b.izq, colores.izquierda);
      barra(x, b.der, colores.derecha);
      barra(x, b.cen, colores.centro);
    }
    if (datos.marcada != null && barras[datos.marcada]) {
      const b = barras[datos.marcada], x = c.sx(b.x) - anchoBarra / 2;
      el("rect", { x: x - 1.5, y: c.sy(b.total) - 1.5, width: anchoBarra + 3, height: c.sy(0) - c.sy(b.total) + 1.5,
        fill: "none", stroke: "#111", "stroke-width": 2 }, g);
    }
    // Centros de pasada
    for (const [k, col] of [[-1, colores.izquierda], [0, colores.centro], [1, colores.derecha]]) {
      const x = c.sx(k * datos.w);
      el("line", { x1: x, x2: x, y1: c.m.arr, y2: c.sy(0), stroke: col, "stroke-dasharray": "4 3", "stroke-width": 1.5 }, g);
    }
    if (datos.media > 0) {
      el("line", { x1: c.m.izq, x2: c.ancho - c.m.der, y1: c.sy(datos.media), y2: c.sy(datos.media),
        stroke: "#333", "stroke-dasharray": "6 4" }, g);
    }
    // Zona de toque: elige la barra más cercana.
    if (datos.onClick) {
      const z = el("rect", { x: c.m.izq, y: 0, width: c.ancho - c.m.izq - c.m.der, height: c.alto,
        fill: "transparent", style: "cursor:pointer" }, svg);
      z.addEventListener("click", (ev) => {
        const r = svg.getBoundingClientRect();
        const px = ((ev.clientX - r.left) / r.width) * c.ancho;
        let mejor = 0;
        barras.forEach((b, i) => { if (Math.abs(c.sx(b.x) - px) < Math.abs(c.sx(barras[mejor].x) - px)) mejor = i; });
        datos.onClick(mejor);
      });
    }
  }

  // ---------- Curva de CV en función del ancho ----------
  // datos: { series: [{ nombre, color, puntos: [{w, cv}], trazo }], limites: [bueno, aceptable],
  //          wActual, onClick(w) }
  // Fondo en tres franjas: verde (bueno), amarillo (aceptable) y rojo (malo).
  function curvaCV(svg, datos) {
    const [bueno, aceptable] = datos.limites;
    const todos = datos.series.flatMap((s) => s.puntos);
    const xmin = Math.min(...todos.map((p) => p.w)), xmax = Math.max(...todos.map((p) => p.w));
    const ymax = Math.min(Math.max(...todos.map((p) => p.cv).filter(isFinite), aceptable * 1.4), 100);
    const c = lienzo(svg, datos.alto || 260, xmin, xmax, ymax, { etqY: "%", unidadEnEje: true, anchoFijo: datos.anchoFijo });
    ejeX(c, xmin, xmax);
    const franja = (y0, y1, fill) => el("rect", { x: c.m.izq, y: c.sy(Math.min(y1, c.ytop)), width: c.ancho - c.m.izq - c.m.der,
      height: Math.max(c.sy(y0) - c.sy(Math.min(y1, c.ytop)), 0), fill, "fill-opacity": 0.13 }, c.ejes);
    franja(0, bueno, color("--cv-bueno"));
    franja(bueno, aceptable, color("--cv-medio"));
    franja(aceptable, c.ytop, color("--cv-malo"));
    const g = el("g", {}, svg);
    for (const s of datos.series) {
      const pts = s.puntos.filter((p) => isFinite(p.cv))
        .map((p) => `${c.sx(p.w).toFixed(1)},${c.sy(Math.min(p.cv, c.ytop)).toFixed(1)}`).join(" ");
      el("polyline", { points: pts, fill: "none", stroke: s.color, "stroke-width": s.trazo || 2.5,
        "stroke-dasharray": s.guiones || "", "stroke-linejoin": "round" }, g);
    }
    if (datos.wActual != null) {
      const x = c.sx(datos.wActual);
      el("line", { x1: x, x2: x, y1: c.m.arr, y2: c.sy(0), stroke: "#333", "stroke-width": 1.5 }, g);
    }
    if (datos.onClick) {
      const z = el("rect", { x: c.m.izq, y: 0, width: c.ancho - c.m.izq - c.m.der, height: c.alto,
        fill: "transparent", style: "cursor:crosshair" }, g);
      z.addEventListener("click", (ev) => {
        const r = svg.getBoundingClientRect();
        const px = ((ev.clientX - r.left) / r.width) * c.ancho;
        const w = xmin + ((px - c.m.izq) / (c.ancho - c.m.izq - c.m.der)) * (xmax - xmin);
        datos.onClick(Math.min(Math.max(w, xmin), xmax));
      });
    }
  }

  // ---------- Perfil de una pasada (para el informe) ----------
  // datos: { valores, interpoladas, d, alto, anchoFijo }
  function perfil(svg, datos) {
    const { valores, interpoladas, d } = datos;
    const n = valores.length;
    const pos = Motor.posiciones(n, d);
    const xmin = pos[0] - d / 2, xmax = pos[n - 1] + d / 2;
    const ymax = Math.max(...valores.map((v) => v ?? 0), 0.001);
    const c = lienzo(svg, datos.alto || 180, xmin, xmax, ymax,
      { etqY: "g", ajustado: true, margenes: { arr: 4, aba: 20 }, anchoFijo: datos.anchoFijo });
    ejeX(c, xmin, xmax);
    const anchoBarra = Math.max(c.sx(xmin + d) - c.sx(xmin) - 2, 1);
    valores.forEach((v, i) => {
      if (!(v > 0)) return;
      el("rect", { x: c.sx(pos[i]) - anchoBarra / 2, y: c.sy(v), width: anchoBarra, height: c.sy(0) - c.sy(v),
        fill: interpoladas[i] ? color("--interp") : color("--p-cen") }, svg);
    });
  }

  // ---------- Esquema de la distancia entre cajas ----------
  function esquemaCajas(svg) {
    svg.innerHTML = "";
    svg.setAttribute("viewBox", "0 0 300 70");
    const verde = color("--verde");
    for (const x of [40, 140, 240]) {
      el("rect", { x: x - 22, y: 18, width: 44, height: 26, rx: 3, fill: "#fff", stroke: "#555" }, svg);
      el("line", { x1: x, x2: x, y1: 12, y2: 50, stroke: verde, "stroke-dasharray": "3 2" }, svg);
    }
    el("line", { x1: 40, x2: 140, y1: 60, y2: 60, stroke: verde, "stroke-width": 2, "marker-end": "", }, svg);
    for (const x of [40, 140]) el("line", { x1: x, x2: x, y1: 55, y2: 65, stroke: verde, "stroke-width": 2 }, svg);
    const t = el("text", { x: 90, y: 56, "text-anchor": "middle", fill: verde, "font-size": 11 }, svg);
    t.textContent = "centro a centro";
    const t2 = el("text", { x: 190, y: 12, "text-anchor": "middle", fill: "#999", "font-size": 10 }, svg);
    t2.textContent = "(no el hueco entre cajas)";
  }

  // ---------- Ilustraciones de la Ayuda ----------
  // Esquemas de ejemplo, no datos de un ensayo. Llevan viewBox fijo porque se
  // dibujan con la Ayuda oculta, cuando todavía no hay ancho para medir.
  const PERFILES_TIPICOS = {
    correcto: [1, 3, 6, 9, 10, 10.5, 10.5, 10.5, 10.5, 10.5, 10.5, 10.5, 10, 9, 6, 3, 1],
    asimetrico: [1, 2, 4, 7, 10, 12, 12.5, 12, 11, 10, 8.5, 7, 5.5, 4, 2.5, 1.5, 0.5],
    pozo: [1, 3, 7, 11, 12.5, 12, 9.5, 6.5, 5, 6.5, 9.5, 12, 12.5, 11, 7, 3, 1],
    triangular: [0, 0, 0, 1, 3, 5.5, 8, 10.5, 12.5, 10.5, 8, 5.5, 3, 1, 0, 0, 0],
    colas: [1, 1.5, 2, 2.5, 3, 5, 9, 12, 12.5, 12, 9, 5, 3, 2.5, 2, 1.5, 1],
  };

  function perfilTipico(svg, tipo) {
    const valores = PERFILES_TIPICOS[tipo];
    svg.innerHTML = "";
    svg.setAttribute("viewBox", "0 0 300 80");
    const paso = 300 / valores.length, escala = 70 / 13;
    valores.forEach((v, i) => {
      if (v > 0) el("rect", { x: i * paso + 1, y: 76 - v * escala, width: paso - 2, height: v * escala, fill: color("--p-cen") }, svg);
    });
    el("line", { x1: 0, x2: 300, y1: 76.5, y2: 76.5, stroke: "#9aa59d" }, svg);
  }

  // Vista desde arriba: la máquina ya pasó la fila y el producto cae detrás.
  function esquemaEnsayo(svg) {
    svg.innerHTML = "";
    svg.setAttribute("viewBox", "0 0 320 222");
    const verde = color("--verde");
    const texto = (x, y, cadena, ancla = "middle") => {
      el("text", { x, y, "text-anchor": ancla }, svg).textContent = cadena;
    };
    el("path", { d: "M160 122 L6 158 Q160 192 314 158 Z", fill: color("--p-cen"), "fill-opacity": 0.16 }, svg);
    // Tractor: ruedas chicas adelante, grandes atrás, capot angosto y cabina.
    for (const x of [140, 171]) el("rect", { x, y: 10, width: 9, height: 18, rx: 2, fill: "#444" }, svg);
    for (const x of [130, 177]) el("rect", { x, y: 44, width: 13, height: 34, rx: 3, fill: "#444" }, svg);
    el("line", { x1: 144, x2: 176, y1: 19, y2: 19, stroke: "#444", "stroke-width": 3 }, svg);
    el("line", { x1: 138, x2: 182, y1: 61, y2: 61, stroke: "#444", "stroke-width": 4 }, svg);
    el("rect", { x: 151, y: 4, width: 18, height: 42, rx: 4, fill: verde }, svg);
    el("rect", { x: 146, y: 42, width: 28, height: 36, rx: 4, fill: color("--verde-osc") }, svg);
    el("rect", { x: 149, y: 45, width: 22, height: 8, rx: 2, fill: "#cfe3f5" }, svg);
    // Tres puntos y fertilizadora: tolva y dos discos con paletas.
    el("path", { d: "M152 78 L148 90 M168 78 L172 90", stroke: "#444", "stroke-width": 2.5, fill: "none" }, svg);
    el("rect", { x: 134, y: 90, width: 52, height: 24, rx: 2, fill: "#f4f1e8", stroke: "#555" }, svg);
    el("path", { d: "M134 90 L148 100 H172 L186 90 M134 114 L148 104 H172 L186 114", stroke: "#555", fill: "none" }, svg);
    el("rect", { x: 148, y: 100, width: 24, height: 4, fill: "#555" }, svg);
    for (const x of [147, 173]) {
      el("circle", { cx: x, cy: 122, r: 9, fill: "#fff", stroke: "#555" }, svg);
      el("path", { d: `M${x - 7} 122 H${x + 7} M${x} 115 V129`, stroke: "#555", "stroke-width": 1.5 }, svg);
    }
    el("line", { x1: 214, x2: 214, y1: 70, y2: 34, stroke: "#333", "stroke-width": 2 }, svg);
    el("path", { d: "M214 26 L208 36 L220 36 Z", fill: "#333" }, svg);
    texto(224, 46, "Sentido", "start");
    texto(224, 60, "de avance", "start");
    for (let i = 0; i < 11; i++) {
      el("rect", { x: 21 + i * 26, y: 158, width: 18, height: 14, rx: 2, fill: "#fff", stroke: "#555" }, svg);
    }
    el("line", { x1: 30, x2: 56, y1: 150, y2: 150, stroke: verde, "stroke-width": 2 }, svg);
    for (const x of [30, 56]) el("line", { x1: x, x2: x, y1: 145, y2: 155, stroke: verde, "stroke-width": 2 }, svg);
    texto(30, 141, "centro a centro", "start");
    texto(21, 186, "Caja 1", "start");
    texto(299, 186, "Última caja", "end");
    el("line", { x1: 21, x2: 299, y1: 195, y2: 195, stroke: "#555" }, svg);
    for (const x of [21, 299]) el("line", { x1: x, x2: x, y1: 190, y2: 200, stroke: "#555" }, svg);
    texto(160, 214, "Las cajas cubren todo el ancho, con las colas");
  }

  // Continuo: espiral cuadrada. Alternado: ida y vuelta.
  function iconoRecorrido(svg, tipo) {
    svg.innerHTML = "";
    svg.setAttribute("viewBox", "0 0 100 80");
    const trazo = "currentColor";
    const camino = tipo === "continuo"
      ? { d: "M6 74 H94 V6 H18 V62 H82 V18 H30 V50 H70 V30 H50", punta: "M38 30 L50 24 V36 Z" }
      : { d: "M14 74 V6 H38 V74 H62 V6 H86 V62", punta: "M86 76 L80 62 H92 Z" };
    el("path", { d: camino.d, fill: "none", stroke: trazo, "stroke-width": 6, "stroke-linejoin": "round" }, svg);
    el("path", { d: camino.punta, fill: trazo }, svg);
  }

  function curvaEjemplo(svg) {
    const puntos = [[4, 3], [6, 4], [8, 6], [10, 9], [12, 8], [14, 7], [16, 9], [18, 12], [20, 15],
      [22, 21], [24, 29], [26, 38], [28, 47]].map(([w, cv]) => ({ w, cv }));
    curvaCV(svg, { series: [{ color: color("--p-der"), puntos }], limites: [15, 25], wActual: 20, alto: 180, anchoFijo: 320 });
    const x = 40 + ((20 - 4) / 24) * 270;
    el("text", { x: x - 5, y: 24, "text-anchor": "end" }, svg).textContent = "Ancho elegido";
  }

  return { pasadas, curvaCV, perfil, esquemaCajas, perfilTipico, esquemaEnsayo, iconoRecorrido, curvaEjemplo, fmt };
})();

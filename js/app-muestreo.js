// SPDX-License-Identifier: GPL-3.0-or-later
// Calculadora de Fertilización · © 2026 Juan Manuel Vázquez
// Pestaña Muestreo del módulo Recomendación y costos: lotes, ambientes, diseño
// del muestreo (grilla o compuestas por ambiente), trabajo a campo con GPS,
// resultados del laboratorio y resumen por ambiente, que pasa a la pestaña Lote.
// Los cálculos están en geo.js; el mapa, en mapa.js.

(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const fmt = Geo.fmt;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const r8 = (c) => [Math.round(c[0] * 1e8) / 1e8, Math.round(c[1] * 1e8) / 1e8];
  const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const fmtSig = (v) => (!isFinite(v) ? "" : v >= 10 ? fmt(v, 1) : v >= 1 ? fmt(v, 2) : fmt(v, 3));
  const fecha = (t) => new Date(t).toLocaleDateString("es-AR");
  const hora = (t) => new Date(t).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });

  const COLORES = ["#e53935", "#43a047", "#fdd835", "#1e88e5", "#fb8c00", "#8e24aa", "#00acc1", "#d81b60", "#7cb342", "#6d4c41"];
  const LIMITE_PUNTOS = 3000;

  // ---------- Guardado ----------
  const CLAVE = "muestreo.datos", CLAVE_CONF = "muestreo.conf";
  const leer = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? def; } catch (e) { return def; } };
  let datos = leer(CLAVE, null) || { lotes: [] };
  const conf = Object.assign({ fuente: "satelite", radio: 5, vibrar: true }, leer(CLAVE_CONF, {}));
  let tGuardar = null;
  function guardar(ya) {
    clearTimeout(tGuardar);
    const hacer = () => {
      try { localStorage.setItem(CLAVE, JSON.stringify(datos)); }
      catch (e) { toast("No se pudo guardar: el almacenamiento está lleno."); }
    };
    if (ya) hacer(); else tGuardar = setTimeout(hacer, 250);
  }
  const guardarConf = () => localStorage.setItem(CLAVE_CONF, JSON.stringify(conf));
  window.addEventListener("pagehide", () => guardar(true));
  document.addEventListener("visibilitychange", () => { if (document.hidden) guardar(true); });

  // ---------- Estado de la pantalla ----------
  const ui = { pantalla: "inicio", loteId: null, pestana: "lote", dibujo: null, edicion: null, sel: null, ambSel: null, colorVar: "bray", seguir: false };
  const gps = { watch: null, pos: null, prec: null, rumbo: null, vel: null, t: 0, error: null };
  let mapa = null;

  const lote = () => datos.lotes.find((l) => l.id === ui.loteId) || null;
  const muestreo = (L = lote()) => (L && L.muestreos.length ? L.muestreos[Math.min(L.activo || 0, L.muestreos.length - 1)] : null);
  const tieneContorno = (L) => L && L.anillos.length && L.anillos[0].length >= 3;
  const tomadas = (m) => (m ? m.puntos.filter((p) => p.toma).length : 0);
  // Superficie del ambiente dentro del lote (un ambiente puede estar dibujado un poco más grande).
  const haAmb = (L, a) => Geo.haDentro(a.anillos, L.anillos);

  // ---------- Avisos ----------
  // Mismo aviso que el resto de la app, con duración variable.
  let tToast = null;
  function toast(texto, ms = 2600) {
    const t = $("#toast");
    t.textContent = texto; t.classList.add("ver");
    clearTimeout(tToast); tToast = setTimeout(() => t.classList.remove("ver"), ms);
  }
  // Diálogo genérico. Devuelve el valor del botón elegido (null si se cierra).
  function dialogo({ titulo, html = "", botones = [{ texto: "Aceptar", valor: true }], columna = false, alAbrir, alCerrar }) {
    return new Promise((res) => {
      const d = $("#m-dlg");
      d.innerHTML = `<form method="dialog">${titulo ? `<h2>${titulo}</h2>` : ""}<div class="dlg-cuerpo">${html}</div>
        <div class="dlg-botones${columna ? " columna" : ""}">${botones.map((b, i) => `<button class="btn ${b.clase || ""}" value="${i}">${b.texto}</button>`).join("")}</div></form>`;
      d.returnValue = "";
      d.onclose = () => {
        const i = d.returnValue;
        const valor = i === "" ? null : botones[+i] ? botones[+i].valor : null;
        if (alCerrar) alCerrar(d, valor);
        res(valor);
      };
      d.showModal();
      if (alAbrir) alAbrir(d);
    });
  }
  const confirmar = (titulo, html, si = "Sí", clase = "") =>
    dialogo({ titulo, html, botones: [{ texto: "Cancelar", valor: false, clase: "sec" }, { texto: si, valor: true, clase }] });
  function pedirTexto(titulo, inicial = "", etiqueta = "Nombre") {
    let texto = null;
    return dialogo({
      titulo,
      html: `<label class="campo"><span>${etiqueta}</span><input type="text" id="dlg-texto" maxlength="60" value="${esc(inicial)}"></label>`,
      botones: [{ texto: "Cancelar", valor: false, clase: "sec" }, { texto: "Aceptar", valor: true }],
      alAbrir: (d) => { const i = $("#dlg-texto", d); i.focus(); i.select(); },
      alCerrar: (d, v) => { if (v) texto = $("#dlg-texto", d).value.trim(); },
    }).then(() => texto);
  }

  // ---------- Archivos ----------
  function guardarArchivo(nombre, contenido, mime) {
    if (window.AndroidApp && window.AndroidApp.guardarArchivo) { window.AndroidApp.guardarArchivo(nombre, contenido, mime); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([contenido], { type: mime }));
    a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function elegirArchivo(accept) {
    return new Promise((res) => {
      const inp = $("#m-archivo");
      inp.value = ""; inp.accept = accept;
      inp.onchange = () => res(inp.files[0] || null);
      inp.click();
    });
  }
  const nombreArchivo = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "lote";

  // ================= INICIO =================
  function miniatura(L) {
    if (!tieneContorno(L)) return `<svg viewBox="0 0 54 54"></svg>`;
    const pr = Geo.proyeccionDe(L.anillos);
    const xy = L.anillos.map((a) => a.map(pr.a));
    const b = Geo.limites(xy);
    const e = 44 / Math.max(b.x1 - b.x0, b.y1 - b.y0, 1);
    const ox = 27 - ((b.x0 + b.x1) / 2) * e, oy = 27 + ((b.y0 + b.y1) / 2) * e;
    const d = (a) => "M" + a.map((p) => `${(ox + p[0] * e).toFixed(1)},${(oy - p[1] * e).toFixed(1)}`).join("L") + "Z";
    const ambs = L.ambientes.map((a) => `<path d="${a.anillos.map((r) => d(r.map(pr.a))).join("")}" fill="${a.color}" fill-opacity=".55"/>`).join("");
    return `<svg viewBox="0 0 54 54">${ambs}<path d="${xy.map(d).join("")}" fill="none" stroke="#5d4037" stroke-width="2" fill-rule="evenodd"/></svg>`;
  }
  function dibujarInicio() {
    const lista = $("#m-lista");
    if (!datos.lotes.length) {
      lista.innerHTML = `<div class="tarjeta vacio"><p><b>Todavía no hay lotes.</b></p>
        <p class="ayuda">Un lote se dibuja sobre el mapa satelital, se recorre con el GPS o se importa de un archivo KML, KMZ o GeoJSON (por ejemplo, exportado de Soil Sampler, Google Earth o QGIS).</p></div>`;
      return;
    }
    lista.innerHTML = datos.lotes.map((L) => {
      const med = Geo.medidas(L.anillos);
      const m = muestreo(L);
      const estado = m ? `${tomadas(m)}/${m.puntos.length} puntos tomados` : "sin muestreo";
      return `<button class="tarjeta lote-item" data-lote="${L.id}">${miniatura(L)}<span><b>${esc(L.nombre)}</b>
        <small>${fmt(med.ha, 1)} ha · ${L.ambientes.length} ambiente${L.ambientes.length === 1 ? "" : "s"} · ${estado}</small></span></button>`;
    }).join("");
    $$("[data-lote]", lista).forEach((b) => b.addEventListener("click", () => abrirLote(b.dataset.lote)));
  }

  function loteNuevo(nombre) {
    return { id: id(), nombre, creado: Date.now(), anillos: [], ambientes: [], muestreos: [], activo: 0 };
  }
  $("#m-nuevo").addEventListener("click", async () => {
    const nombre = await pedirTexto("Nuevo lote", `Lote ${datos.lotes.length + 1}`);
    if (!nombre) return;
    const L = loteNuevo(nombre);
    datos.lotes.push(L);
    guardar();
    abrirLote(L.id, true);
  });
  $("#m-importar").addEventListener("click", importarLote);

  async function leerGeo(archivo) {
    try {
      return await Geo.leerArchivoGeo(archivo.name, await archivo.arrayBuffer());
    } catch (e) {
      dialogo({ titulo: "No se pudo leer el archivo", html: `<p>${esc(e.message || e)}</p>` });
      return null;
    }
  }

  async function importarLote() {
    const archivo = await elegirArchivo(".kml,.kmz,.geojson,.json,.zip");
    if (!archivo) return;
    const fs = await leerGeo(archivo);
    if (!fs) return;
    const pols = fs.filter((f) => f.tipo === "poligono");
    const pts = fs.filter((f) => f.tipo === "punto");
    if (!pols.length) { dialogo({ titulo: "Sin polígonos", html: "<p>El archivo no tiene ningún polígono para usar como lote.</p>" }); return; }
    const base = archivo.name.replace(/\.[^.]+$/, "");
    let modo = "uno";
    if (pols.length > 1) {
      modo = await dialogo({
        titulo: `${pols.length} polígonos`, columna: true,
        html: "<p>¿Cómo se usan los polígonos del archivo?</p>",
        botones: [
          { texto: "El más grande es el lote; los demás, sus ambientes", valor: "ambientes" },
          { texto: "Un lote por cada polígono", valor: "varios" },
          { texto: "Cancelar", valor: null, clase: "sec" },
        ],
      });
      if (!modo) return;
    }
    const nuevos = [];
    if (modo === "varios") {
      pols.forEach((p, i) => { const L = loteNuevo(p.nombre || `${base} ${i + 1}`); L.anillos = p.anillos; nuevos.push(L); });
    } else {
      const orden = pols.map((p) => ({ p, ha: Geo.medidas(p.anillos).ha })).sort((a, b) => b.ha - a.ha);
      const L = loteNuevo(orden[0].p.nombre && !/^\d+$/.test(orden[0].p.nombre) ? orden[0].p.nombre : base);
      L.anillos = orden[0].p.anillos;
      if (modo === "ambientes") orden.slice(1).forEach((o, i) => L.ambientes.push({ id: id(), nombre: o.p.nombre || `Ambiente ${i + 1}`, color: COLORES[i % COLORES.length], anillos: [o.p.anillos[0]] }));
      // Puntos del archivo (por ejemplo, una grilla de Soil Sampler): muestreo con puntos fijos.
      if (pts.length) {
        const m = muestreoNuevo(L, "fijo");
        m.nombre = `Puntos importados (${pts.length})`;
        const vistos = new Set();
        m.puntos = pts.map((p, i) => {
          let et = (p.nombre || `P${i + 1}`).trim();
          while (vistos.has(et)) et += "'";
          vistos.add(et);
          return { id: et, muestra: et, amb: null, c: r8(p.coord), toma: null };
        });
        asignarAmbientes(L, m);
        L.muestreos.push(m);
      }
      nuevos.push(L);
    }
    datos.lotes.push(...nuevos);
    guardar();
    toast(nuevos.length > 1 ? `${nuevos.length} lotes importados` : "Lote importado");
    if (nuevos.length === 1) abrirLote(nuevos[0].id); else dibujarInicio();
  }

  // ================= LOTE =================
  function abrirLote(loteId, dibujar) {
    ui.loteId = loteId;
    ui.pantalla = "lote";
    ui.sel = null; ui.ambSel = null; ui.edicion = null; ui.dibujo = null;
    const L = lote();
    ui.pestana = tieneContorno(L) ? (L.muestreos.length ? "diseno" : "lote") : "lote";
    $("#m-inicio").hidden = true;
    $("#m-lote").hidden = false;
    $("#m-atras").hidden = false;
    $("#m-titulo").textContent = L.nombre;
    if (!mapa) crearMapa();
    if (tieneContorno(L)) setTimeout(encuadrar, 0);
    else {
      mapa.vista([-60.0, -34.6], 6);
      iniciarGPS(true);
    }
    if (dibujar || !tieneContorno(L)) empezarDibujo("lote");
    else dibujarTodo();
  }
  function irInicio() {
    terminarModos();
    pararGPS();
    soltarPantalla();
    ui.pantalla = "inicio";
    ui.loteId = null;
    $("#m-lote").hidden = true;
    $("#m-inicio").hidden = false;
    $("#m-atras").hidden = true;
    $("#m-titulo").textContent = "Muestreo de suelos";
    // Un lote sin contorno no sirve: se descarta.
    datos.lotes = datos.lotes.filter((l) => tieneContorno(l) || l.muestreos.length);
    guardar();
    dibujarInicio();
  }
  function terminarModos() {
    if (ui.dibujo) ui.dibujo = null;
    if (ui.edicion) terminarEdicion();
  }
  $("#m-atras").addEventListener("click", irInicio);

  function encuadrar() {
    const L = lote();
    if (!tieneContorno(L)) return;
    const b = Geo.limites([L.anillos[0]]);
    mapa.encuadrar([b.x0, b.y0, b.x1, b.y1], 28, 19);
  }

  // ---------- Mapa ----------
  function crearMapa() {
    mapa = Mapa.crear($("#m-mapa"), {
      fuente: conf.fuente,
      dibujar: dibujarMapa,
      alTocar: tocarMapa,
      alTocarAsa: tocarAsa,
      alArrastrar: arrastrarAsa,
      alSoltarAsa: soltarAsa,
      alMover: () => { if (ui.seguir) { ui.seguir = false; $("#m-ubicacion").classList.remove("activa"); } },
    });
    Mapa.recortarCache();
  }
  $("#m-capa").addEventListener("click", async () => {
    const v = await dialogo({
      titulo: "Mapa de fondo", columna: true,
      html: `<p class="ayuda">Las imágenes se descargan de internet al mirar el mapa y quedan guardadas en el teléfono para usarlas sin señal. El pedido de una imagen revela al servidor la zona que se mira, nada más (ni cuenta ni identificador).</p>`,
      botones: Object.entries(Mapa.FUENTES).map(([k, f]) => ({ texto: (k === conf.fuente ? "● " : "") + f.nombre, valor: k, clase: k === conf.fuente ? "" : "sec" })),
    });
    if (!v) return;
    conf.fuente = v; guardarConf();
    mapa.fuente(v);
  });
  $("#m-ubicacion").addEventListener("click", () => {
    iniciarGPS();
    ui.seguir = true;
    $("#m-ubicacion").classList.add("activa");
    if (gps.pos) mapa.vista(gps.pos, Math.max(mapa.zoom(), 17));
    else toast("Buscando la posición GPS…");
  });
  $("#m-encuadrar").addEventListener("click", encuadrar);
  $("#m-acercar").addEventListener("click", () => mapa.vista(mapa.centro(), Math.round(mapa.zoom()) + 1));
  $("#m-alejar").addEventListener("click", () => mapa.vista(mapa.centro(), Math.round(mapa.zoom()) - 1));

  function rampa(t) {
    // rojo (bajo) -> amarillo -> verde (alto)
    const cs = [[215, 48, 39], [252, 141, 89], [254, 224, 139], [145, 207, 96], [26, 152, 80]];
    t = Math.max(0, Math.min(1, t)) * (cs.length - 1);
    const i = Math.min(cs.length - 2, Math.floor(t)), f = t - i;
    const c = cs[i].map((v, k) => Math.round(v + (cs[i + 1][k] - v) * f));
    return `rgb(${c.join(",")})`;
  }
  // Valor de la variable coloreada para una muestra (o null).
  function valorMuestra(m, etiqueta, varId) {
    const lab = m.lab[etiqueta] || {};
    if (varId === "nSuelo") return Geo.nitratosKgHa([lab.n020, lab.n2040, lab.n4060], m.da);
    return lab[varId] ?? null;
  }
  function escalaColor(m) {
    const vals = muestras(m).map((s) => valorMuestra(m, s.etiqueta, ui.colorVar)).filter((v) => v !== null && isFinite(v));
    if (!vals.length) return null;
    const min = Math.min(...vals), max = Math.max(...vals);
    return { min, max, color: (v) => (v === null || !isFinite(v) ? null : rampa(max > min ? (v - min) / (max - min) : 0.5)) };
  }

  function dibujarMapa({ px, z }) {
    const L = lote();
    if (!L) return "";
    const pt = (c) => { const p = px(c); return `${p[0].toFixed(1)},${p[1].toFixed(1)}`; };
    const ruta = (anillos) => anillos.map((a) => "M" + a.map(pt).join("L") + "Z").join("");
    const m = muestreo(L);
    const esc2 = ui.pestana === "resultados" && m ? escalaColor(m) : null;
    let s = "";
    // Ambientes
    for (const a of L.ambientes) {
      let fill = a.color, op = ui.ambSel === a.id ? 0.5 : 0.28;
      if (esc2 && m.modo === "ambientes") {
        const smp = muestras(m).find((x) => x.amb === a.id);
        const c = smp ? esc2.color(valorMuestra(m, smp.etiqueta, ui.colorVar)) : null;
        fill = c || "#999"; op = c ? 0.65 : 0.2;
      }
      s += `<path d="${ruta(a.anillos)}" fill="${fill}" fill-opacity="${op}" stroke="${a.color}" stroke-width="2.5" fill-rule="evenodd" data-amb="${a.id}"/>`;
    }
    // Contorno del lote
    if (tieneContorno(L) && !(ui.dibujo && ui.dibujo.tipo === "lote")) {
      const d = ruta(L.anillos);
      s += `<path d="${d}" fill="none" stroke="rgba(0,0,0,.45)" stroke-width="5" fill-rule="evenodd" pointer-events="none"/>`;
      s += `<path d="${d}" fill="none" stroke="#fff" stroke-width="2.5" fill-rule="evenodd" pointer-events="none"/>`;
    }
    // Puntos del muestreo
    if (m && !ui.dibujo && !ui.edicion && m.puntos.length) {
      const verRuta = ui.pestana === "diseno" || ui.pestana === "campo";
      if (verRuta && m.puntos.length > 1 && m.puntos.length <= 1500) {
        s += `<path d="M${m.puntos.map((p) => pt(p.c)).join("L")}" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.3" stroke-dasharray="4 4" pointer-events="none"/>`;
      }
      const ambColor = Object.fromEntries(L.ambientes.map((a) => [a.id, a.color]));
      const r = z >= 17 ? 7 : z >= 15 ? 5.5 : 4;
      const etiquetas = z >= 17.5 && m.puntos.length <= 600;
      m.puntos.forEach((p, i) => {
        const [x, y] = px(p.c);
        let fill = m.modo === "ambientes" ? ambColor[p.amb] || "#fff" : "#fff";
        if (esc2 && m.modo !== "ambientes") fill = esc2.color(valorMuestra(m, p.muestra, ui.colorVar)) || "#bbb";
        const tomado = !!p.toma;
        const actual = ui.pestana === "campo" && i === m.siguiente;
        const sel = ui.sel === i;
        if (actual || sel) s += `<circle cx="${x}" cy="${y}" r="${r + 7}" fill="none" stroke="${actual ? "#ff9800" : "#fff"}" stroke-width="3" pointer-events="none"/>`;
        s += `<circle cx="${x}" cy="${y}" r="${r}" fill="${tomado && !esc2 ? "#1b5e20" : fill}" stroke="${tomado ? "#fff" : "#222"}" stroke-width="${tomado ? 2 : 1.4}" data-punto="${i}"/>`;
        if (tomado && !esc2 && r >= 5) s += `<path d="M${x - r * 0.45},${y}l${r * 0.33},${r * 0.38}l${r * 0.6},${-r * 0.7}" fill="none" stroke="#fff" stroke-width="1.8" pointer-events="none"/>`;
        if (etiquetas) s += `<text x="${x + r + 3}" y="${y + 4}">${esc(p.id)}</text>`;
      });
      // Línea desde la posición hasta el punto que sigue
      if (ui.pestana === "campo" && gps.pos && m.puntos[m.siguiente]) {
        s += `<line x1="${px(gps.pos)[0]}" y1="${px(gps.pos)[1]}" x2="${px(m.puntos[m.siguiente].c)[0]}" y2="${px(m.puntos[m.siguiente].c)[1]}" stroke="#ff9800" stroke-width="2.5" stroke-dasharray="6 5" pointer-events="none"/>`;
      }
    }
    // Dibujo en curso
    if (ui.dibujo) {
      const a = ui.dibujo.anillo;
      if (a.length) {
        const color = ui.dibujo.tipo === "lote" ? "#fff" : ui.dibujo.color;
        s += `<path d="M${a.map(pt).join("L")}${a.length > 2 ? "Z" : ""}" fill="${color}" fill-opacity=".18" stroke="${color}" stroke-width="2.5" pointer-events="none"/>`;
        a.forEach((c, i) => { const [x, y] = px(c); s += `<circle cx="${x}" cy="${y}" r="${i === a.length - 1 ? 10 : 8}" fill="${i === 0 ? "#ff9800" : "#fff"}" stroke="#333" stroke-width="2" data-asa="d:${i}"/>`; });
      }
    }
    // Edición de un contorno
    if (ui.edicion) {
      anilloEditado().forEach((c, i) => {
        const [x, y] = px(c);
        s += `<circle cx="${x}" cy="${y}" r="${ui.edicion.sel === i ? 12 : 9}" fill="${ui.edicion.sel === i ? "#ff9800" : "#fff"}" stroke="#333" stroke-width="2" data-asa="e:${i}"/>`;
      });
    }
    // Posición GPS
    if (gps.pos) {
      const [x, y] = px(gps.pos);
      const rp = gps.prec ? gps.prec / mapa.metrosPorPixel() : 0;
      if (rp > 8) s += `<circle cx="${x}" cy="${y}" r="${rp}" fill="#2196f3" fill-opacity=".15" stroke="#2196f3" stroke-opacity=".5" pointer-events="none"/>`;
      if (gps.rumbo !== null && gps.vel > 0.5) s += `<path d="M${x},${y - 17}l6,10h-12z" fill="#1565c0" transform="rotate(${gps.rumbo} ${x} ${y})" pointer-events="none"/>`;
      s += `<circle cx="${x}" cy="${y}" r="7" fill="#1e88e5" stroke="#fff" stroke-width="2.5" pointer-events="none"/>`;
    }
    return s;
  }

  function tocarMapa(c, objetivo) {
    const L = lote();
    if (ui.dibujo) { ui.dibujo.anillo.push(r8(c)); dibujarTodo(); return; }
    if (ui.edicion) { insertarVertice(c); return; }
    const tp = objetivo && objetivo.closest && objetivo.closest("[data-punto]");
    const m = muestreo(L);
    if (tp && m) {
      const i = +tp.dataset.punto;
      if (ui.pestana === "campo") { m.siguiente = i; ui.sel = null; guardar(); }
      else ui.sel = ui.sel === i ? null : i;
      dibujarTodo();
      return;
    }
    const ta = objetivo && objetivo.closest && objetivo.closest("[data-amb]");
    if (ta && ui.pestana === "lote") { ui.ambSel = ui.ambSel === ta.dataset.amb ? null : ta.dataset.amb; dibujarTodo(); return; }
    if (ui.sel !== null || ui.ambSel !== null) { ui.sel = null; ui.ambSel = null; dibujarTodo(); }
  }

  // ---------- Dibujo de contornos ----------
  function empezarDibujo(tipo) {
    const L = lote();
    ui.pestana = "lote";
    ui.sel = null;
    ui.dibujo = { tipo, anillo: [], color: tipo === "ambiente" ? COLORES[L.ambientes.length % COLORES.length] : "#fff" };
    if (tipo === "lote") iniciarGPS(!tieneContorno(L));
    dibujarTodo();
  }
  function terminarDibujo() {
    const L = lote(), d = ui.dibujo;
    if (d.anillo.length < 3) { toast("Hacen falta al menos 3 vértices."); return; }
    const pr = Geo.proyeccionDe([d.anillo]);
    if (Geo.seAutocruza(d.anillo.map(pr.a))) { dialogo({ titulo: "Contorno inválido", html: "<p>Los lados se cruzan entre sí. Mover o borrar vértices para que el contorno no se cruce.</p>" }); return; }
    if (Geo.medidas([d.anillo]).ha < 0.01) { toast("El polígono es demasiado chico."); return; }
    if (d.tipo === "lote") {
      L.anillos = [d.anillo];
      ui.dibujo = null;
      L.muestreos.forEach((m) => { regenerar(L, m); asignarAmbientes(L, m); });
    } else {
      const amb = { id: id(), nombre: `Ambiente ${L.ambientes.length + 1}`, color: d.color, anillos: [d.anillo] };
      L.ambientes.push(amb);
      ui.dibujo = null;
      ui.ambSel = amb.id;
      L.muestreos.forEach((m) => { regenerar(L, m); asignarAmbientes(L, m); });
    }
    guardar();
    dibujarTodo();
  }
  // Vértices: arrastre y selección
  function tocarAsa(clave) {
    const [t, i] = clave.split(":");
    if (t === "d") {
      // Tocar el primer vértice cierra el contorno.
      if (+i === 0 && ui.dibujo.anillo.length >= 3) terminarDibujo();
    } else if (t === "e") { ui.edicion.sel = ui.edicion.sel === +i ? null : +i; dibujarTodo(); }
  }
  function arrastrarAsa(clave, c) {
    const [t, i] = clave.split(":");
    if (t === "d") ui.dibujo.anillo[+i] = r8(c);
    else if (t === "e") { anilloEditado()[+i] = r8(c); ui.edicion.sel = +i; ui.edicion.cambio = true; }
  }
  function soltarAsa() { dibujarTodo(); }

  function empezarEdicion(tipo, ambId) {
    const L = lote();
    const orig = tipo === "lote" ? L.anillos : L.ambientes.find((a) => a.id === ambId).anillos;
    ui.edicion = { tipo, ambId, sel: null, copia: JSON.parse(JSON.stringify(orig)), cambio: false };
    ui.sel = null;
    dibujarTodo();
  }
  function anilloEditado() {
    const L = lote(), e = ui.edicion;
    return e.tipo === "lote" ? L.anillos[0] : L.ambientes.find((a) => a.id === e.ambId).anillos[0];
  }
  function insertarVertice(c) {
    const a = anilloEditado();
    const p = mapa.px(c);
    let mejor = -1, dm = 28;
    for (let i = 0; i < a.length; i++) {
      const p1 = mapa.px(a[i]), p2 = mapa.px(a[(i + 1) % a.length]);
      const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - p1[0]) * dx + (p[1] - p1[1]) * dy) / l2));
      const d = Math.hypot(p[0] - p1[0] - t * dx, p[1] - p1[1] - t * dy);
      if (d < dm) { dm = d; mejor = i; }
    }
    if (mejor < 0) { toast("Para agregar un vértice, tocar sobre un lado del contorno."); return; }
    a.splice(mejor + 1, 0, r8(c));
    ui.edicion.sel = mejor + 1; ui.edicion.cambio = true;
    dibujarTodo();
  }
  function terminarEdicion(cancelar) {
    const L = lote(), e = ui.edicion;
    if (!e) return true;
    const a = anilloEditado();
    const pr = Geo.proyeccionDe([a]);
    if (!cancelar && Geo.seAutocruza(a.map(pr.a))) {
      dialogo({ titulo: "Contorno inválido", html: "<p>Los lados se cruzan entre sí. Corregirlo o cancelar la edición.</p>" });
      return false;
    }
    if (cancelar) {
      if (e.tipo === "lote") L.anillos = e.copia; else L.ambientes.find((x) => x.id === e.ambId).anillos = e.copia;
    } else if (e.cambio) {
      L.muestreos.forEach((m) => { regenerar(L, m); asignarAmbientes(L, m); });
    }
    ui.edicion = null;
    guardar();
    return true;
  }

  // ================= MUESTREOS =================
  function muestreoNuevo(L, modo = "grilla") {
    return {
      id: id(), nombre: `Muestreo ${L.muestreos.length + 1}`, creado: Date.now(), modo,
      p: { distancia: 100, angulo: null, du: 0.5, dv: 0.5, borde: 15, piques: 20, dist: "grilla", semilla: 1, bordeAmb: 10, excluidos: [] },
      puntos: [], lab: {}, da: 1.25, siguiente: 0, error: null,
    };
  }
  // Ambiente de cada punto (el primero que lo contiene).
  function asignarAmbientes(L, m) {
    if (m.modo === "ambientes") return;
    if (!m.puntos.length) return;
    const pr = Geo.proyeccionDe(tieneContorno(L) ? L.anillos : [m.puntos.map((p) => p.c)]);
    const ambs = L.ambientes.map((a) => ({ id: a.id, xy: a.anillos.map((r) => r.map(pr.a)) }));
    for (const p of m.puntos) {
      const q = pr.a(p.c);
      const a = ambs.find((x) => Geo.enPoligono(q, x.xy));
      p.amb = a ? a.id : null;
    }
  }
  const bloqueado = (m) => m.modo === "fijo" || tomadas(m) > 0;

  function regenerar(L, m) {
    if (bloqueado(m)) return;
    m.error = null;
    if (!tieneContorno(L)) { m.puntos = []; return; }
    const pr = Geo.proyeccionDe(L.anillos);
    const loteXY = L.anillos.map((a) => a.map(pr.a));
    const ambs = L.ambientes.map((a) => ({ a, xy: a.anillos.map((r) => r.map(pr.a)) }));
    const p = m.p;
    const ang = p.angulo ?? Geo.rumboLadoMasLargo(loteXY[0]);
    const puntos = [];
    if (m.modo === "grilla") {
      const contiene = (q) => Geo.enPoligono(q, loteXY) && Geo.distBorde(q, loteXY) >= p.borde;
      const pts = Geo.grilla({ anillos: loteXY, contiene, distancia: p.distancia, angulo: ang, desfaseU: p.du, desfaseV: p.dv });
      if (pts === null || (pts && pts.length > LIMITE_PUNTOS)) { m.puntos = []; m.error = `La grilla daría más de ${LIMITE_PUNTOS} puntos: aumentar la distancia entre puntos.`; return; }
      const dig = Math.max(2, String(pts.length).length);
      pts.forEach((q, i) => {
        const a = ambs.find((x) => Geo.enPoligono(q, x.xy));
        const et = "G" + String(i + 1).padStart(dig, "0");
        puntos.push({ id: et, muestra: et, amb: a ? a.a.id : null, c: r8(pr.de(q)), toma: null });
      });
      if (!pts.length) m.error = "Ningún punto cae dentro del lote con estos valores: reducir la distancia entre puntos o la distancia al borde.";
    } else {
      const lista = ambs.length ? ambs.filter((x) => !p.excluidos.includes(x.a.id)) : [{ a: { id: null }, xy: loteXY }];
      lista.forEach((x) => {
        const k = ambs.length ? L.ambientes.indexOf(x.a) + 1 : 1;
        const etq = ambs.length ? `A${k}` : "L1";
        const contiene = (q) => Geo.enPoligono(q, x.xy) && Geo.enPoligono(q, loteXY)
          && Geo.distBorde(q, x.xy) >= p.bordeAmb && Geo.distBorde(q, loteXY) >= p.bordeAmb;
        const area = Geo.areaPoligono(x.xy);
        const pts = p.dist === "azar"
          ? Geo.piquesAlAzar({ anillos: x.xy, contiene, area, n: p.piques, semilla: p.semilla * 7919 + k })
          : Geo.piquesEnGrilla({ anillos: x.xy, contiene, area, n: p.piques, angulo: ang });
        pts.forEach((q, i) => puntos.push({ id: `${etq}-${String(i + 1).padStart(2, "0")}`, muestra: etq, amb: x.a.id, c: r8(pr.de(q)), toma: null }));
        if (pts.length < p.piques) m.error = `En algún ambiente entran menos piques que los pedidos (por ejemplo, ${etq}: ${pts.length}). Reducir la distancia al borde o la cantidad.`;
      });
    }
    m.puntos = puntos;
    m.siguiente = 0;
  }
  // Muestras de laboratorio: en grilla, una por punto; por ambientes, una por ambiente.
  function muestras(m) {
    const mapa = new Map();
    for (const p of m.puntos) {
      if (!mapa.has(p.muestra)) mapa.set(p.muestra, { etiqueta: p.muestra, amb: p.amb, puntos: [] });
      mapa.get(p.muestra).puntos.push(p);
    }
    return [...mapa.values()];
  }
  const nombreAmb = (L, ambId) => (ambId ? (L.ambientes.find((a) => a.id === ambId) || {}).nombre || "—" : L.ambientes.length ? "Fuera de ambientes" : "Lote");

  // ================= PANEL =================
  function dibujarTodo() {
    if (ui.pantalla !== "lote") return;
    const L = lote();
    if (!L) return;
    const hay = tieneContorno(L) && !ui.dibujo;
    $$("#m-pasos button").forEach((b) => {
      b.classList.toggle("activa", b.dataset.paso === ui.pestana);
      b.disabled = b.dataset.paso !== "lote" && (!hay || !!ui.edicion || (b.dataset.paso !== "diseno" && !muestreo(L)));
    });
    const panel = $("#m-panel");
    const html = { lote: panelLote, diseno: panelDiseno, campo: panelCampo, analisis: panelAnalisis, resultados: panelResultados }[ui.pestana]();
    panel.innerHTML = html;
    conectar[ui.pestana] && conectar[ui.pestana](panel);
    avisoMapa();
    mapa.redibujar();
    if (ui.pestana === "campo") pedirPantalla(); else soltarPantalla();
  }
  function avisoMapa() {
    const av = $("#m-aviso");
    let t = "";
    if (ui.dibujo) t = ui.dibujo.anillo.length < 3
      ? `Tocar el mapa para marcar los vértices del ${ui.dibujo.tipo === "lote" ? "lote" : "ambiente"}.`
      : "Seguir marcando vértices, o tocar el primero (naranja) para cerrar.";
    else if (ui.edicion) t = "Arrastrar los vértices. Tocar un lado para agregar uno; tocar un vértice para elegirlo.";
    av.textContent = t; av.hidden = !t;
  }
  $$("#m-pasos button").forEach((b) => b.addEventListener("click", () => {
    if (b.disabled) return;
    ui.pestana = b.dataset.paso;
    ui.sel = null;
    const L = lote();
    if (ui.pestana === "diseno" && !L.muestreos.length) { L.muestreos.push(muestreoNuevo(L)); L.activo = 0; regenerar(L, muestreo(L)); guardar(); }
    if (ui.pestana === "campo") { iniciarGPS(); ui.seguir = true; $("#m-ubicacion").classList.add("activa"); }
    dibujarTodo();
  }));
  const conectar = {};

  // ---------- Pestaña Lote ----------
  function panelLote() {
    const L = lote();
    if (ui.dibujo) {
      const d = ui.dibujo;
      const med = d.anillo.length >= 3 ? Geo.medidas([d.anillo]) : null;
      return `<div class="tarjeta"><h2>${d.tipo === "lote" ? "Contorno del lote" : "Nuevo ambiente"}</h2>
        <p class="ayuda">${d.anillo.length} vértice${d.anillo.length === 1 ? "" : "s"}${med ? ` · ${fmt(med.ha, 2)} ha` : ""}. Los vértices se pueden arrastrar.
        ${d.tipo === "lote" ? "También se puede recorrer el borde y agregar cada esquina con el GPS." : ""}</p>
        <div class="fila-btn">
          <button class="btn sec chico" id="d-deshacer" ${d.anillo.length ? "" : "disabled"}>Deshacer</button>
          <button class="btn sec chico" id="d-gps">+ Punto GPS</button>
          ${!tieneContorno(L) && d.tipo === "lote" ? `<button class="btn sec chico" id="d-importar">Importar</button>` : ""}
        </div>
        <div class="fila-btn">
          <button class="btn sec" id="d-cancelar">Cancelar</button>
          <button class="btn verde" id="d-listo" ${d.anillo.length >= 3 ? "" : "disabled"}>Listo</button>
        </div></div>`;
    }
    if (ui.edicion) {
      const e = ui.edicion;
      const nom = e.tipo === "lote" ? "el contorno del lote" : `el ambiente «${esc(L.ambientes.find((a) => a.id === e.ambId).nombre)}»`;
      return `<div class="tarjeta"><h2>Editar ${nom}</h2>
        <p class="ayuda">${tomadas(muestreo(L)) ? "El muestreo ya empezó: sus puntos no se mueven al cambiar el contorno." : "Los puntos del muestreo se recalculan al terminar."}</p>
        <div class="fila-btn"><button class="btn peligro chico" id="e-borrar" ${e.sel === null || anilloEditado().length <= 3 ? "disabled" : ""}>Borrar vértice</button></div>
        <div class="fila-btn"><button class="btn sec" id="e-cancelar">Cancelar</button><button class="btn verde" id="e-listo">Listo</button></div></div>`;
    }
    const med = Geo.medidas(L.anillos);
    const ambs = L.ambientes.map((a) => {
      const ha = haAmb(L, a);
      return `<li class="${ui.ambSel === a.id ? "sel" : ""}"><span class="color" style="background:${a.color}"></span>
        <span><b>${esc(a.nombre)}</b> <small>${fmt(ha, 2)} ha · ${fmt((100 * ha) / med.ha, 0)} %</small></span>
        <button class="btn-ico" data-amb-ren="${a.id}" aria-label="Cambiar nombre">✎</button>
        <button class="btn-ico" data-amb-edit="${a.id}" aria-label="Editar contorno">⬠</button>
        <button class="btn-ico" data-amb-del="${a.id}" aria-label="Borrar">✕</button></li>`;
    }).join("");
    const sumaAmb = L.ambientes.reduce((s, a) => s + haAmb(L, a), 0);
    return `<div class="tarjeta"><h2>${esc(L.nombre)} <button class="enlace" id="l-renombrar">cambiar nombre</button></h2>
        <div class="datos"><div class="dato"><div class="etq">Superficie</div><div class="val">${fmt(med.ha, 2)} <small>ha</small></div></div>
        <div class="dato"><div class="etq">Perímetro</div><div class="val">${fmt(med.perimetro, 0)} <small>m</small></div></div></div>
        <div class="fila-btn"><button class="btn sec chico" id="l-editar">Editar contorno</button><button class="btn sec chico" id="l-redibujar">Volver a dibujar</button></div>
      </div>
      <div class="tarjeta"><h2>Ambientes</h2>
        <p class="ayuda">Zonas del lote con suelo o rendimiento parecido (loma, media loma, bajo…). Se dibujan sobre el mapa o se importan de un mapa de ambientes (KML, KMZ o GeoJSON, por ejemplo desde QGIS).</p>
        ${L.ambientes.length ? `<ul class="lista-amb">${ambs}</ul>` : ""}
        ${L.ambientes.length && Math.abs(sumaAmb - med.ha) / med.ha > 0.05 ? `<div class="aviso">Los ambientes suman ${fmt(sumaAmb, 1)} ha y el lote tiene ${fmt(med.ha, 1)} ha: revisar si se superponen o si queda superficie sin ambiente.</div>` : ""}
        <div class="fila-btn"><button class="btn sec chico" id="a-dibujar">+ Dibujar ambiente</button><button class="btn sec chico" id="a-importar">Importar ambientes</button></div>
      </div>
      <div class="fila-btn"><button class="btn peligro chico" id="l-borrar">Borrar lote</button></div>`;
  }
  conectar.lote = (p) => {
    const L = lote();
    const on = (sel, fn) => { const el = $(sel, p); if (el) el.addEventListener("click", fn); };
    // Dibujo
    on("#d-deshacer", () => { ui.dibujo.anillo.pop(); dibujarTodo(); });
    on("#d-gps", () => {
      iniciarGPS();
      if (!gps.pos) { toast("Todavía no hay posición GPS."); return; }
      if (gps.prec > 15) toast(`Precisión baja: ±${fmt(gps.prec, 0)} m`);
      ui.dibujo.anillo.push(r8(gps.pos));
      mapa.vista(gps.pos, Math.max(mapa.zoom(), 17));
      dibujarTodo();
    });
    on("#d-importar", async () => { ui.dibujo = null; const id0 = L.id; datos.lotes = datos.lotes.filter((l) => l.id !== id0); ui.pantalla = "inicio"; await importarLote(); if (ui.pantalla === "inicio") irInicio(); });
    on("#d-cancelar", () => { ui.dibujo = null; if (!tieneContorno(L)) { irInicio(); return; } dibujarTodo(); });
    on("#d-listo", terminarDibujo);
    // Edición
    on("#e-borrar", () => { const a = anilloEditado(); if (a.length > 3 && ui.edicion.sel !== null) { a.splice(ui.edicion.sel, 1); ui.edicion.sel = null; ui.edicion.cambio = true; dibujarTodo(); } });
    on("#e-cancelar", () => { terminarEdicion(true); dibujarTodo(); });
    on("#e-listo", () => { if (terminarEdicion()) dibujarTodo(); });
    // Lote
    on("#l-renombrar", async () => { const n = await pedirTexto("Nombre del lote", L.nombre); if (n) { L.nombre = n; $("#m-titulo").textContent = n; guardar(); dibujarTodo(); } });
    on("#l-editar", () => empezarEdicion("lote"));
    on("#l-redibujar", () => empezarDibujo("lote"));
    on("#l-borrar", async () => {
      if (!(await confirmar("¿Borrar el lote?", `<p>Se borran «${esc(L.nombre)}», sus ambientes, muestreos y análisis. No se puede deshacer.</p>`, "Borrar", "peligro"))) return;
      datos.lotes = datos.lotes.filter((l) => l.id !== L.id);
      guardar(true);
      irInicio();
    });
    on("#a-dibujar", () => empezarDibujo("ambiente"));
    on("#a-importar", async () => {
      const archivo = await elegirArchivo(".kml,.kmz,.geojson,.json,.zip");
      if (!archivo) return;
      const fs = await leerGeo(archivo);
      if (!fs) return;
      const pols = fs.filter((f) => f.tipo === "poligono");
      if (!pols.length) { dialogo({ titulo: "Sin polígonos", html: "<p>El archivo no tiene polígonos.</p>" }); return; }
      // Polígonos con el mismo nombre (p. ej. varias manchas de "Bajo") quedan como ambientes separados con ese nombre.
      pols.forEach((f, i) => L.ambientes.push({ id: id(), nombre: f.nombre || `Ambiente ${L.ambientes.length + 1}`, color: COLORES[L.ambientes.length % COLORES.length], anillos: [f.anillos[0]] }));
      L.muestreos.forEach((m) => { regenerar(L, m); asignarAmbientes(L, m); });
      guardar();
      toast(`${pols.length} ambiente${pols.length === 1 ? "" : "s"} importado${pols.length === 1 ? "" : "s"}`);
      dibujarTodo();
    });
    $$("[data-amb-ren]", p).forEach((b) => b.addEventListener("click", async () => {
      const a = L.ambientes.find((x) => x.id === b.dataset.ambRen);
      const n = await pedirTexto("Nombre del ambiente", a.nombre);
      if (n) { a.nombre = n; guardar(); dibujarTodo(); }
    }));
    $$("[data-amb-edit]", p).forEach((b) => b.addEventListener("click", () => empezarEdicion("ambiente", b.dataset.ambEdit)));
    $$("[data-amb-del]", p).forEach((b) => b.addEventListener("click", async () => {
      const a = L.ambientes.find((x) => x.id === b.dataset.ambDel);
      if (!(await confirmar("¿Borrar el ambiente?", `<p>«${esc(a.nombre)}»</p>`, "Borrar", "peligro"))) return;
      L.ambientes = L.ambientes.filter((x) => x.id !== a.id);
      L.muestreos.forEach((m) => { regenerar(L, m); asignarAmbientes(L, m); });
      guardar(); dibujarTodo();
    }));
  };

  // ---------- Pestaña Diseño ----------
  function selectorMuestreo(L) {
    const m = muestreo(L);
    const opciones = L.muestreos.map((x, i) => `<option value="${i}" ${x === m ? "selected" : ""}>${esc(x.nombre)} · ${fecha(x.creado)}</option>`).join("");
    return `<div class="fila"><label class="campo"><span>Muestreo</span><select id="m-sel">${opciones}</select></label>
      <button class="btn sec chico" id="m-opciones" style="flex:none">Opciones</button></div>`;
  }
  function panelDiseno() {
    const L = lote(), m = muestreo(L);
    const p = m.p;
    const bloq = bloqueado(m);
    const med = Geo.medidas(L.anillos);
    const n = m.puntos.length;
    let cuerpo = "";
    if (m.modo === "fijo") {
      cuerpo = `<p class="ayuda">Puntos importados de un archivo (${n}). Su ubicación no se cambia; cada punto es una muestra.</p>`;
    } else if (m.modo === "grilla") {
      const pha = Geo.puntosPorHa(p.distancia);
      const chips = [[71, "2 por ha"], [100, "1 por ha"], [141, "1 cada 2 ha"], [200, "1 cada 4 ha"]]
        .map(([d, t]) => `<button class="chip ${Math.abs(p.distancia - d) < 0.5 ? "activa" : ""}" data-dist="${d}" ${bloq ? "disabled" : ""}>${d} m · ${t}</button>`).join("");
      const angAuto = p.angulo === null;
      cuerpo = `
        <div class="fila">
          <label class="campo"><span>Distancia entre puntos (m)</span><input type="text" inputmode="decimal" id="g-dist" value="${fmtSig(p.distancia)}" ${bloq ? "disabled" : ""}></label>
          <span class="vinculo" aria-hidden="true">⇄</span>
          <label class="campo"><span>Puntos por hectárea</span><input type="text" inputmode="decimal" id="g-pha" value="${fmtSig(pha)}" ${bloq ? "disabled" : ""}></label>
        </div>
        <div class="chips">${chips}</div>
        <p class="ayuda" id="g-resumen">${resumenGrilla(m, med.ha)}</p>
        <label class="campo"><span>Orientación de las filas ${angAuto ? "(automática: paralela al lado más largo)" : ""}</span>
          <div class="rango"><input type="range" min="0" max="179" step="1" id="g-ang" value="${angAuto ? angLote(L) : p.angulo}" ${bloq ? "disabled" : ""}><output id="g-ang-v">${angAuto ? angLote(L) : p.angulo}°</output></div></label>
        ${angAuto ? "" : `<button class="enlace" id="g-ang-auto" ${bloq ? "disabled" : ""}>Volver a la orientación automática</button>`}
        <label class="campo"><span>Corrimiento de la grilla a lo largo de las filas</span>
          <div class="rango"><input type="range" min="0" max="99" id="g-du" value="${Math.round(p.du * 100)}" ${bloq ? "disabled" : ""}><output id="g-du-v">${Math.round(p.du * 100)} %</output></div></label>
        <label class="campo"><span>Corrimiento entre filas</span>
          <div class="rango"><input type="range" min="0" max="99" id="g-dv" value="${Math.round(p.dv * 100)}" ${bloq ? "disabled" : ""}><output id="g-dv-v">${Math.round(p.dv * 100)} %</output></div></label>
        <label class="campo"><span>Distancia mínima al borde del lote (m)</span><input type="text" inputmode="decimal" id="g-borde" value="${fmtSig(p.borde)}" ${bloq ? "disabled" : ""}></label>
        ${L.ambientes.length ? `<p class="ayuda">Cada punto queda asignado al ambiente que lo contiene; en Resultados se promedian por ambiente.</p>` : ""}`;
    } else {
      const ambs = L.ambientes.length
        ? `<ul class="lista-amb">${L.ambientes.map((a) => {
          const np = m.puntos.filter((x) => x.amb === a.id).length;
          const inc = !p.excluidos.includes(a.id);
          return `<li><input type="checkbox" data-incluir="${a.id}" ${inc ? "checked" : ""} ${bloq ? "disabled" : ""} aria-label="Incluir"><span class="color" style="background:${a.color}"></span>
            <span><b>${esc(a.nombre)}</b> <small>A${L.ambientes.indexOf(a) + 1} · ${inc ? `${np} piques` : "no se muestrea"}</small></span></li>`;
        }).join("")}</ul>`
        : `<div class="aviso">El lote no tiene ambientes: se toma una sola muestra compuesta de todo el lote. Los ambientes se agregan en la pestaña Lote.</div>`;
      cuerpo = `
        <div class="fila">
          <label class="campo"><span>Piques por muestra compuesta</span><input type="text" inputmode="numeric" id="c-piques" value="${p.piques}" ${bloq ? "disabled" : ""}></label>
          <label class="campo"><span>Distancia al borde (m)</span><input type="text" inputmode="decimal" id="c-borde" value="${fmtSig(p.bordeAmb)}" ${bloq ? "disabled" : ""}></label>
        </div>
        <label class="campo"><span>Ubicación de los piques</span></label>
        <div class="segmentos"><button data-dist-c="grilla" class="${p.dist === "grilla" ? "activa" : ""}" ${bloq ? "disabled" : ""}>Grilla regular</button>
          <button data-dist-c="azar" class="${p.dist === "azar" ? "activa" : ""}" ${bloq ? "disabled" : ""}>Al azar</button></div>
        ${p.dist === "azar" && !bloq ? `<div class="fila-btn"><button class="btn sec chico" id="c-sorteo">Otro sorteo</button></div>` : ""}
        ${ambs}
        <p class="ayuda">Cada ambiente da una muestra compuesta (A1, A2…): los piques de un mismo ambiente van a la misma bolsa.</p>`;
    }
    return `<div class="tarjeta">${selectorMuestreo(L)}
      ${m.modo !== "fijo" ? `<label class="campo"><span>Tipo de muestreo</span></label>
      <div class="segmentos"><button data-modo="grilla" class="${m.modo === "grilla" ? "activa" : ""}" ${bloq ? "disabled" : ""}>Grilla (muestras individuales)</button>
        <button data-modo="ambientes" class="${m.modo === "ambientes" ? "activa" : ""}" ${bloq ? "disabled" : ""}>Por ambientes (compuestas)</button></div>` : ""}
      ${bloq && m.modo !== "fijo" ? `<div class="aviso">El muestreo ya empezó (${tomadas(m)} puntos tomados): el diseño queda fijo. Para cambiarlo, crear un muestreo nuevo desde Opciones.</div>` : ""}
      ${cuerpo}
      ${m.error ? `<div class="aviso error">${esc(m.error)}</div>` : ""}
      <div class="datos" style="margin-top:10px"><div class="dato"><div class="etq">Puntos</div><div class="val" id="d-npuntos">${n}</div></div>
        <div class="dato"><div class="etq">Muestras de laboratorio</div><div class="val" id="d-nmuestras">${muestras(m).length}</div></div></div>
      <div class="fila-btn"><button class="btn verde" id="d-campo" ${n ? "" : "disabled"}>Ir a campo</button></div></div>`;
  }
  const angLote = (L) => { const pr = Geo.proyeccionDe(L.anillos); return Geo.rumboLadoMasLargo(L.anillos[0].map(pr.a)); };
  function resumenGrilla(m, ha) {
    const d = m.p.distancia, haPunto = (d * d) / 10000;
    return `1 punto cada ${fmtSig(haPunto)} ha (celdas de ${fmt(d, 0)} × ${fmt(d, 0)} m) · teórico en ${fmt(ha, 1)} ha: ${fmt(ha / haPunto, 0)}; dentro del lote, lejos del borde: <b>${m.puntos.length}</b>.`;
  }
  conectar.diseno = (panel) => {
    const L = lote(), m = muestreo(L), p = m.p;
    let tRegen = null;
    // Recalcula los puntos sin redibujar el panel (para no perder el foco del campo).
    const recalcular = (todo) => {
      clearTimeout(tRegen);
      tRegen = setTimeout(() => {
        regenerar(L, m); guardar();
        if (todo) { dibujarTodo(); return; }
        const r = $("#g-resumen", panel); if (r) r.innerHTML = resumenGrilla(m, Geo.medidas(L.anillos).ha);
        $("#d-npuntos", panel).textContent = m.puntos.length;
        $("#d-nmuestras", panel).textContent = muestras(m).length;
        $("#d-campo", panel).disabled = !m.puntos.length;
        $$(".aviso.error", panel).forEach((e) => e.remove());
        if (m.error) $("#d-npuntos", panel).closest(".datos").insertAdjacentHTML("beforebegin", `<div class="aviso error">${esc(m.error)}</div>`);
        $$(".chip", panel).forEach((c) => c.classList.toggle("activa", Math.abs(p.distancia - +c.dataset.dist) < 0.5));
        mapa.redibujar();
      }, 120);
    };
    $("#m-sel", panel).addEventListener("change", (e) => { L.activo = +e.target.value; ui.sel = null; guardar(); dibujarTodo(); });
    $("#m-opciones", panel).addEventListener("click", menuMuestreo);
    $("#d-campo", panel).addEventListener("click", () => { $('#m-pasos [data-paso="campo"]').click(); });
    $$("[data-modo]", panel).forEach((b) => b.addEventListener("click", () => { m.modo = b.dataset.modo; m.lab = {}; regenerar(L, m); guardar(); dibujarTodo(); }));
    // Distancia ⇄ puntos por hectárea
    const iDist = $("#g-dist", panel), iPha = $("#g-pha", panel);
    if (iDist) {
      iDist.addEventListener("input", () => {
        const v = Geo.leerNumero(iDist.value);
        const ok = v > 0 && v <= 5000;
        iDist.classList.toggle("invalido", !ok);
        if (!ok) return;
        p.distancia = v;
        iPha.value = fmtSig(Geo.puntosPorHa(v)); iPha.classList.remove("invalido");
        recalcular();
      });
      iPha.addEventListener("input", () => {
        const v = Geo.leerNumero(iPha.value);
        const ok = v > 0 && v <= 400;
        iPha.classList.toggle("invalido", !ok);
        if (!ok) return;
        p.distancia = Geo.distanciaDePuntosPorHa(v);
        iDist.value = fmtSig(p.distancia); iDist.classList.remove("invalido");
        recalcular();
      });
      $$("[data-dist]", panel).forEach((c) => c.addEventListener("click", () => {
        p.distancia = +c.dataset.dist;
        iDist.value = fmtSig(p.distancia); iPha.value = fmtSig(Geo.puntosPorHa(p.distancia));
        recalcular();
      }));
      const rango = (sel, fn, fmtv) => { const r = $(sel, panel); if (!r) return; r.addEventListener("input", () => { fn(+r.value); $(sel + "-v", panel).textContent = fmtv(+r.value); recalcular(); }); };
      rango("#g-ang", (v) => (p.angulo = v), (v) => `${v}°`);
      rango("#g-du", (v) => (p.du = v / 100), (v) => `${v} %`);
      rango("#g-dv", (v) => (p.dv = v / 100), (v) => `${v} %`);
      const auto = $("#g-ang-auto", panel);
      if (auto) auto.addEventListener("click", () => { p.angulo = null; recalcular(true); });
      const ib = $("#g-borde", panel);
      ib.addEventListener("input", () => { const v = Geo.leerNumero(ib.value); const ok = v !== null && v >= 0 && v < 1000; ib.classList.toggle("invalido", !ok); if (ok) { p.borde = v; recalcular(); } });
    }
    // Compuestas
    const ip = $("#c-piques", panel);
    if (ip) {
      ip.addEventListener("input", () => { const v = Geo.leerNumero(ip.value); const ok = Number.isInteger(v) && v >= 1 && v <= 200; ip.classList.toggle("invalido", !ok); if (ok) { p.piques = v; recalcular(); } });
      const ib = $("#c-borde", panel);
      ib.addEventListener("input", () => { const v = Geo.leerNumero(ib.value); const ok = v !== null && v >= 0 && v < 1000; ib.classList.toggle("invalido", !ok); if (ok) { p.bordeAmb = v; recalcular(); } });
      $$("[data-dist-c]", panel).forEach((b) => b.addEventListener("click", () => { p.dist = b.dataset.distC; recalcular(true); }));
      const so = $("#c-sorteo", panel);
      if (so) so.addEventListener("click", () => { p.semilla++; recalcular(true); });
      $$("[data-incluir]", panel).forEach((c) => c.addEventListener("change", () => {
        p.excluidos = p.excluidos.filter((x) => x !== c.dataset.incluir);
        if (!c.checked) p.excluidos.push(c.dataset.incluir);
        recalcular(true);
      }));
    }
  };
  async function menuMuestreo() {
    const L = lote(), m = muestreo(L);
    const v = await dialogo({
      titulo: esc(m.nombre), columna: true,
      botones: [
        { texto: "Nuevo muestreo", valor: "nuevo", clase: "sec" },
        { texto: "Nuevo muestreo con los mismos puntos", valor: "repetir", clase: "sec" },
        { texto: "Cambiar nombre", valor: "nombre", clase: "sec" },
        { texto: "Borrar este muestreo", valor: "borrar", clase: "peligro" },
        { texto: "Cerrar", valor: null },
      ],
    });
    if (v === "nuevo") {
      const n = muestreoNuevo(L, m.modo === "fijo" ? "grilla" : m.modo);
      if (m.modo !== "fijo") n.p = JSON.parse(JSON.stringify(m.p));
      L.muestreos.push(n); L.activo = L.muestreos.length - 1; regenerar(L, n);
    } else if (v === "repetir") {
      const n = muestreoNuevo(L, m.modo);
      n.p = JSON.parse(JSON.stringify(m.p));
      n.puntos = m.puntos.map((x) => ({ id: x.id, muestra: x.muestra, amb: x.amb, c: x.c.slice(), toma: null }));
      n.da = m.da;
      if (m.modo !== "fijo") n.modo = "fijo";
      n.nombre = `${m.nombre} (repetición)`;
      L.muestreos.push(n); L.activo = L.muestreos.length - 1;
      toast("Muestreo nuevo con los mismos puntos");
    } else if (v === "nombre") {
      const t = await pedirTexto("Nombre del muestreo", m.nombre);
      if (t) m.nombre = t;
    } else if (v === "borrar") {
      if (!(await confirmar("¿Borrar el muestreo?", `<p>Se borran sus puntos, las tomas y los análisis de «${esc(m.nombre)}».</p>`, "Borrar", "peligro"))) return;
      L.muestreos.splice(L.muestreos.indexOf(m), 1);
      L.activo = Math.max(0, L.muestreos.length - 1);
      if (!L.muestreos.length) { L.muestreos.push(muestreoNuevo(L)); regenerar(L, L.muestreos[0]); }
    } else return;
    guardar(); dibujarTodo();
  }

  // ---------- Pestaña Campo ----------
  const PUNTOS_CARDINALES = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
  function panelCampo() {
    const L = lote(), m = muestreo(L);
    const n = m.puntos.length, t = tomadas(m);
    const p = m.puntos[m.siguiente];
    if (!p) return `<div class="tarjeta"><p>El muestreo no tiene puntos.</p></div>`;
    const comp = m.modo === "ambientes";
    const delMismo = comp ? m.puntos.filter((x) => x.muestra === p.muestra) : null;
    return `<div class="tarjeta">
      <div class="etq-punto">${esc(p.id)} <small style="font-weight:400;color:var(--texto-suave)">· ${esc(nombreAmb(L, p.amb))}${comp ? ` · pique ${delMismo.indexOf(p) + 1} de ${delMismo.length} de la muestra ${esc(p.muestra)}` : ""}</small></div>
      <div id="campo-vivo">${campoVivo()}</div>
      <div class="fila-btn">
        <button class="btn sec" id="c-ant" aria-label="Punto anterior">◀</button>
        ${p.toma
          ? `<button class="btn peligro grande" id="c-deshacer" style="flex:3">Deshacer toma</button>`
          : `<button class="btn verde grande" id="c-tomar" style="flex:3">Tomar ${comp ? "pique" : "muestra"}</button>`}
        <button class="btn sec" id="c-sig" aria-label="Punto siguiente">▶</button>
      </div>
      ${p.toma ? `<p class="ayuda">Tomado el ${fecha(p.toma.t)} a las ${hora(p.toma.t)}${p.toma.prec ? `, precisión ±${fmt(p.toma.prec, 0)} m` : ""}.</p>` : ""}
      <div class="progreso"><div style="width:${n ? (100 * t) / n : 0}%"></div></div>
      <p class="ayuda">${t} de ${n} ${comp ? "piques" : "puntos"} tomados. Tocar un punto del mapa para ir a ese.</p>
    </div>
    <div class="tarjeta"><div class="fila">
      <label class="campo"><span>Aviso de llegada a (m)</span><input type="text" inputmode="decimal" id="c-radio" value="${conf.radio}"></label>
      <label class="campo"><span>Vibrar al llegar</span><select id="c-vibrar"><option value="1" ${conf.vibrar ? "selected" : ""}>Sí</option><option value="0" ${conf.vibrar ? "" : "selected"}>No</option></select></label>
    </div><p class="ayuda">La pantalla queda encendida mientras se usa esta pestaña.</p></div>`;
  }
  function campoVivo() {
    const m = muestreo();
    const p = m && m.puntos[m.siguiente];
    if (!p) return "";
    let estado;
    if (gps.error && !gps.pos) estado = `<span class="gps-estado malo">Sin GPS: ${esc(gps.error)}</span>`;
    else if (!gps.pos) estado = `<span class="gps-estado">Buscando la posición GPS…</span>`;
    else estado = `<span class="gps-estado ${gps.prec > 10 ? "malo" : ""}">GPS ±${fmt(gps.prec, 0)} m${Date.now() - gps.t > 15000 ? " · sin actualizar" : ""}</span>`;
    if (!gps.pos) return `<div class="navegacion"><div class="flecha"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="6" fill="#bbb"/></svg></div><div>${estado}</div></div>`;
    const d = Geo.distancia(gps.pos, p.c);
    const rb = Geo.rumbo(gps.pos, p.c);
    const conRumbo = gps.rumbo !== null && gps.vel > 0.7;
    const giro = conRumbo ? rb - gps.rumbo : rb;
    const llegada = d <= conf.radio;
    return `<div class="navegacion ${llegada ? "llegada" : ""}">
      <div class="flecha"><svg viewBox="0 0 60 60" style="transform:rotate(${giro}deg)"><path d="M30 4 L46 50 L30 40 L14 50 Z" fill="${llegada ? "#2e7d32" : "#5d4037"}"/></svg></div>
      <div><div class="dist">${d < 1000 ? fmt(d, 0) + " <small>m</small>" : fmt(d / 1000, 2) + " <small>km</small>"}</div>
      <div class="gps-estado">${llegada ? "<b>En el punto</b>" : `Rumbo ${fmt(rb, 0)}° ${PUNTOS_CARDINALES[Math.round(rb / 45) % 8]}${conRumbo ? " · flecha según el avance" : " · flecha con el norte arriba"}`}</div>
      ${estado}</div></div>`;
  }
  let avisado = null;
  function alGPSCampo() {
    const m = muestreo();
    const vivo = $("#campo-vivo");
    if (vivo) vivo.innerHTML = campoVivo();
    const p = m && m.puntos[m.siguiente];
    if (p && gps.pos && !p.toma && Geo.distancia(gps.pos, p.c) <= conf.radio && avisado !== p.id) {
      avisado = p.id;
      if (conf.vibrar && navigator.vibrate) navigator.vibrate([180, 80, 180]);
    }
  }
  function siguientePendiente(m, desde) {
    const n = m.puntos.length;
    for (let k = 1; k <= n; k++) { const i = (desde + k) % n; if (!m.puntos[i].toma) return i; }
    return desde;
  }
  conectar.campo = (panel) => {
    const L = lote(), m = muestreo(L);
    const p = m.puntos[m.siguiente];
    const ir = (i) => { m.siguiente = (i + m.puntos.length) % m.puntos.length; guardar(); dibujarTodo(); if (ui.seguir === false && m.puntos[m.siguiente]) mapa.vista(m.puntos[m.siguiente].c); };
    $("#c-ant", panel).addEventListener("click", () => ir(m.siguiente - 1));
    $("#c-sig", panel).addEventListener("click", () => ir(m.siguiente + 1));
    const bt = $("#c-tomar", panel);
    if (bt) bt.addEventListener("click", async () => {
      if (!gps.pos) {
        if (!(await confirmar("Sin posición GPS", "<p>¿Marcar el punto como tomado igual? Se guarda la ubicación planificada.</p>", "Marcar"))) return;
      } else {
        const d = Geo.distancia(gps.pos, p.c);
        const lim = Math.max(15, conf.radio * 3);
        if (d > lim && !(await confirmar("Lejos del punto", `<p>La posición está a ${fmt(d, 0)} m del punto ${esc(p.id)}. ¿Tomar la muestra igual? Se guarda la posición real.</p>`, "Tomar"))) return;
      }
      p.toma = { t: Date.now(), c: gps.pos ? r8(gps.pos) : p.c.slice(), prec: gps.pos ? Math.round(gps.prec * 10) / 10 : null };
      if (navigator.vibrate) navigator.vibrate(60);
      const t = tomadas(m);
      if (t === m.puntos.length) toast("¡Muestreo completo!", 3500);
      else if (m.modo === "ambientes" && m.puntos.filter((x) => x.muestra === p.muestra).every((x) => x.toma)) toast(`Muestra ${p.muestra} completa: cerrar y rotular la bolsa.`, 3500);
      m.siguiente = siguientePendiente(m, m.siguiente);
      guardar(); dibujarTodo();
    });
    const bd = $("#c-deshacer", panel);
    if (bd) bd.addEventListener("click", () => { p.toma = null; avisado = null; guardar(); dibujarTodo(); });
    const ir2 = $("#c-radio", panel);
    ir2.addEventListener("input", () => { const v = Geo.leerNumero(ir2.value); const ok = v > 0 && v <= 100; ir2.classList.toggle("invalido", !ok); if (ok) { conf.radio = v; guardarConf(); } });
    $("#c-vibrar", panel).addEventListener("change", (e) => { conf.vibrar = e.target.value === "1"; guardarConf(); });
  };

  // ---------- Pestaña Análisis ----------
  function panelAnalisis() {
    const L = lote(), m = muestreo(L);
    const ms = muestras(m);
    const vars = Geo.VARIABLES;
    const filas = ms.map((s) => {
      const lab = m.lab[s.etiqueta] || {};
      return `<tr><td>${esc(s.etiqueta)}<br><small>${esc(nombreAmb(L, s.amb))}</small></td>${vars.map((v) =>
        `<td><input class="celda" inputmode="decimal" data-m="${esc(s.etiqueta)}" data-v="${v.id}" value="${lab[v.id] !== undefined ? fmt(lab[v.id], v.dec).replace(/,0+$/, "") : ""}"></td>`).join("")}</tr>`;
    }).join("");
    const cargadas = ms.filter((s) => m.lab[s.etiqueta] && Object.keys(m.lab[s.etiqueta]).length).length;
    return `<div class="tarjeta"><h2>Resultados del laboratorio</h2>
      <p class="ayuda">${ms.length} muestra${ms.length === 1 ? "" : "s"}, ${cargadas} con datos. Vacío = sin dato. Se acepta coma o punto decimal.</p>
      <div class="fila-btn"><button class="btn sec chico" id="a-planilla">Planilla para el laboratorio (CSV)</button><button class="btn sec chico" id="a-importar">Importar resultados (CSV)</button></div>
      <p class="ayuda">La planilla lleva las etiquetas de las muestras; completada por el laboratorio se vuelve a importar tal cual.</p>
      <label class="campo"><span>Densidad aparente (g/cm³), para pasar los nitratos de ppm a kg N/ha</span><input type="text" inputmode="decimal" id="a-da" value="${fmt(m.da, 2)}"></label>
      <div class="tabla-env" style="max-height:340px"><table><thead><tr><th>Muestra</th>${vars.map((v) => `<th>${v.nombre}<br><small>${v.unidad || "&nbsp;"} ${v.capa}</small></th>`).join("")}</tr></thead>
      <tbody>${filas}</tbody></table></div></div>`;
  }
  conectar.analisis = (panel) => {
    const L = lote(), m = muestreo(L);
    $$("input.celda", panel).forEach((inp) => inp.addEventListener("input", () => {
      const v = Geo.leerNumero(inp.value), def = Geo.variable(inp.dataset.v);
      const ok = v === null || (isFinite(v) && v >= def.min && v <= def.max);
      inp.classList.toggle("invalido", !ok);
      inp.title = ok ? "" : `Entre ${def.min} y ${def.max}`;
      if (!ok) return;
      const et = inp.dataset.m;
      m.lab[et] = m.lab[et] || {};
      if (v === null) delete m.lab[et][def.id]; else m.lab[et][def.id] = v;
      guardar();
    }));
    const ida = $("#a-da", panel);
    ida.addEventListener("input", () => { const v = Geo.leerNumero(ida.value); const ok = v >= 0.8 && v <= 1.8; ida.classList.toggle("invalido", !ok); if (ok) { m.da = v; guardar(); } });
    $("#a-planilla", panel).addEventListener("click", () => {
      const filas = [["lote", "etiqueta", "ambiente", "piques", ...Geo.VARIABLES.map((v) => v.id)]];
      muestras(m).forEach((s) => filas.push([L.nombre, s.etiqueta, nombreAmb(L, s.amb), s.puntos.length, ...Geo.VARIABLES.map((v) => (m.lab[s.etiqueta] || {})[v.id] ?? "")]));
      guardarArchivo(`${nombreArchivo(L.nombre)}_laboratorio.csv`, Geo.escribirCSV(filas), "text/csv");
    });
    $("#a-importar", panel).addEventListener("click", async () => {
      const archivo = await elegirArchivo(".csv,.txt");
      if (!archivo) return;
      const r = Geo.leerLaboratorio(await archivo.text());
      if (!r.filas.length) { dialogo({ titulo: "No se pudo importar", html: r.errores.map((e) => `<p>${esc(e)}</p>`).join("") }); return; }
      const ms = muestras(m);
      const porEtq = new Map(ms.map((s) => [s.etiqueta.toLowerCase(), s]));
      let ok = 0;
      const noEncontradas = [];
      for (const f of r.filas) {
        const s = porEtq.get(f.etiqueta.toLowerCase());
        if (!s) { noEncontradas.push(f.etiqueta); continue; }
        m.lab[s.etiqueta] = Object.assign(m.lab[s.etiqueta] || {}, f.valores);
        ok++;
      }
      guardar(); dibujarTodo();
      const cols = Object.keys(r.columnas).map((k) => Geo.variable(k).nombre).join(", ");
      dialogo({
        titulo: "Resultados importados",
        html: `<p>${ok} de ${r.filas.length} filas cargadas. Columnas reconocidas: ${esc(cols)}.</p>
          ${noEncontradas.length ? `<p>Etiquetas que no están en el muestreo: ${esc(noEncontradas.slice(0, 15).join(", "))}${noEncontradas.length > 15 ? "…" : ""}</p>` : ""}
          ${r.errores.length ? `<p>Valores descartados:</p><ul>${r.errores.slice(0, 10).map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}`,
      });
    });
  };

  // ---------- Pestaña Resultados ----------
  const VARS_RES = [
    { id: "bray", nombre: "P Bray 1", unidad: "ppm", dec: 1 },
    { id: "nSuelo", nombre: "N nitratos 0–60", unidad: "kg N/ha", dec: 0 },
    { id: "arcilla", nombre: "Arcilla", unidad: "%", dec: 1 },
    { id: "mo", nombre: "MO", unidad: "%", dec: 2 },
    { id: "ph", nombre: "pH", unidad: "", dec: 1 },
    { id: "k", nombre: "K", unidad: "ppm", dec: 0 },
  ];
  // Resumen por ambiente: { grupos: [{id, nombre, color, ha, n, est: {var: estadisticas}}], lote }
  function resumen(L, m) {
    const ms = muestras(m);
    let grupos;
    if (L.ambientes.length) {
      grupos = L.ambientes.map((a) => ({ id: a.id, nombre: a.nombre, color: a.color, ha: haAmb(L, a) }));
      if (ms.some((s) => s.amb === null)) grupos.push({ id: null, nombre: "Fuera de ambientes", color: "#999", ha: null });
    } else grupos = [{ id: null, nombre: "Lote", color: "#fff", ha: Geo.medidas(L.anillos).ha }];
    for (const g of grupos) {
      const delGrupo = ms.filter((s) => s.amb === g.id);
      g.muestras = delGrupo.length;
      g.est = {};
      for (const v of VARS_RES) g.est[v.id] = Geo.estadisticas(delGrupo.map((s) => valorMuestra(m, s.etiqueta, v.id)));
    }
    // Promedio del lote ponderado por superficie (solo ambientes con superficie y dato).
    const lote = {};
    for (const v of VARS_RES) {
      const conDato = grupos.filter((g) => g.ha && g.est[v.id].n);
      const s = conDato.reduce((t, g) => t + g.ha, 0);
      lote[v.id] = s ? conDato.reduce((t, g) => t + g.ha * g.est[v.id].media, 0) / s : null;
    }
    return { grupos: grupos.filter((g) => g.muestras || g.id !== null || !L.ambientes.length), lote };
  }
  function panelResultados() {
    const L = lote(), m = muestreo(L);
    const r = resumen(L, m);
    const grilla = m.modo !== "ambientes";
    const celda = (est, v) => (est.n ? `${fmt(est.media, v.dec)}${grilla && est.cv !== null ? `<br><small>CV ${fmt(est.cv, 0)} %</small>` : ""}` : "—");
    const filas = r.grupos.map((g) => `<tr><td><span class="color" style="background:${g.color}"></span>${esc(g.nombre)}<br><small>${g.ha ? fmt(g.ha, 1) + " ha · " : ""}${g.muestras} muestra${g.muestras === 1 ? "" : "s"}</small></td>
      ${VARS_RES.map((v) => `<td>${celda(g.est[v.id], v)}</td>`).join("")}</tr>`).join("");
    const filaLote = r.grupos.length > 1 ? `<tr class="total"><td>Lote<br><small>ponderado por superficie</small></td>${VARS_RES.map((v) => `<td>${fmt(r.lote[v.id], v.dec)}</td>`).join("")}</tr>` : "";
    const e = escalaColor(m);
    const vsel = VARS_RES.find((v) => v.id === ui.colorVar);
    const leyenda = e ? [0, 0.25, 0.5, 0.75, 1].map((t) => `<span><span class="color" style="background:${rampa(t)}"></span>${fmt(e.min + t * (e.max - e.min), vsel.dec)}</span>`).join("") : "<span>Sin datos de esta variable.</span>";
    const sinN = r.grupos.some((g) => g.muestras && !g.est.nSuelo.n) && muestras(m).some((s) => (m.lab[s.etiqueta] || {}).n020 !== undefined);
    return `<div class="tarjeta"><h2>Resumen por ambiente</h2>
      <div class="tabla-env"><table><thead><tr><th>Ambiente</th>${VARS_RES.map((v) => `<th>${v.nombre}<br><small>${v.unidad || "&nbsp;"}</small></th>`).join("")}</tr></thead>
      <tbody>${filas}${filaLote}</tbody></table></div>
      ${sinN ? `<div class="aviso">El N de nitratos 0–60 cm se calcula solo en las muestras con las tres capas (0–20, 20–40 y 40–60 cm).</div>` : ""}
      <p class="ayuda">${grilla ? "Promedio de los puntos de cada ambiente y su coeficiente de variación." : "Valor de la muestra compuesta de cada ambiente."} N de nitratos = 2 × densidad aparente (${fmt(m.da, 2)}) × suma de las tres capas en ppm.</p></div>
      <div class="tarjeta"><h2>Mapa de la variable</h2>
        <div class="chips">${VARS_RES.map((v) => `<button class="chip ${ui.colorVar === v.id ? "activa" : ""}" data-color="${v.id}">${v.nombre}</button>`).join("")}</div>
        <div class="leyenda">${leyenda}</div></div>
      <div class="tarjeta"><h2>Pasar a la recomendación</h2>
        <p class="ayuda">Carga P Bray, nitratos 0–60 cm, arcilla y densidad aparente del ambiente elegido en la pestaña <b>Lote</b>. El cultivo, el rendimiento y la zona se eligen allá.</p>
        <div class="fila-btn">${r.grupos.filter((g) => g.muestras).map((g) => `<button class="btn chico" data-usar="${g.id ?? ""}"><span class="color" style="background:${g.color}"></span>${esc(g.nombre)}</button>`).join("")}
          ${r.grupos.filter((g) => g.muestras).length > 1 ? `<button class="btn sec chico" data-usar="__lote">Lote completo (ponderado)</button>` : ""}</div></div>
      <div class="tarjeta"><h2>Exportar</h2>
        <div class="fila-btn">
          <button class="btn sec chico" id="x-csv-amb">CSV por ambiente</button>
          <button class="btn sec chico" id="x-csv-pts">CSV de puntos</button>
          <button class="btn sec chico" id="x-kml">KML (Google Earth)</button>
          <button class="btn sec chico" id="x-geojson">GeoJSON (QGIS)</button>
        </div></div>`;
  }
  conectar.resultados = (panel) => {
    const L = lote(), m = muestreo(L);
    const base = `${nombreArchivo(L.nombre)}_${nombreArchivo(m.nombre)}`;
    $$("[data-color]", panel).forEach((b) => b.addEventListener("click", () => { ui.colorVar = b.dataset.color; dibujarTodo(); }));
    $$("[data-usar]", panel).forEach((b) => b.addEventListener("click", () => usarEnRecomendacion(L, m, b.dataset.usar)));
    $("#x-csv-amb", panel).addEventListener("click", () => {
      const r = resumen(L, m);
      const filas = [["ambiente", "superficie_ha", "muestras", ...VARS_RES.map((v) => `${v.id}${v.unidad ? ` (${v.unidad})` : ""}`), ...VARS_RES.map((v) => `cv_${v.id} (%)`)]];
      r.grupos.forEach((g) => filas.push([g.nombre, g.ha ? fmt(g.ha, 2) : "", g.muestras, ...VARS_RES.map((v) => (g.est[v.id].n ? fmt(g.est[v.id].media, v.dec + 1) : "")), ...VARS_RES.map((v) => (g.est[v.id].cv !== null ? fmt(g.est[v.id].cv, 1) : ""))]));
      guardarArchivo(`${base}_ambientes.csv`, Geo.escribirCSV(filas), "text/csv");
    });
    $("#x-csv-pts", panel).addEventListener("click", () => guardarArchivo(`${base}_puntos.csv`, Geo.escribirCSV(filasPuntos(L, m)), "text/csv"));
    $("#x-kml", panel).addEventListener("click", () => guardarArchivo(`${base}.kml`, exportarKML(L, m), "application/vnd.google-earth.kml+xml"));
    $("#x-geojson", panel).addEventListener("click", () => guardarArchivo(`${base}.geojson`, JSON.stringify(exportarGeoJSON(L, m)), "application/geo+json"));
  };

  // ---------- Exportaciones ----------
  const redondear = (v, dec) => (v === null || v === undefined || !isFinite(v) ? null : Math.round(v * 10 ** dec) / 10 ** dec);
  // Lleva los valores de un ambiente (o el promedio ponderado del lote) a la
  // pestaña Lote de Recomendación y costos. Los que faltan no se tocan.
  function usarEnRecomendacion(L, m, cual) {
    const r = resumen(L, m);
    let nombre, val;
    if (cual === "__lote") {
      nombre = "lote completo (promedio ponderado por superficie)";
      val = { bray: r.lote.bray, nSuelo: r.lote.nSuelo, arcilla: r.lote.arcilla };
    } else {
      const g = r.grupos.find((x) => String(x.id ?? "") === cual);
      if (!g) return;
      nombre = g.nombre;
      val = { bray: g.est.bray.media, nSuelo: g.est.nSuelo.media, arcilla: g.est.arcilla.media };
    }
    App.cargarAnalisis({
      bray: redondear(val.bray, 1), nSuelo: redondear(val.nSuelo, 0), arcilla: redondear(val.arcilla, 1), densidad: m.da,
      origen: `${L.nombre} · ${m.nombre} · ${nombre}`,
    });
    App.irA("lote");
  }
  function filasPuntos(L, m) {
    const filas = [["etiqueta", "muestra", "ambiente", "lat", "lon", "tomada", "fecha_toma", "lat_toma", "lon_toma", "precision_m", ...Geo.VARIABLES.map((v) => v.id)]];
    for (const p of m.puntos) {
      const lab = m.lab[p.muestra] || {};
      filas.push([p.id, p.muestra, nombreAmb(L, p.amb), fmt(p.c[1], 7), fmt(p.c[0], 7), p.toma ? "si" : "no",
        p.toma ? new Date(p.toma.t).toISOString() : "", p.toma ? fmt(p.toma.c[1], 7) : "", p.toma ? fmt(p.toma.c[0], 7) : "",
        p.toma && p.toma.prec !== null ? fmt(p.toma.prec, 1) : "", ...Geo.VARIABLES.map((v) => (lab[v.id] !== undefined ? fmt(lab[v.id], v.dec) : ""))]);
    }
    return filas;
  }
  function propsPunto(L, m, p) {
    const lab = m.lab[p.muestra] || {};
    const o = { etiqueta: p.id, muestra: p.muestra, ambiente: nombreAmb(L, p.amb), tomada: !!p.toma };
    if (p.toma) { o.fecha_toma = new Date(p.toma.t).toISOString(); o.lat_toma = p.toma.c[1]; o.lon_toma = p.toma.c[0]; o.precision_m = p.toma.prec; }
    for (const v of Geo.VARIABLES) if (lab[v.id] !== undefined) o[v.id] = lab[v.id];
    const n = Geo.nitratosKgHa([lab.n020, lab.n2040, lab.n4060], m.da);
    if (n !== null) o.nSuelo_kgha = redondear(n, 1);
    return o;
  }
  function exportarGeoJSON(L, m) {
    const r = resumen(L, m);
    const cerrar = (a) => a.concat([a[0]]);
    const fs = [{ type: "Feature", properties: { tipo: "lote", nombre: L.nombre, superficie_ha: redondear(Geo.medidas(L.anillos).ha, 2) }, geometry: { type: "Polygon", coordinates: L.anillos.map(cerrar) } }];
    for (const a of L.ambientes) {
      const g = r.grupos.find((x) => x.id === a.id);
      const props = { tipo: "ambiente", nombre: a.nombre, color: a.color, superficie_ha: redondear(g ? g.ha : null, 2), muestras: g ? g.muestras : 0 };
      if (g) for (const v of VARS_RES) if (g.est[v.id].n) props[v.id] = redondear(g.est[v.id].media, v.dec + 1);
      fs.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: a.anillos.map(cerrar) } });
    }
    for (const p of m.puntos) fs.push({ type: "Feature", properties: { tipo: "punto", ...propsPunto(L, m, p) }, geometry: { type: "Point", coordinates: p.c } });
    return { type: "FeatureCollection", name: `${L.nombre} - ${m.nombre}`, features: fs };
  }
  function exportarKML(L, m) {
    const capas = [
      { nombre: "Lote", poligonos: [{ nombre: L.nombre, anillos: L.anillos, color: "#ffffff", datos: { superficie_ha: fmt(Geo.medidas(L.anillos).ha, 2) } }] },
      { nombre: "Ambientes", poligonos: L.ambientes.map((a) => ({ nombre: a.nombre, anillos: a.anillos, color: a.color, datos: { superficie_ha: fmt(haAmb(L, a), 2) } })) },
      { nombre: "Puntos", puntos: m.puntos.map((p) => {
        const props = propsPunto(L, m, p);
        delete props.etiqueta;
        props.tomada = p.toma ? "sí" : "no";
        return { nombre: p.id, coord: p.c, color: p.toma ? "#2e7d32" : "#ffffff", datos: props };
      }) },
    ];
    return Geo.escribirKML(`${L.nombre} - ${m.nombre}`, capas);
  }

  // ================= GPS =================
  function iniciarGPS(centrarAlPrimero) {
    if (!navigator.geolocation) { gps.error = "este dispositivo no tiene GPS"; return; }
    if (gps.watch !== null) return;
    let primero = !!centrarAlPrimero;
    gps.watch = navigator.geolocation.watchPosition((pos) => {
      const c = pos.coords;
      gps.pos = [c.longitude, c.latitude];
      gps.prec = c.accuracy; gps.rumbo = c.heading !== null && !isNaN(c.heading) ? c.heading : null; gps.vel = c.speed; gps.t = Date.now(); gps.error = null;
      if (primero && mapa) { primero = false; const L = lote(); if (!tieneContorno(L) && (!ui.dibujo || !ui.dibujo.anillo.length)) mapa.vista(gps.pos, 16); }
      if (ui.seguir && mapa) mapa.vista(gps.pos);
      if (ui.pestana === "campo") alGPSCampo();
      if (mapa) mapa.redibujar();
    }, (err) => {
      gps.error = err.code === 1 ? "permiso de ubicación denegado" : err.code === 3 ? "tiempo agotado" : "no disponible";
      if (ui.pestana === "campo") alGPSCampo();
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
  }
  function pararGPS() {
    if (gps.watch !== null) navigator.geolocation.clearWatch(gps.watch);
    gps.watch = null;
  }

  // Pantalla encendida en la pestaña Campo.
  let bloqueoPantalla = null;
  async function pedirPantalla() {
    if (window.AndroidApp && window.AndroidApp.pantallaEncendida) { window.AndroidApp.pantallaEncendida(true); return; }
    if (bloqueoPantalla || !("wakeLock" in navigator)) return;
    try { bloqueoPantalla = await navigator.wakeLock.request("screen"); bloqueoPantalla.addEventListener("release", () => (bloqueoPantalla = null)); } catch (e) { /* nada */ }
  }
  function soltarPantalla() {
    if (window.AndroidApp && window.AndroidApp.pantallaEncendida) window.AndroidApp.pantallaEncendida(false);
    if (bloqueoPantalla) { bloqueoPantalla.release(); bloqueoPantalla = null; } }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && ui.pantalla === "lote" && ui.pestana === "campo") pedirPantalla(); });

  // ================= MENÚ =================
  const abrirMenu = async () => {
    const L = ui.pantalla === "lote" ? lote() : null;
    const item = (v, t, sub) => `<button class="menu-item" value="${v}">${t}${sub ? `<small>${sub}</small>` : ""}</button>`;
    const html = [
      L && tieneContorno(L) ? item("offline", "Guardar el mapa del lote para usar sin señal", "Imágenes satelitales del lote y alrededores") : "",
      item("respaldo", "Exportar respaldo", "Todos los lotes, ambientes, muestreos y análisis en un archivo"),
      item("restaurar", "Importar respaldo"),
      item("teselas", "Borrar mapas guardados", "Libera espacio en el teléfono"),
      item("ayuda", "Cómo se usa el muestreo"),
    ].join("");
    let elegido = null;
    await dialogo({
      titulo: "Menú", html, botones: [{ texto: "Cerrar", valor: null, clase: "sec" }],
      alAbrir: (d) => $$(".menu-item", d).forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); elegido = b.value; d.close(); })),
    });
    if (elegido === "offline") guardarMapaOffline(L);
    else if (elegido === "respaldo") guardarArchivo(`muestreo_respaldo_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: "muestreo-suelos", version: 1, ...datos }), "application/json");
    else if (elegido === "restaurar") restaurar();
    else if (elegido === "teselas") {
      const n = await Mapa.contarCache();
      if (await confirmar("¿Borrar los mapas guardados?", `<p>Hay ${n} imágenes guardadas. Se vuelven a descargar al mirar el mapa con conexión.</p>`, "Borrar", "peligro")) { await Mapa.borrarCache(); toast("Mapas borrados"); }
    } else if (elegido === "ayuda") ayuda();
  };
  $$("#m-menu-btn, #m-menu-btn2").forEach((b) => b.addEventListener("click", abrirMenu));

  async function guardarMapaOffline(L) {
    const b = Geo.limites([L.anillos[0]]);
    const mx = (b.x1 - b.x0) * 0.15 + 0.002, my = (b.y1 - b.y0) * 0.15 + 0.002;
    const lim = [b.x0 - mx, b.y0 - my, b.x1 + mx, b.y1 + my];
    let zmax = 18;
    while (zmax > 15 && Mapa.teselasDe(lim, 12, zmax).length > 1500) zmax--;
    const total = Mapa.teselasDe(lim, 12, zmax).length;
    if (!(await confirmar("Guardar el mapa del lote", `<p>Se descargan ${total} imágenes satelitales (zoom 12 a ${zmax}) para ver el lote sin señal. Conviene hacerlo con wifi.</p>`, "Descargar"))) return;
    toast("Descargando… 0 %", 60000);
    const r = await Mapa.descargar("satelite", lim, 12, zmax, (h, t) => { if (h % 20 === 0 || h === t) toast(`Descargando… ${Math.round((100 * h) / t)} %`, 60000); });
    toast(r.fallas ? `Listo, con ${r.fallas} imágenes que no se pudieron bajar.` : "Mapa del lote guardado.", 4000);
  }

  async function restaurar() {
    const archivo = await elegirArchivo(".json");
    if (!archivo) return;
    let obj;
    try { obj = JSON.parse(await archivo.text()); } catch (e) { obj = null; }
    if (!obj || obj.app !== "muestreo-suelos" || !Array.isArray(obj.lotes)) { dialogo({ titulo: "Archivo no válido", html: "<p>No es un respaldo de lotes de muestreo.</p>" }); return; }
    const v = await dialogo({
      titulo: "Importar respaldo", columna: true,
      html: `<p>El respaldo tiene ${obj.lotes.length} lote${obj.lotes.length === 1 ? "" : "s"}.</p>`,
      botones: [{ texto: "Agregar a los lotes actuales", valor: "agregar" }, { texto: "Reemplazar todo", valor: "reemplazar", clase: "peligro" }, { texto: "Cancelar", valor: null, clase: "sec" }],
    });
    if (!v) return;
    if (v === "reemplazar") datos.lotes = [];
    const ids = new Set(datos.lotes.map((l) => l.id));
    for (const l of obj.lotes) { if (ids.has(l.id)) l.id = id(); datos.lotes.push(l); }
    guardar(true);
    if (ui.pantalla === "lote") irInicio(); else dibujarInicio();
    toast("Respaldo importado");
  }

  function ayuda() {
    dialogo({
      titulo: "Ayuda",
      html: `<ol>
        <li><b>Ambientes</b> (contorno del lote): el lote se dibuja tocando las esquinas sobre el mapa, se marca caminando con el GPS o se importa (KML, KMZ, GeoJSON). Un KMZ de Soil Sampler trae el lote y su grilla de puntos.</li>
        <li>Los <b>ambientes</b> son zonas homogéneas del lote. Se dibujan o se importan de un mapa de ambientes hecho, por ejemplo, con imágenes satelitales, mapas de rendimiento o de suelos en QGIS.</li>
        <li><b>Diseño:</b>
          <ul><li><b>Grilla:</b> cada punto es una muestra. La intensidad se define con la distancia entre puntos o con los puntos por hectárea: al cambiar uno se actualiza el otro (grilla cuadrada: puntos/ha = 10.000 ÷ distancia²). La grilla se puede girar y correr para acomodarla al lote.</li>
          <li><b>Por ambientes:</b> cada ambiente da una muestra compuesta, formada por varios piques (habitualmente entre 15 y 30) repartidos en el ambiente.</li></ul>
          En los dos casos conviene alejarse del borde del lote (cabeceras, alambrados, caminos).</li>
        <li><b>Campo:</b> la flecha indica hacia dónde caminar y la distancia al punto. Al llegar, el teléfono vibra. «Tomar» guarda la hora y la posición real.</li>
        <li><b>Análisis:</b> la planilla CSV lleva las etiquetas de las muestras para el laboratorio; con los resultados cargados se vuelve a importar. Para N de nitratos se cargan las tres capas (0–20, 20–40 y 40–60 cm) en ppm.</li>
        <li><b>Resultados:</b> promedios por ambiente y mapa de cada variable. Con el botón de un ambiente, sus valores pasan a la pestaña <b>Lote</b> para calcular la dosis.</li></ol>`,
    });
  }
  // "Atrás" de Android: dentro del muestreo cierra diálogos y modos y vuelve a
  // la lista de lotes; después, lo que haga el resto de la app.
  const atrasGeneral = window.atrasApp;
  const muestreoVisible = () => $("#p-muestreo").classList.contains("activa");
  window.atrasApp = () => {
    const d = $("#m-dlg");
    if (d.open) { d.close(); return true; }
    if (muestreoVisible()) {
      if (ui.dibujo) { ui.dibujo = null; if (!tieneContorno(lote())) irInicio(); else dibujarTodo(); return true; }
      if (ui.edicion) { terminarEdicion(true); dibujarTodo(); return true; }
      if (ui.pantalla === "lote") { irInicio(); return true; }
    }
    return atrasGeneral ? atrasGeneral() : false;
  };

  // Al entrar a la pestaña se redibuja; al salir se apagan el GPS y la
  // pantalla encendida.
  App.registrar("muestreo", () => {
    if (ui.pantalla === "lote") {
      if (ui.pestana === "campo") iniciarGPS();
      dibujarTodo();
    } else dibujarInicio();
  });
  new MutationObserver(() => {
    if (!muestreoVisible()) { pararGPS(); soltarPantalla(); guardar(true); }
  }).observe($("#p-muestreo"), { attributes: true, attributeFilter: ["class"] });

  // ---------- Arranque ----------
  dibujarInicio();
  // Para pruebas desde la consola.
  window.__muestreo = { datos: () => datos, ui, regenerar, resumen };
})();

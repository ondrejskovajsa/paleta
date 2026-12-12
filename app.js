// Paleta – barvy z fotky pro web. Vše běží v prohlížeči, fotka se nikam neposílá.
"use strict";

const $ = (s) => document.querySelector(s);
const drop = $("#drop"), fileIn = $("#file"), cv = $("#photo"), ctx = cv.getContext("2d", { willReadFrequently: true });
const countIn = $("#count"), countOut = $("#countOut");
const state = { img: null, palette: [], sel: 0, theme: "dark", fmt: "css", roles: {} };

// ---------- převody barev ----------
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function rgbToOklab([r, g, b]) {
  r = toLin(r / 255); g = toLin(g / 255); b = toLin(b / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, bb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [r, g, bb].map((c) => Math.round(clamp01(toSrgb(clamp01(c))) * 255));
}
const hex = (rgb) => "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");
const chroma = (lab) => Math.hypot(lab[1], lab[2]);
const hue = (lab) => (Math.atan2(lab[2], lab[1]) * 180 / Math.PI + 360) % 360;
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360; }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}
const lum = ([r, g, b]) => 0.2126 * toLin(r / 255) + 0.7152 * toLin(g / 255) + 0.0722 * toLin(b / 255);
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// ---------- shlukování (k-means v OKLab) ----------
function extract(k) {
  const data = state.samples;
  if (!data) return [];
  const n = data.length / 3;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // k-means++: první střed náhodně, další úměrně čtverci vzdálenosti
  const C = [];
  const pick = (i) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  C.push(pick(Math.floor(rnd() * n)));
  const D = new Float32Array(n).fill(Infinity);
  while (C.length < k) {
    const c = C[C.length - 1]; let sum = 0;
    for (let i = 0; i < n; i++) { const d = (data[i * 3] - c[0]) ** 2 + (data[i * 3 + 1] - c[1]) ** 2 + (data[i * 3 + 2] - c[2]) ** 2; if (d < D[i]) D[i] = d; sum += D[i]; }
    let r = rnd() * sum, i = 0;
    for (; i < n - 1 && (r -= D[i]) > 0; i++);
    C.push(pick(i));
  }
  const asg = new Uint8Array(n), cnt = new Float64Array(k);
  for (let it = 0; it < 16; it++) {
    const S = Array.from({ length: k }, () => [0, 0, 0]); cnt.fill(0);
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < k; j++) { const d = (data[i * 3] - C[j][0]) ** 2 + (data[i * 3 + 1] - C[j][1]) ** 2 + (data[i * 3 + 2] - C[j][2]) ** 2; if (d < bd) { bd = d; best = j; } }
      asg[i] = best; cnt[best]++; S[best][0] += data[i * 3]; S[best][1] += data[i * 3 + 1]; S[best][2] += data[i * 3 + 2];
    }
    for (let j = 0; j < k; j++) if (cnt[j]) C[j] = S[j].map((v) => v / cnt[j]);
  }
  return C.map((lab, j) => ({ lab, rgb: oklabToRgb(lab), share: cnt[j] / n }))
    .filter((c) => c.share > 0)
    .sort((a, b) => a.lab[0] - b.lab[0]);
}

// ---------- načtení obrázku ----------
function loadImage(src) {
  const img = new Image();
  img.onload = () => { state.img = img; draw(); analyse(); };
  img.onerror = () => toast("Tenhle soubor se nepodařilo otevřít jako obrázek.");
  img.src = src;
}
function draw() {
  const img = state.img, max = 1400, s = Math.min(1, max / Math.max(img.width, img.height));
  cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  drop.classList.add("has");
  // vzorky pro shlukování ze zmenšené kopie
  const t = document.createElement("canvas"), ts = Math.min(1, 180 / Math.max(img.width, img.height));
  t.width = Math.max(1, Math.round(img.width * ts)); t.height = Math.max(1, Math.round(img.height * ts));
  const tc = t.getContext("2d"); tc.drawImage(img, 0, 0, t.width, t.height);
  const px = tc.getImageData(0, 0, t.width, t.height).data, out = [];
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200) out.push(...rgbToOklab([px[i], px[i + 1], px[i + 2]]));
  state.samples = Float32Array.from(out);
}
function analyse() {
  state.palette = extract(+countIn.value);
  state.sel = Math.min(state.sel, state.palette.length - 1);
  state.roles = {};
  render();
}
fileIn.addEventListener("change", () => { const f = fileIn.files[0]; if (f) loadImage(URL.createObjectURL(f)); });
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/")); if (f) loadImage(URL.createObjectURL(f)); });
document.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/")); if (f) loadImage(URL.createObjectURL(f)); });
// po nahrání se klikem do fotky vybírá barva (ne nový soubor)
drop.addEventListener("click", (e) => {
  if (e.target === fileIn || !drop.classList.contains("has")) return;
  e.preventDefault();
  const r = cv.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * cv.width), y = Math.floor((e.clientY - r.top) / r.height * cv.height);
  const x0 = Math.max(0, x - 2), y0 = Math.max(0, y - 2), d = ctx.getImageData(x0, y0, 5, 5).data;
  let s = [0, 0, 0], n = 0;
  for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; n++; }
  const rgb = s.map((v) => Math.round(v / n));
  if (!state.palette.length) return;
  state.palette[state.sel] = { rgb, lab: rgbToOklab(rgb), share: state.palette[state.sel].share };
  render();
  toast(`Vzorek ${state.sel + 1} nahrazen barvou ${hex(rgb)}`);
});
countIn.addEventListener("input", () => { countOut.textContent = countIn.value; if (state.samples) analyse(); });
$("#demo").addEventListener("click", () => loadImage(demoImage()));
$("#another").addEventListener("click", () => { fileIn.value = ""; fileIn.click(); });

// Ukázková "fotka": západ slunce nad mořem nakreslený na plátno
function demoImage() {
  const c = document.createElement("canvas"); c.width = 900; c.height = 600;
  const g = c.getContext("2d");
  let gr = g.createLinearGradient(0, 0, 0, 380);
  gr.addColorStop(0, "#1c1f4a"); gr.addColorStop(0.45, "#7a3b69"); gr.addColorStop(0.8, "#f08a4b"); gr.addColorStop(1, "#ffd27a");
  g.fillStyle = gr; g.fillRect(0, 0, 900, 380);
  g.fillStyle = "#fff1c9"; g.beginPath(); g.arc(560, 360, 70, 0, Math.PI * 2); g.fill();
  gr = g.createLinearGradient(0, 380, 0, 600); gr.addColorStop(0, "#2b4c6f"); gr.addColorStop(1, "#0e1a2b");
  g.fillStyle = gr; g.fillRect(0, 380, 900, 220);
  g.fillStyle = "rgba(255, 200, 120, .55)";
  for (let i = 0; i < 26; i++) g.fillRect(560 - 90 + Math.sin(i * 7) * 40, 392 + i * 8, 180 - i * 5, 2);
  g.fillStyle = "#14141c"; g.beginPath(); g.moveTo(0, 380); g.lineTo(0, 300); g.lineTo(140, 250); g.lineTo(260, 320); g.lineTo(330, 300); g.lineTo(420, 380); g.fill();
  g.fillStyle = "#2f6b4f"; g.beginPath(); g.ellipse(120, 600, 260, 70, 0, 0, Math.PI * 2); g.fill();
  return c.toDataURL("image/png");
}

// ---------- role (barvy pro web) ----------
const ROLES = [
  ["bg", "Pozadí"], ["surface", "Povrch"], ["text", "Text"], ["muted", "Tlumený text"], ["accent", "Akcent"], ["accent2", "Akcent 2"],
];
function autoRoles() {
  const P = state.palette, dark = state.theme === "dark";
  if (!P.length) return {};
  const byChroma = [...P].sort((a, b) => chroma(b.lab) * (0.5 + b.share) - chroma(a.lab) * (0.5 + a.share));
  const base = dark ? P[0] : P[P.length - 1];                     // nejtmavší / nejsvětlejší
  const h = Math.atan2(base.lab[2], base.lab[1]), c = Math.min(chroma(base.lab), 0.03);
  const tone = (L, cc = c) => { const rgb = oklabToRgb([L, cc * Math.cos(h), cc * Math.sin(h)]); return { rgb, lab: rgbToOklab(rgb), derived: true }; };
  const bg = dark ? tone(Math.min(base.lab[0], 0.2)) : tone(Math.max(base.lab[0], 0.97), Math.min(c, 0.015));
  const surface = dark ? tone(bg.lab[0] + 0.06) : tone(bg.lab[0] - 0.04, Math.min(c, 0.015));
  const text = dark ? tone(0.95, 0.01) : tone(0.22, 0.02);
  const muted = dark ? tone(0.74, 0.015) : tone(0.48, 0.02);
  // akcent: nejbarevnější barva, posunutá tak, aby na pozadí měla kontrast aspoň 3:1
  const fit = (col) => {
    let lab = [...col.lab];
    for (let i = 0; i < 40 && contrast(oklabToRgb(lab), bg.rgb) < 3; i++) lab[0] += dark ? 0.02 : -0.02;
    const rgb = oklabToRgb(lab); return { rgb, lab: rgbToOklab(rgb), derived: lab[0] !== col.lab[0] };
  };
  const a1 = byChroma[0];
  const a2 = byChroma.find((c2) => c2 !== a1 && Math.abs(((hue(c2.lab) - hue(a1.lab) + 540) % 360) - 180) > 30) || byChroma[1] || a1;
  return { bg, surface, text, muted, accent: fit(a1), accent2: fit(a2) };
}
function roleColors() {
  const auto = autoRoles(), out = {};
  for (const [k] of ROLES) { const r = state.roles[k]; out[k] = r === undefined || r === "auto" || !state.palette[r] ? auto[k] : state.palette[r]; }
  if (out.accent) out.onAccent = contrast(out.accent.rgb, [255, 255, 255]) >= contrast(out.accent.rgb, [11, 11, 12]) ? { rgb: [255, 255, 255] } : { rgb: [11, 11, 12] };
  return out;
}

// ---------- vykreslení ----------
function render() {
  const P = state.palette, sw = $("#swatches");
  sw.innerHTML = "";
  if (!P.length) { sw.innerHTML = '<p class="empty">Tady se objeví barvy z fotky.</p>'; renderRoles({}); return; }
  P.forEach((c, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sw" + (i === state.sel ? " sel" : "");
    const on = contrast(c.rgb, [255, 255, 255]) > contrast(c.rgb, [0, 0, 0]) ? "#fff" : "#000";
    const [hh, ss, ll] = rgbToHsl(c.rgb);
    b.innerHTML = `<div class="sw-c" style="background:${hex(c.rgb)};color:${on}"><span>${i + 1}</span><span class="sw-copy">kopírovat</span></div>
      <div class="sw-b"><span class="sw-hex">${hex(c.rgb)}</span><span class="sw-meta">rgb ${c.rgb.join(" ")}</span><span class="sw-meta">hsl ${hh} ${ss}% ${ll}%</span><span class="sw-meta">${Math.round(c.share * 100)} % fotky</span></div>`;
    b.title = "Vybrat (klik do fotky ho nahradí) a zkopírovat HEX";
    b.addEventListener("click", () => { state.sel = i; copy(hex(c.rgb)); render(); });
    sw.appendChild(b);
  });
  renderRoles(roleColors());
}
function renderRoles(R) {
  const box = $("#roles"); box.innerHTML = "";
  for (const [k, name] of ROLES) {
    const d = document.createElement("div"); d.className = "role";
    const col = R[k];
    const opts = ['<option value="auto">auto' + (col && col.derived ? " (upravená)" : "") + "</option>"].concat(state.palette.map((c, i) => `<option value="${i}" ${state.roles[k] == i ? "selected" : ""}>${i + 1} · ${hex(c.rgb)}</option>`));
    d.innerHTML = `<span class="role-dot" style="background:${col ? hex(col.rgb) : "transparent"}"></span><label>${name}<select data-role="${k}">${opts.join("")}</select></label>`;
    box.appendChild(d);
  }
  box.querySelectorAll("select").forEach((s) => s.addEventListener("change", () => { state.roles[s.dataset.role] = s.value === "auto" ? "auto" : +s.value; render(); }));
  // náhled
  const pv = $("#preview").style;
  const set = (v, c) => c && pv.setProperty(v, hex(c.rgb));
  set("--bg-c", R.bg); set("--surface-c", R.surface); set("--text-c", R.text); set("--muted-c", R.muted); set("--accent-c", R.accent); set("--accent2-c", R.accent2); set("--on-accent-c", R.onAccent);
  // kontrasty
  const checks = $("#checks"); checks.innerHTML = "";
  if (R.bg) {
    const pairs = [["Text na pozadí", R.text, R.bg, 4.5], ["Tlumený text na pozadí", R.muted, R.bg, 4.5], ["Text na povrchu", R.text, R.surface, 4.5], ["Akcent na pozadí", R.accent, R.bg, 3], ["Text tlačítka na akcentu", R.onAccent, R.accent, 4.5], ["Akcent 2 na pozadí", R.accent2, R.bg, 3]];
    for (const [name, fg, bg, need] of pairs) {
      const r = contrast(fg.rgb, bg.rgb);
      const cls = r >= 7 ? "ok" : r >= need ? "ok" : r >= 3 ? "mid" : "bad";
      const lab = r >= 7 ? "AAA" : r >= 4.5 ? "AA" : r >= 3 ? "AA velký" : "nevyhovuje";
      checks.insertAdjacentHTML("beforeend", `<div class="check"><span class="check-pair"><span style="background:${hex(bg.rgb)};color:${hex(fg.rgb)}">Aa</span></span><span class="check-name">${name}</span><span class="ratio">${r.toFixed(2)}:1</span><span class="badge ${cls}">${lab}</span></div>`);
    }
  }
  renderCode(R);
}
function exportText(R) {
  const P = state.palette;
  if (!P.length) return (window.T || ((c) => c))("/* Nejdřív nahrajte fotku */", "/* Upload a photo first */");
  const names = { bg: "bg", surface: "surface", text: "text", muted: "text-muted", accent: "accent", accent2: "accent-2", onAccent: "on-accent" };
  const roles = Object.entries(names).filter(([k]) => R[k]).map(([k, n]) => [n, hex(R[k].rgb)]);
  const pal = P.map((c, i) => [`palette-${i + 1}`, hex(c.rgb)]);
  switch (state.fmt) {
    case "scss": return [...pal, ...roles].map(([n, v]) => `$${n}: ${v};`).join("\n");
    case "tailwind": return `// tailwind.config.js\nexport default {\n  theme: {\n    extend: {\n      colors: {\n${[...roles, ...pal].map(([n, v]) => `        "${n}": "${v}",`).join("\n")}\n      },\n    },\n  },\n};`;
    case "json": return JSON.stringify({ theme: state.theme, roles: Object.fromEntries(roles), palette: pal.map(([, v]) => v) }, null, 2);
    default: return `:root {\n  /* role */\n${roles.map(([n, v]) => `  --${n}: ${v};`).join("\n")}\n\n  /* paleta z fotky */\n${pal.map(([n, v]) => `  --${n}: ${v};`).join("\n")}\n}`;
  }
}
function renderCode(R) { $("#code").textContent = exportText(R); }

document.querySelectorAll("[data-theme]").forEach((b) => b.addEventListener("click", () => {
  state.theme = b.dataset.theme; document.querySelectorAll("[data-theme]").forEach((x) => x.classList.toggle("on", x === b)); render();
}));
document.querySelectorAll("[data-fmt]").forEach((b) => b.addEventListener("click", () => {
  state.fmt = b.dataset.fmt; document.querySelectorAll("[data-fmt]").forEach((x) => x.classList.toggle("on", x === b)); renderCode(roleColors());
}));
$("#copy").addEventListener("click", () => copy($("#code").textContent));
$("#download").addEventListener("click", () => {
  const ext = { css: "css", scss: "scss", tailwind: "js", json: "json" }[state.fmt];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([$("#code").textContent], { type: "text/plain" }));
  a.download = state.fmt === "tailwind" ? "tailwind.config.js" : `paleta.${ext}`;
  a.click(); URL.revokeObjectURL(a.href);
});

function copy(text) {
  navigator.clipboard?.writeText(text).then(() => toast("Zkopírováno: " + (text.length > 30 ? "export" : text)), () => toast("Kopírování se nepovedlo"));
}
let tt;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("on"), 1800); }

render();

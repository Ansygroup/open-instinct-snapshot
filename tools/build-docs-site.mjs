#!/usr/bin/env node
// Copyright (c) the project owner
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(repo, "docs/site");
const nav = {
  en: ["Quickstart", "Owner policy", "Local checks", "Roadmap", "Live eval plan", "Navigation", "Language"],
  ar: ["البدء السريع", "سياسة المالك", "الفحوصات المحلية", "خارطة الطريق", "خطة التقييم", "التنقل", "اللغة"],
  es: ["Inicio rápido", "Política del propietario", "Comprobaciones locales", "Hoja de ruta", "Plan de evaluación", "Navegación", "Idioma"],
  fr: ["Démarrage rapide", "Politique du propriétaire", "Vérifications locales", "Feuille de route", "Plan d’évaluation", "Navigation", "Langue"],
  hi: ["त्वरित शुरुआत", "स्वामी नीति", "स्थानीय जाँच", "कार्ययोजना", "मूल्यांकन योजना", "नेविगेशन", "भाषा"],
  pt: ["Início rápido", "Política do proprietário", "Verificações locais", "Roteiro", "Plano de avaliação", "Navegação", "Idioma"],
  de: ["Schnellstart", "Eigentümerrichtlinie", "Lokale Prüfungen", "Fahrplan", "Evaluierungsplan", "Navigation", "Sprache"],
};
const targets = ["docs/QUICKSTART.md", "docs/OWNER-POLICY.md", "docs/ROUND-6-LOCAL-CHECKS.md", "docs/SUPER-ROADMAP.md", "docs/LIVE-EVAL-PLAN.md"].filter(f => fs.existsSync(path.join(repo, f)));
const escape = s => s.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const slug = s => s.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/\s+/g, "-");
const route = file => file === targets[0] ? "index.html" : `ref/${file.replace(/\.md$/i, ".html")}`;
const relative = (origin, destination) => path.posix.relative(path.posix.dirname(origin), destination);
const links = /`([^`]+)`|\[([^\]]+)\]\(([^\s)]+)\)|\*\*([^*]+)\*\*/g;

function renderMarkdown(text, file, resolveLink) {
  const ids = new Set();
  function inline(value, level = 0) {
    let out = "", last = 0;
    for (const match of value.matchAll(links)) {
      const [all, code, label, url, bold] = match;
      out += escape(value.slice(last, match.index));
      if (code) out += `<code>${escape(code)}</code>`;
      else if (bold) out += `<strong>${level < 2 ? inline(bold, level + 1) : escape(bold)}</strong>`;
      else out += `<a href="${escape(resolveLink(file, url))}">${level < 2 ? inline(label, level + 1) : escape(label)}</a>`;
      last = match.index + all.length;
    }
    return out + escape(value.slice(last));
  }
  const rows = text.replace(/<!--[^]*?-->/g, "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let code = null, list = null, table = false;
  const flushList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const flushTable = () => { if (table) { out.push("</tbody></table></div>"); table = false; } };
  const cells = row => row.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
  for (const [i, row] of rows.entries()) {
    if (row.startsWith("```")) {
      if (code !== null) { out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`); code = null; }
      else { flushList(); flushTable(); code = []; }
      continue;
    }
    if (code !== null) { code.push(row); continue; }
    if (row.trim().startsWith("|")) {
      flushList();
      if (!table && /^\|[\s:|-]+\|$/.test(rows[i + 1] ?? "")) {
        out.push(`<div class="table"><table><thead><tr>${cells(row).map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>`); table = true; continue;
      }
      if (table) { if (!/^\|[\s:|-]+\|$/.test(row)) out.push(`<tr>${cells(row).map(c => `<td>${inline(c)}</td>`).join("")}</tr>`); continue; }
    }
    flushTable();
    const item = /^\s*(?:([-*])|(\d+)\.)\s+(.+)$/.exec(row);
    if (item) { const next = item[1] ? "ul" : "ol"; if (next !== list) { flushList(); list = next; out.push(`<${list}>`); } out.push(`<li>${inline(item[3])}</li>`); continue; }
    flushList();
    if (!row.trim()) continue;
    const heading = /^(#{1,6})\s+(.+)$/.exec(row);
    if (heading) {
      const level = heading[1].length;
      const base = slug(heading[2]) || "section";
      let id = base, seq = 2;
      while (ids.has(id)) id = `${base}-${seq++}`;
      ids.add(id);
      out.push(`<h${level} id="${escape(id)}">${inline(heading[2])}</h${level}>`);
    } else if (/^---+$/.test(row.trim())) out.push("<hr>");
    else if (row.startsWith("> ")) out.push(`<blockquote>${inline(row.slice(2))}</blockquote>`);
    else out.push(`<p>${inline(row.trim())}</p>`);
  }
  flushList(); flushTable();
  if (code !== null) throw new Error(`Unclosed code fence: ${file}`);
  return out.join("\n");
}

const style = `:root{color-scheme:light;font:16px/1.66 system-ui;color:#13223b;background:#f3f5fa}body{margin:0}.bar{background:#142b49;color:white}.bar>div{max-width:76rem;margin:auto;padding:1.15rem 1.5rem}.bar strong{letter-spacing:.02em;font-size:1.3rem}.bar p{margin:.35rem 0}.bar select{font:inherit;margin-inline-start:.5rem}.bar nav{display:flex;gap:.7rem 1.3rem;flex-wrap:wrap;margin-top:.7rem}.bar a{color:#e1f2ff}.bar a[aria-current]{font-weight:bold;text-decoration-thickness:3px}article{max-width:74rem;margin:1.5rem auto;padding:1.4rem 1.6rem;background:white;border:1px solid #e0e6ef;border-radius:.65rem}h1,h2,h3{line-height:1.2}pre,.table{overflow:auto}pre{padding:1rem;background:#eef3fb;border-radius:.4rem}code{color:#284568;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{text-align:start;padding:.4rem .55rem;border-bottom:1px solid #dce5f1;vertical-align:top}th{background:#edf2fb}a{color:#194f9a}blockquote{border-inline-start:.25rem solid #6991c4;margin-inline:0;padding-inline:1rem}footer{max-width:74rem;margin:1rem auto;padding:0 1.5rem;color:#54637a}`;
function buildPages() {
  const pages = new Map(), discovered = new Set(targets);
  const resolve = (file, link) => {
    if (/^https?:\/\//i.test(link)) return link;
    if (link.startsWith("#")) return link;
    if (/^[a-z]+:|^\/|\?/.test(link)) throw new Error(`Unsupported docs link: ${file} → ${link}`);
    const [local, hash] = link.split("#", 2);
    const dest = path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURIComponent(local)));
    if (dest.startsWith("../") || !/\.md$/i.test(dest) || !fs.existsSync(path.join(repo, dest))) throw new Error(`Missing docs link: ${file} → ${link}`);
    discovered.add(dest);
    return relative(route(file), route(dest)) + (hash === undefined ? "" : `#${hash}`);
  };
  for (const file of discovered) {
    const md = fs.readFileSync(path.join(repo, file), "utf8");
    const title = /^#\s+(.+)$/m.exec(md)?.[1].replace(/`/g, "") ?? "Open Instinct Super docs";
    const body = renderMarkdown(md, file, resolve);
    const hrefs = targets.map((target, i) => `<a data-nav="${i}" href="${escape(relative(route(file), route(target)) || path.posix.basename(route(target)))}"${file === target ? ' aria-current="page"' : ""}>${escape(nav.en[i])}</a>`).join("");
    const js = `const labels=${JSON.stringify(nav)};const s=document.querySelector('select');const n=document.querySelector('nav');const b=document.querySelector('.bar');function apply(lang){if(!Object.hasOwn(labels,lang))lang='en';s.value=lang;const t=labels[lang];b.lang=lang;b.dir=lang==='ar'?'rtl':'ltr';n.setAttribute('aria-label',t[5]);document.querySelector('#language-label').textContent=t[6];for(const a of document.querySelectorAll('[data-nav]')){a.textContent=t[Number(a.dataset.nav)];const url=new URL(a.href);url.searchParams.set('nav',lang);a.href=url.href}}apply(new URL(location.href).searchParams.get('nav')||'en');s.addEventListener('change',()=>{apply(s.value);const url=new URL(location.href);url.searchParams.set('nav',s.value);try{history.replaceState(null,'',url)}catch{}});`;
    pages.set(route(file), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>${style}</style></head><body><header class="bar"><div><strong>Open Instinct Super</strong><p><label><span id="language-label">Language</span><select aria-labelledby="language-label">${Object.keys(nav).map(lang => `<option value="${lang}">${lang}</option>`).join("")}</select></label></p><nav aria-label="Navigation">${hrefs}</nav></div></header><article lang="en" dir="ltr">\n${body}\n</article><footer>Documentation is in English. The language selector changes navigation labels only.</footer><script>${js}</script></body></html>\n`);
  }
  return pages;
}
function checkLinks(pages) {
  let count = 0;
  for (const [page, html] of pages) for (const link of html.matchAll(/\bhref="([^"]+)"/g)) {
    const href = link[1];
    if (/^https?:\/\//i.test(href)) continue; // site checks never contact external URLs
    const [file, anchor] = href.split("#", 2);
    const dest = file ? path.posix.normalize(path.posix.join(path.posix.dirname(page), decodeURIComponent(file))) : page;
    const linked = pages.get(dest);
    if (!linked || (anchor && !linked.includes(` id="${escape(decodeURIComponent(anchor))}"`))) throw new Error(`Broken site link: ${page} → ${href}`);
    count++;
  }
  return count;
}
try {
  const pages = buildPages();
  const links = checkLinks(pages);
  if (process.argv.includes("--check")) {
    let caught = false;
    try { checkLinks(new Map([["index.html", '<a href="missing.html">Broken fixture</a>']])); } catch { caught = true; }
    if (!caught) throw new Error("Broken-link fixture was accepted");
    for (const [name, body] of pages) if (fs.readFileSync(path.join(output, name), "utf8") !== body) throw new Error(`Generated docs are stale: ${name}`);
    console.log(`Docs link check passed: ${pages.size} pages, ${links} local links; broken-link fixture rejected.`);
  } else {
    for (const [name, body] of pages) { const file = path.join(output, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
    console.log(`Generated ${pages.size} offline docs pages.`);
  }
} catch (e) { console.error(e.message); process.exitCode = 1; }

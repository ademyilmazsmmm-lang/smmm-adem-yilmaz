(() => {
  // Tekrar tiklaninca: calisiyorsa kapat.
  if (window.__lucaYanYana) { window.__lucaYanYana.stop(); return; }

  const Z = 2147483000;
  const saved = [];            // {el, style}
  let ui = null, picking = null;

  const css = (el, props) => Object.assign(el.style, props);
  const mk = (tag, props, text) => { const e = document.createElement(tag); css(e, props || {}); if (text) e.textContent = text; return e; };

  function toast(text) {
    if (!ui) {
      ui = mk("div", { position: "fixed", top: "8px", left: "50%", transform: "translateX(-50%)", zIndex: Z + 10,
        background: "#1f2937", color: "#fff", font: "13px/1.4 system-ui,sans-serif", padding: "8px 12px",
        borderRadius: "8px", boxShadow: "0 2px 10px rgba(0,0,0,.4)", display: "flex", gap: "8px", alignItems: "center" });
      document.documentElement.appendChild(ui);
    }
    ui.replaceChildren(mk("span", {}, text));
    return ui;
  }
  function btn(label, fn) {
    const b = mk("button", { cursor: "pointer", border: "0", borderRadius: "6px", padding: "3px 8px", font: "inherit" }, label);
    b.addEventListener("click", fn);
    ui.appendChild(b);
  }

  // Bir bolumu secmek icin seffaf yakalama katmani: iframe'lerin uzerinde de calisir.
  function pick(prompt, exclude) {
    return new Promise((resolve) => {
      toast(prompt);
      btn("İptal", () => { cleanup(); resolve(null); });
      const layer = mk("div", { position: "fixed", inset: "0", zIndex: Z, cursor: "crosshair" });
      const box = mk("div", { position: "fixed", zIndex: Z + 1, pointerEvents: "none",
        outline: "3px solid #2563eb", background: "rgba(37,99,235,.15)" });
      document.documentElement.append(layer, box);
      let cur = null;
      const at = (x, y) => {
        layer.style.display = "none";
        let el = document.elementFromPoint(x, y);
        layer.style.display = "";
        while (el && (el === document.body || el === document.documentElement || exclude.includes(el))) el = el === document.body ? null : el.parentElement;
        return el;
      };
      layer.addEventListener("mousemove", (e) => {
        cur = at(e.clientX, e.clientY);
        if (!cur) { box.style.display = "none"; return; }
        const r = cur.getBoundingClientRect();
        css(box, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
      });
      // Tikla: secili elemanin ust ogesine cikmak icin tekerlek / yukari ok.
      layer.addEventListener("wheel", (e) => { if (cur && cur.parentElement && e.deltaY < 0) { cur = cur.parentElement;
        const r = cur.getBoundingClientRect(); css(box, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" }); e.preventDefault(); } }, { passive: false });
      layer.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); const r = cur; cleanup(); resolve(r); });
      function cleanup() { layer.remove(); box.remove(); picking = null; }
      picking = cleanup;
    });
  }

  function place(el, left, width) {
    saved.push({ el, style: el.getAttribute("style") });
    css(el, { position: "fixed", top: "0", left, width, height: "100vh", margin: "0", maxWidth: "none",
      maxHeight: "none", overflow: "auto", zIndex: Z - 10, background: "#fff", boxSizing: "border-box" });
  }

  function restore() {
    while (saved.length) { const { el, style } = saved.pop(); style == null ? el.removeAttribute("style") : el.setAttribute("style", style); }
  }

  function stop() {
    if (picking) picking();
    restore();
    if (ui) ui.remove();
    delete window.__lucaYanYana;
  }

  async function run() {
    const a = await pick("1/2: Soldaki bölüme tıklayın (puantaj). Üst öğeye çıkmak için tekerleği yukarı çevirin.", []);
    if (!a) return stop();
    const b = await pick("2/2: Sağdaki bölüme tıklayın (özet).", [a]);
    if (!b) return stop();
    if (a.contains(b) || b.contains(a)) { toast("İki bölüm iç içe seçilmiş; tekrar deneyin."); btn("Kapat", stop); return; }
    place(a, "0", "50vw");
    place(b, "50vw", "50vw");
    toast("Yan yana görünüm açık.");
    btn("Yer değiştir", () => { restore(); place(b, "0", "50vw"); place(a, "50vw", "50vw"); [a, b].reverse(); });
    btn("Kapat", stop);
  }

  window.__lucaYanYana = { stop };
  run();
})();

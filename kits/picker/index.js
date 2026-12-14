/*
 * `picker` package: the attach sheet, published as the `picker` service for any package.
 *
 *   const pk = eyrie.service("picker");
 *   pk && pk.open({ max: 4, add(files) { ... }, tab: "gallery" });   // -> {close}
 *   pk.isOpen(); pk.close();
 *
 * A bottom sheet with three tabs, Camera | Gallery | Files.
 *   Camera  live viewfinder (getUserMedia), shutter adds the shot to the selection.
 *   Gallery recent photos from the device library (`mediaList`), tap to select, numbered.
 *   Files   recent documents on the device (`mediaList kind=file`, needs all-files access),
 *           with "Browse" handing off to the system picker (its own <input type=file>).
 *           Without all-files access it shows "Browse" plus an Allow prompt.
 * Chosen files go back as `File`s through `add(files)`. Hardware back closes it (`eyrie.pushBack`).
 */
(function () {
  const E = window.eyrie;
  const css = `
  .pk { position:fixed; inset:0; left:var(--reserve-left, 0px); z-index:var(--z-picker, 9000); display:flex; flex-direction:column; justify-content:flex-end; background:color-mix(in srgb, var(--scrim) 0%, transparent); transition:background-color .22s; }
  .pk.on { background:color-mix(in srgb, var(--scrim) 60%, transparent); }
  .pk-sheet { will-change:transform; position:relative; height:min(72vh, 620px); max-height:calc(100% - var(--safe-top) - 24px); background:var(--panel); border-radius:18px 18px 0 0; border-top:1px solid var(--line); display:flex; flex-direction:column; transform:translateY(100%); transition:transform .26s cubic-bezier(.2,.8,.2,1); padding-bottom:var(--safe-bottom); overflow:hidden; }
  .pk.on .pk-sheet { transform:translateY(0); }
  .pk-sheet.drag { transition:none; }
  .pk-grab { flex:none; height:22px; display:flex; align-items:center; justify-content:center; touch-action:none; }
  .pk-grab::before { content:""; width:38px; height:4px; border-radius:2px; background:var(--muted); opacity:.6; }
  .pk-body { flex:1; min-height:0; position:relative; }
  .pk-pane { position:absolute; inset:0; opacity:0; visibility:hidden; transition:opacity .16s, visibility 0s .16s; }
  .pk-pane.on { opacity:1; visibility:visible; transition:opacity .16s; }
  .pk-grid { position:absolute; inset:0; overflow-y:auto; display:grid; grid-template-columns:repeat(3,1fr); gap:2px; padding:0 2px 72px; align-content:start; }
  .pk-cell { position:relative; height:0; padding-top:100%; background:var(--card); overflow:hidden; contain:strict; }
  .pk-cell img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; opacity:0; transition:transform .15s, opacity .2s; }
  .pk-cell img.ld { opacity:1; }
  .pk-cell.sel img { transform:scale(.86); }
  .pk-cell .ck { position:absolute; top:6px; right:6px; width:24px; height:24px; border-radius:50%; border:2px solid #fff; background:rgba(0,0,0,.25); color:#000; font:600 13px/20px system-ui; text-align:center; box-shadow:0 1px 4px rgba(0,0,0,.5); }
  .pk-cell.sel .ck { background:var(--accent); border-color:var(--accent); }
  .pk-cell.cam { color:#fff; background:#000; }
  .pk-cell.cam video { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; opacity:0; transition:opacity .2s; }
  .pk-cell.cam video.live { opacity:1; }
  .pk-cell.cam svg { position:absolute; left:50%; top:50%; margin:-15px 0 0 -15px; width:30px; height:30px; filter:drop-shadow(0 1px 3px rgba(0,0,0,.7)); }
  .pk-msg { position:absolute; inset:0; display:flex; flex-direction:column; gap:12px; align-items:center; justify-content:center; color:var(--muted); text-align:center; padding:24px; }
  .pk-msg button, .pk-note button { background:none; border:1px solid var(--accent); color:var(--accent); border-radius:18px; padding:8px 18px; font:inherit; }
  .pk-note { grid-column:1/-1; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; color:var(--muted); font-size:13px; }
  .pk-note button { padding:4px 12px; font-size:13px; }
  .pk-cam { position:absolute; inset:0; background:#000; }
  .pk-cam video, .pk-freeze { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
  .pk-cam video { opacity:0; transition:opacity .18s; }
  .pk-cam video.live { opacity:1; }
  .pk-cam video.mirror { transform:scaleX(-1); }
  .pk-freeze { filter:blur(14px) brightness(.7); transform:scale(1.06); opacity:0; transition:opacity .18s; pointer-events:none; }
  .pk-freeze.on { opacity:1; transition:none; }
  .pk-files { position:absolute; inset:0; overflow-y:auto; padding:0 0 72px; }
  .pk-row { display:flex; align-items:center; gap:12px; padding:10px 14px; }
  .pk-row:active { background:var(--press); }
  .pk-ic { flex:none; position:relative; width:42px; height:42px; border-radius:10px; background:var(--raise); color:var(--accent); display:flex; align-items:center; justify-content:center; font:700 10px system-ui; letter-spacing:.3px; }
  .pk-row.sel .pk-ic { background:var(--accent); color:var(--on-accent); }
  .pk-tx { flex:1; min-width:0; }
  .pk-nm { color:var(--text); font-size:15px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pk-sub { color:var(--muted); font-size:12px; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pk-row .ck { position:static; flex:none; width:22px; height:22px; border-radius:50%; border:2px solid var(--muted); font:600 12px/18px system-ui; text-align:center; color:var(--on-accent); }
  .pk-row.sel .ck { background:var(--accent); border-color:var(--accent); }
  .pk-hd { padding:14px 14px 6px; color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.6px; }
  .pk-shoot { position:absolute; left:50%; bottom:22px; width:68px; height:68px; margin-left:-34px; border-radius:50%; border:4px solid #fff; background:rgba(255,255,255,.25); }
  .pk-shoot:active { background:rgba(255,255,255,.6); }
  .pk-flip { position:absolute; right:26px; bottom:34px; width:44px; height:44px; border-radius:50%; border:0; background:rgba(0,0,0,.45); color:#fff; display:flex; align-items:center; justify-content:center; }
  .pk-flip svg, .pk-tab svg { width:22px; height:22px; }
  .pk-flash { position:absolute; inset:0; background:#fff; opacity:0; pointer-events:none; transition:opacity .25s; }
  .pk-flash.on { opacity:.7; transition:none; }
  .pk-shot { position:absolute; left:18px; bottom:28px; width:52px; height:52px; border-radius:10px; border:2px solid #fff; object-fit:cover; opacity:0; transform:scale(.6); pointer-events:none; transition:opacity .16s, transform .22s cubic-bezier(.2,.8,.2,1); }
  .pk-shot.on { opacity:1; transform:none; pointer-events:auto; }
  .pk-tabs { flex:none; display:flex; border-top:1px solid var(--line); background:var(--panel); }
  .pk-tab { flex:1; display:flex; flex-direction:column; align-items:center; gap:2px; padding:8px 0 10px; background:none; border:0; color:var(--muted); font:12px system-ui; }
  .pk-tab.on { color:var(--accent); }
  .pk-add { position:absolute; right:14px; bottom:12px; z-index:2; display:flex; opacity:0; transform:translateY(10px) scale(.9); pointer-events:none; transition:opacity .16s, transform .22s cubic-bezier(.2,.8,.2,1); align-items:center; gap:8px; height:44px; padding:0 18px; border-radius:22px; border:0; background:var(--accent); color:var(--on-accent); font:600 15px system-ui; box-shadow:0 4px 14px rgba(0,0,0,.45); }
  .pk-add.on { opacity:1; transform:none; pointer-events:auto; }
  `;
  const I_CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
  const I_GAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m4 18 5-5 4 4 3-3 4 4"/></svg>';
  const I_FILE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/></svg>';
  const I_FLIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/></svg>';
  const PAGE = 60;
  // WebView paints a grey play-button poster on a <video> with no frame yet; this hides it.
  const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function fmtSize(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
    return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + " MB";
  }
  function fmtDate(ms) {
    const d = new Date(ms), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
  }
  function ext(name, mime) {
    const m = /\.([a-z0-9]{1,5})$/i.exec(name || "");
    return (m ? m[1] : (mime || "").split("/")[1] || "file").slice(0, 4).toUpperCase();
  }

  const P = E.pkg();
  let styled = false;
  let cur = null; // the open sheet's controller

  function open(opts) {
    if (cur) cur.close();
    if (!styled) { styled = true; P.style(css); }
    const max = Math.max(1, opts.max || 1);
    const sel = []; // [{key, file?, item?, url}]
    const root = document.createElement("div");
    root.className = "pk";
    root.innerHTML = `<div class="pk-sheet"><div class="pk-grab"></div><div class="pk-body">
      <div class="pk-pane" data-p="camera"><div class="pk-cam"><video playsinline muted poster="${BLANK}"></video><canvas class="pk-freeze"></canvas><div class="pk-flash"></div>
        <img class="pk-shot" alt=""><button class="pk-shoot" aria-label="Take photo"></button><button class="pk-flip" aria-label="Switch camera">${I_FLIP}</button></div></div>
      <div class="pk-pane" data-p="gallery"><div class="pk-grid"></div></div>
      <div class="pk-pane" data-p="files"><div class="pk-files"></div></div>
      <button class="pk-add"></button></div>
      <div class="pk-tabs"><button class="pk-tab" data-t="camera">${I_CAM}Camera</button><button class="pk-tab" data-t="gallery">${I_GAL}Gallery</button><button class="pk-tab" data-t="files">${I_FILE}Files</button></div></div>`;
    document.body.appendChild(root);
    const sheet = root.querySelector(".pk-sheet");
    const grid = root.querySelector(".pk-grid");
    const addBtn = root.querySelector(".pk-add");
    const camVideo = root.querySelector(".pk-cam video");
    let tab = null, stream = null, facing = "environment", closed = false;

    // ---- selection ----
    function renderSel() {
      for (const c of root.querySelectorAll("[data-k]")) {
        const i = sel.findIndex((s) => s.key === c.dataset.k);
        c.classList.toggle("sel", i >= 0);
        c.querySelector(".ck").textContent = i >= 0 ? String(i + 1) : "";
      }
      addBtn.classList.toggle("on", sel.length > 0);
      addBtn.textContent = sel.length > 1 ? `Add ${sel.length}` : "Add";
      const shot = root.querySelector(".pk-shot");
      const last = sel.filter((s) => s.file).pop();
      shot.classList.toggle("on", !!last);
      if (last) shot.src = last.url;
    }
    function toggle(entry) {
      const i = sel.findIndex((s) => s.key === entry.key);
      if (i >= 0) { const [s] = sel.splice(i, 1); if (s.file && s.url) URL.revokeObjectURL(s.url); }
      else if (sel.length >= max) { E.call("haptic", { kind: "long" }); return; }
      else { sel.push(entry); E.call("haptic", { kind: "tap" }); }
      renderSel();
    }
    async function commit() {
      if (!sel.length) return;
      addBtn.disabled = true;
      const files = [];
      for (const s of sel) {
        if (s.file) { files.push(s.file); continue; }
        try {
          const r = await fetch(s.full);
          if (!r.ok) throw new Error("HTTP " + r.status);
          const b = await r.blob();
          files.push(new File([b], s.item.name || s.item.id, { type: s.item.mime || b.type, lastModified: s.item.date }));
        } catch (e) { E.log("warn", "picker read " + s.key + ": " + e.message); }
      }
      close();
      if (files.length) opts.add(files);
    }
    addBtn.addEventListener("click", commit);

    // ---- camera ----
    // Flip/restart without a flash: blur the last frame over the video until the new stream plays.
    function freeze(video) {
      const fz = video.parentNode.querySelector(".pk-freeze");
      if (!fz || !video.videoWidth) return null;
      fz.width = Math.min(480, video.videoWidth);
      fz.height = Math.round(fz.width * video.videoHeight / video.videoWidth);
      const g = fz.getContext("2d");
      if (video.classList.contains("mirror")) { g.translate(fz.width, 0); g.scale(-1, 1); }
      g.drawImage(video, 0, 0, fz.width, fz.height);
      g.setTransform(1, 0, 0, 1, 0, 0);
      fz.classList.add("on");
      return fz;
    }
    let camSeq = 0;
    async function startCam(video) {
      const seq = ++camSeq;
      const fz = freeze(video);
      stopCam();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      } catch (e) { stream = null; return false; }
      if (closed || seq !== camSeq) { if (seq === camSeq) stopCam(); return false; }
      video.classList.remove("live");
      video.srcObject = stream;
      video.classList.toggle("mirror", facing === "user");
      const shown = () => { if (seq !== camSeq) return; video.classList.add("live"); if (fz) fz.classList.remove("on"); };
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(shown);
      else video.addEventListener("playing", shown, { once: true });
      await video.play().catch(() => {});
      return true;
    }
    function stopCam() {
      if (stream) for (const t of stream.getTracks()) t.stop();
      stream = null;
      for (const v of root.querySelectorAll("video")) { v.srcObject = null; v.classList.remove("live"); }
    }
    async function shoot() {
      const v = camVideo;
      if (!stream || !v.videoWidth) return;
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext("2d");
      if (facing === "user") { g.translate(c.width, 0); g.scale(-1, 1); }
      g.drawImage(v, 0, 0);
      const fl = root.querySelector(".pk-flash");
      fl.classList.add("on"); requestAnimationFrame(() => requestAnimationFrame(() => fl.classList.remove("on")));
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
      if (!blob) return;
      const ts = new Date();
      const name = "IMG_" + ts.toISOString().replace(/\D/g, "").slice(0, 14) + ".jpg";
      const file = new File([blob], name, { type: "image/jpeg", lastModified: ts.getTime() });
      if (sel.length >= max) { E.call("haptic", { kind: "long" }); return; }
      sel.push({ key: "shot:" + ts.getTime(), file, url: URL.createObjectURL(file) });
      E.call("haptic", { kind: "tap" });
      renderSel();
    }
    root.querySelector(".pk-shoot").addEventListener("click", shoot);
    root.querySelector(".pk-flip").addEventListener("click", () => {
      facing = facing === "environment" ? "user" : "environment";
      startCam(camVideo).then((ok) => { if (!ok) camFail(); });
    });
    function camFail() {
      const p = root.querySelector('[data-p="camera"]');
      if (p.querySelector(".pk-msg")) return;
      const m = document.createElement("div");
      m.className = "pk-msg";
      m.innerHTML = `<div>Camera unavailable.</div><button>Try again</button>`;
      m.querySelector("button").addEventListener("click", () => { m.remove(); startCam(camVideo).then((ok) => { if (!ok) camFail(); }); });
      p.appendChild(m);
    }

    // ---- gallery ----
    let base = "", offset = 0, more = true, loading = false, access = "";
    function msg(html, btn, fn, btn2, fn2) {
      grid.innerHTML = "";
      const m = document.createElement("div");
      m.className = "pk-msg";
      m.innerHTML = `<div>${html}</div>` + (btn ? `<button>${btn}</button>` : "") + (btn2 ? `<button>${btn2}</button>` : "");
      const bs = m.querySelectorAll("button");
      if (btn) bs[0].addEventListener("click", fn);
      if (btn2) bs[1].addEventListener("click", fn2);
      grid.appendChild(m);
    }
    async function ensureMedia() {
      const st = (E.call("permission", { action: "check", names: ["media"] }) || {}).state || {};
      if (st.media && st.media !== "denied") return st.media;
      const r = await E.rpc("permission", { action: "request", names: ["media"] }, 120000).catch(() => ({}));
      return r.media || "denied";
    }
    async function loadGallery(reset) {
      if (loading || (!more && !reset)) return;
      loading = true;
      if (reset) { offset = 0; more = true; grid.innerHTML = ""; }
      try {
        if (reset) {
          access = await ensureMedia();
          // Denied (even for good, after two refusals) still picks through the system Photo Picker.
          if (access === "denied") {
            msg("Allow photo access to pick from your gallery, or open your photos.", "Open photos", () => { close(); browse(max, opts.add, "image/*,video/*"); },
              "Allow", async () => {
                const r = await E.rpc("permission", { action: "request", names: ["media"] }, 120000).catch(() => ({}));
                if ((r.media || "denied") === "denied") E.call("openAppSettings", { name: "media" }); else if (!closed) loadGallery(true);
              });
            return;
          }
          // Telegram-style: the first tile is a live camera that switches to the Camera tab.
          const cam = document.createElement("div");
          cam.className = "pk-cell cam";
          cam.innerHTML = `<video playsinline muted poster="${BLANK}"></video>${I_CAM}`;
          cam.addEventListener("click", () => show("camera"));
          grid.appendChild(cam);
          // After the sheet has slid in: opening the camera stalls the main thread briefly.
          setTimeout(() => { if (!closed && tab === "gallery") startCam(cam.querySelector("video")); }, 320);
          if (access === "partial") {
            const n = document.createElement("div");
            n.className = "pk-note";
            n.innerHTML = `<span>Showing only the photos you allowed.</span><button>Manage</button>`;
            n.querySelector("button").addEventListener("click", async () => {
              await E.rpc("permission", { action: "request", names: ["media"] }, 120000).catch(() => {});
              loadGallery(true);
            });
            grid.insertBefore(n, cam);
          }
        }
        const d = await E.rpc("mediaList", { kind: "image", offset, limit: PAGE }, 20000);
        if (closed) return;
        base = d.base;
        offset += d.items.length;
        more = !!d.more;
        for (const it of d.items) {
          const cell = document.createElement("div");
          cell.className = "pk-cell";
          const key = "m:" + it.id;
          cell.dataset.k = key;
          const im = document.createElement("img");
          im.loading = "lazy"; im.decoding = "async"; im.alt = "";
          im.onload = () => im.classList.add("ld");
          im.src = base + it.id + "/thumb?s=320";
          cell.appendChild(im);
          const ck = document.createElement("div");
          ck.className = "ck";
          cell.appendChild(ck);
          cell.addEventListener("click", () => toggle({ key, item: it, full: base + it.id, url: im.src }));
          grid.appendChild(cell);
        }
        if (reset && !d.items.length && access !== "partial") msg("No photos yet.");
        renderSel();
      } catch (e) {
        if (!closed && reset) msg("Couldn't read the gallery (" + esc(e.message) + ").", "Retry", () => loadGallery(true));
      } finally { loading = false; }
    }
    grid.addEventListener("scroll", () => {
      if (grid.scrollTop + grid.clientHeight > grid.scrollHeight - 600) loadGallery(false);
    });

    // ---- files ----
    const flist = root.querySelector(".pk-files");
    let fOffset = 0, fMore = true, fLoading = false, fBase = "";
    function browseRow() {
      const r = document.createElement("div");
      r.className = "pk-row";
      r.innerHTML = `<div class="pk-ic">${I_FILE}</div><div class="pk-tx"><div class="pk-nm">Browse…</div><div class="pk-sub">Drive, Downloads and other apps</div></div>`;
      r.addEventListener("click", () => { close(); browse(max, opts.add); });
      return r;
    }
    function fileMsg(text, btn, fn) {
      flist.innerHTML = "";
      flist.appendChild(browseRow());
      const m = document.createElement("div");
      m.className = "pk-msg";
      m.style.position = "static";
      m.innerHTML = `<div>${text}</div>` + (btn ? `<button>${btn}</button>` : "");
      if (btn) m.querySelector("button").addEventListener("click", fn);
      flist.appendChild(m);
    }
    async function loadFiles(reset) {
      if (fLoading || (!fMore && !reset)) return;
      fLoading = true;
      try {
        if (reset) {
          fOffset = 0; fMore = true;
          const st = (E.call("permission", { action: "check", names: ["files"] }) || {}).state || {};
          if (st.files === "unavailable") {
            flist.innerHTML = "";
            flist.appendChild(browseRow());
            fMore = false;
            return;
          }
          if (st.files !== "granted") {
            fileMsg("Allow file access to pick documents right here.", "Allow", async () => {
              await E.rpc("permission", { action: "request", names: ["files"] }, 300000).catch(() => {});
              if (!closed) loadFiles(true);
            });
            return;
          }
        }
        const d = await E.rpc("mediaList", { kind: "file", offset: fOffset, limit: PAGE }, 20000);
        if (closed) return;
        if (reset) {
          flist.innerHTML = "";
          flist.appendChild(browseRow());
          const h = document.createElement("div");
          h.className = "pk-hd"; h.textContent = "Recent files";
          flist.appendChild(h);
        }
        fBase = d.base;
        fOffset += d.items.length;
        fMore = !!d.more;
        for (const it of d.items) {
          const r = document.createElement("div");
          const key = "f:" + it.id;
          r.className = "pk-row";
          r.dataset.k = key;
          r.innerHTML = `<div class="pk-ic">${esc(ext(it.name, it.mime))}</div><div class="pk-tx"><div class="pk-nm">${esc(it.name || it.id)}</div>` +
            `<div class="pk-sub">${fmtSize(it.size)} · ${fmtDate(it.date)}${it.dir ? " · " + esc(it.dir) : ""}</div></div><div class="ck"></div>`;
          r.addEventListener("click", () => toggle({ key, item: it, full: fBase + it.id }));
          flist.appendChild(r);
        }
        if (reset && !d.items.length) fileMsg("No documents found.");
        renderSel();
      } catch (e) {
        if (!closed && reset) fileMsg("Couldn't list files (" + esc(e.message) + ").", "Retry", () => loadFiles(true));
      } finally { fLoading = false; }
    }
    flist.addEventListener("scroll", () => {
      if (flist.scrollTop + flist.clientHeight > flist.scrollHeight - 600) loadFiles(false);
    });

    // ---- tabs ----
    let galleryLoaded = false, filesLoaded = false;
    function show(t) {
      if (t === tab) return;
      tab = t;
      for (const b of root.querySelectorAll(".pk-tab")) b.classList.toggle("on", b.dataset.t === t);
      for (const p of root.querySelectorAll(".pk-pane")) p.classList.toggle("on", p.dataset.p === t);
      if (t === "camera") startCam(camVideo).then((ok) => { if (!ok && tab === "camera") camFail(); });
      else if (t === "files") {
        stopCam();
        if (!filesLoaded) { filesLoaded = true; loadFiles(true); }
      }
      else if (t === "gallery") {
        if (!galleryLoaded) { galleryLoaded = true; loadGallery(true); }
        else { const v = grid.querySelector(".pk-cell.cam video"); if (v) startCam(v); }
      }
    }
    for (const b of root.querySelectorAll(".pk-tab")) b.addEventListener("click", () => show(b.dataset.t));

    // ---- dismiss: backdrop tap, drag the grabber down, hardware back ----
    root.addEventListener("click", (e) => { if (e.target === root) close(); });
    const grab = root.querySelector(".pk-grab");
    let dy0 = null, dy = 0;
    grab.addEventListener("pointerdown", (e) => { dy0 = e.clientY; dy = 0; grab.setPointerCapture(e.pointerId); sheet.classList.add("drag"); });
    grab.addEventListener("pointermove", (e) => { if (dy0 == null) return; dy = Math.max(0, e.clientY - dy0); sheet.style.transform = `translateY(${dy}px)`; });
    const endDrag = () => {
      if (dy0 == null) return;
      dy0 = null; sheet.classList.remove("drag"); sheet.style.transform = "";
      if (dy > 90) close();
    };
    grab.addEventListener("pointerup", endDrag);
    grab.addEventListener("pointercancel", endDrag);

    function close() {
      if (closed) return;
      closed = true;
      stopCam();
      for (const s of sel) if (s.file && s.url) URL.revokeObjectURL(s.url);
      root.classList.remove("on");
      setTimeout(() => root.remove(), 260);
      if (cur === ctl) cur = null;
      popBack();
    }

    const ctl = { close };
    cur = ctl;
    const popBack = P.pushBack((probe) => { if (!probe) close(); return true; });
    requestAnimationFrame(() => root.classList.add("on"));
    show(opts.tab || "gallery");
    return ctl;
  }

  // System document picker (native answers <input type=file> through onShowFileChooser).
  function browse(max, add, accept) {
    const inp = document.createElement("input");
    inp.type = "file";
    if (accept) inp.accept = accept;
    inp.multiple = max > 1;
    inp.style.display = "none";
    inp.addEventListener("change", () => {
      const fs = Array.from(inp.files || []).slice(0, max);
      inp.remove();
      if (fs.length) add(fs);
    });
    document.body.appendChild(inp);
    inp.click();
  }

  // An open sheet closes with the version that drew it (a camera stream must not outlive it).
  P.onStop(() => { if (cur) cur.close(); });
  P.provide("picker", { open, isOpen: () => !!cur, close: () => { if (cur) cur.close(); } });
})();

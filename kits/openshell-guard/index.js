/*
 * OpenShell Guard (openshell-guard module): agency-first Access Control kit for NVIDIA OpenShell.
 *
 * Translates native NVIDIA OpenShell policy proposals, OCSF network denials, effective rules,
 * and supervisor-isolated credential providers into plain-English human decisions — while keeping
 * every verbatim OpenShell proof field (chunk UUID, candidate hash, prover output, L4/L7 scope)
 * one tap away under "OpenShell proof".
 */
(function () {
  const E = window.eyrie;
  const CSS = [
    ":host { display:block; height:100%; container-type:size; --nv:#76b900; --nv-hi:#92e000; --nv-ink:#070c00; --nv-bg:#070907; --nv-panel:#101410; --nv-sunk:#0a0d0a; --nv-line:rgba(118,185,0,.22); --nv-subtle:rgba(255,255,255,.08); --nv-text:#f1f5ee; --nv-muted:#94a68e; }",
    ".root { display:flex; flex-direction:column; height:100%; box-sizing:border-box;",
    "  padding:12px 14px 0 calc(14px + var(--lip-side, 0px)); gap:10px;",
    "  color:var(--nv-text); background:",
    "    radial-gradient(120% 42% at 50% 0%, rgba(118,185,0,.14) 0%, rgba(118,185,0,0) 68%),",
    "    linear-gradient(rgba(118,185,0,.032) 1px, transparent 1px),",
    "    linear-gradient(90deg, rgba(118,185,0,.032) 1px, transparent 1px),",
    "    var(--nv-bg);",
    "  background-size:100% 100%, 24px 24px, 24px 24px, 100% 100%;",
    "  font:14px/1.45 system-ui, -apple-system, Segoe UI, sans-serif; overflow:hidden; }",
    ".top { flex:none; display:grid; grid-template-columns:minmax(0,1fr) 72px minmax(0,1fr); align-items:center; gap:6px; min-height:58px; }",
    ".root.short .top { grid-template-columns:minmax(0,1fr) auto; } .root.short .top .gap { display:none; }",
    ".root.wide .top { grid-template-columns:minmax(0,1fr) 64px minmax(0,1fr); }",
    ".brand { display:flex; align-items:center; gap:9px; min-width:0; }",
    ".nv-mark { width:26px; height:26px; border-radius:7px; flex:none; display:grid; place-items:center; background:linear-gradient(145deg, rgba(118,185,0,.24), rgba(118,185,0,.06)); border:1px solid rgba(118,185,0,.55); box-shadow:0 0 14px rgba(118,185,0,.22); }",
    ".beacon { width:8px; height:8px; border-radius:2px; transform:rotate(45deg); background:var(--nv-hi); box-shadow:0 0 10px rgba(146,224,0,.8); }",
    ".beacon.pending { background:var(--nv-hi); box-shadow:0 0 12px rgba(146,224,0,.9); animation:pulse 1.5s ease-in-out infinite; }",
    ".beacon.offline { background:var(--danger, #ef4444); box-shadow:0 0 10px rgba(239,68,68,.7); }",
    "@keyframes pulse { 0%,100% { transform:rotate(45deg) scale(1); opacity:1; } 50% { transform:rotate(45deg) scale(1.28); opacity:.68; } }",
    ".titles { min-width:0; }",
    "h1 { margin:0; font-size:15px; font-weight:800; letter-spacing:.03em; text-transform:uppercase; color:var(--nv-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }",
    ".meta { font-size:11px; font-family:ui-monospace, SFMono-Regular, Menlo, monospace; color:var(--nv-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }",
    ".top-r { display:flex; justify-content:flex-end; align-items:center; gap:6px; min-width:0; }",
    ".pill { font-size:10.5px; font-weight:700; letter-spacing:.03em; padding:3px 8px; border-radius:6px; border:1px solid var(--nv-subtle); background:var(--nv-panel); color:var(--nv-muted); white-space:nowrap; }",
    ".pill.warn { color:#fde047; border-color:rgba(250,204,21,.45); background:rgba(234,179,8,.14); }",
    ".pill.ok { color:#a3e635; border-color:rgba(118,185,0,.5); background:rgba(118,185,0,.14); }",
    ".pill.danger { color:#fca5a5; border-color:rgba(248,113,113,.45); background:rgba(239,68,68,.15); }",
    ".icon-btn { flex:none; min-height:34px; min-width:36px; padding:0 11px; border-radius:8px; border:1px solid rgba(118,185,0,.35); background:rgba(118,185,0,.08); color:var(--nv-text); font:inherit; font-size:12px; font-weight:700; letter-spacing:.03em; text-transform:uppercase; cursor:pointer; }",
    ".icon-btn:active { background:rgba(118,185,0,.22); }",
    ".tabs { flex:none; display:grid; grid-template-columns:repeat(3,1fr); gap:5px; padding:4px; border-radius:10px; background:rgba(16,20,16,.92); border:1px solid var(--nv-subtle); }",
    ".tab { min-height:36px; border:none; border-radius:7px; background:transparent; color:var(--nv-muted); font:inherit; font-size:12px; font-weight:700; letter-spacing:.02em; text-transform:uppercase; display:flex; align-items:center; justify-content:center; gap:6px; cursor:pointer; }",
    ".tab.on { background:linear-gradient(180deg, rgba(118,185,0,.22), rgba(118,185,0,.1)); color:var(--nv-text); box-shadow:inset 0 0 0 1px rgba(118,185,0,.62), 0 0 14px rgba(118,185,0,.14); }",
    ".cnt { font-size:10.5px; font-weight:800; min-width:18px; height:18px; padding:0 5px; border-radius:5px; display:inline-flex; align-items:center; justify-content:center; background:rgba(255,255,255,.08); color:var(--nv-text); font-family:ui-monospace, monospace; }",
    ".cnt.alert { background:var(--nv); color:var(--nv-ink); box-shadow:0 0 10px rgba(118,185,0,.55); }",
    ".toast { flex:none; padding:9px 12px; border-radius:8px; font-size:12.5px; display:flex; align-items:center; justify-content:space-between; gap:8px; border:1px solid var(--nv-line); background:var(--nv-panel); }",
    ".toast.ok { border-color:rgba(118,185,0,.6); background:rgba(118,185,0,.14); color:#d9f99d; }",
    ".toast.err { border-color:rgba(248,113,113,.45); background:rgba(239,68,68,.12); color:#fecaca; }",
    ".intro { font-size:12.5px; color:var(--nv-muted); line-height:1.4; padding:0 2px; }",
    ".body { flex:1; min-height:0; overflow:auto; display:block; padding:2px 0 28px; }",
    ".cols { display:grid; gap:14px; grid-template-columns:1fr; }",
    ".root.wide .cols, .root.short .cols { grid-template-columns:minmax(0,1.2fr) minmax(0,.9fr); align-items:start; }",
    ".col { display:flex; flex-direction:column; gap:10px; min-width:0; }",
    ".sec-h { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:2px 2px 0; font-size:11px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; color:var(--nv); }",
    ".sec-h span:last-child { color:var(--nv-muted); font-family:ui-monospace, monospace; }",
    ".card { border-radius:12px; border:1px solid var(--nv-subtle); background:linear-gradient(180deg, #141a14 0%, #0e120e 100%); padding:13px 14px; display:flex; flex-direction:column; gap:9px; }",
    ".card.risk-high { border-color:rgba(239,68,68,.48); border-left:3px solid #ef4444; background:linear-gradient(180deg, rgba(239,68,68,.08), #0e120e); }",
    ".card.risk-med { border-color:rgba(250,204,21,.4); border-left:3px solid #eab308; }",
    ".card.risk-low { border-color:rgba(118,185,0,.52); border-left:3px solid var(--nv); box-shadow:0 8px 24px rgba(0,0,0,.35); }",
    ".card.denied { border-color:rgba(239,68,68,.35); border-left:3px solid #ef4444; background:linear-gradient(180deg, rgba(239,68,68,.08), #0e120e); }",
    ".card.unavail { border-color:rgba(248,113,113,.45); background:rgba(239,68,68,.08); }",
    ".c-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }",
    ".c-title { font-size:15.5px; font-weight:750; color:var(--nv-text); overflow-wrap:anywhere; }",
    ".c-sub { font-size:12.5px; color:var(--nv-muted); margin-top:2px; overflow-wrap:anywhere; }",
    ".why { font-size:13px; color:var(--nv-text); opacity:.92; line-height:1.42; overflow-wrap:anywhere; }",
    ".why b { color:#fff; font-weight:650; }",
    ".kv { display:grid; grid-template-columns:72px minmax(0,1fr); gap:5px 10px; padding:9px 10px; border-radius:8px; background:var(--nv-sunk); border:1px solid rgba(118,185,0,.14); font-size:12.5px; }",
    ".sk { color:var(--nv-muted); font-weight:700; font-size:10.5px; text-transform:uppercase; letter-spacing:.05em; padding-top:1px; }",
    ".sv { color:var(--nv-text); font-size:12.5px; overflow-wrap:anywhere; }",
    ".sv.mono { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11.5px; }",
    ".sv.prover-ok { color:var(--nv-hi); }",
    ".sv.prover-warn { color:#fde047; }",
    "details.tech { border-top:1px solid rgba(255,255,255,.06); padding-top:6px; }",
    "details.tech summary { list-style:none; cursor:pointer; font-size:11.5px; font-weight:650; color:var(--nv-muted); display:flex; align-items:center; justify-content:space-between; padding:2px 0; user-select:none; }",
    "details.tech summary::-webkit-details-marker { display:none; }",
    "details.tech[open] summary { color:var(--nv); margin-bottom:6px; }",
    ".note-sm { font-size:11.5px; color:var(--nv-muted); margin-top:4px; line-height:1.35; }",
    ".acts { display:flex; gap:7px; flex-wrap:wrap; margin-top:2px; }",
    ".btn { flex:1; min-width:86px; min-height:42px; padding:0 10px; border-radius:8px; border:1px solid var(--nv-subtle); background:#141914; color:var(--nv-text); font:inherit; font-size:12px; font-weight:800; letter-spacing:.03em; text-transform:uppercase; cursor:pointer; white-space:nowrap; }",
    ".btn.subtle { color:var(--nv-muted); border-color:rgba(255,255,255,.14); background:rgba(255,255,255,.03); }",
    ".btn.primary { background:linear-gradient(180deg, #86d100 0%, #76b900 100%); color:var(--nv-ink); border-color:#9ae600; box-shadow:0 4px 18px rgba(118,185,0,.32); }",
    ".btn.danger { color:#fca5a5; border-color:rgba(248,113,113,.45); background:rgba(239,68,68,.13); }",
    ".btn.sm { flex:none; min-width:0; min-height:36px; padding:0 12px; font-size:12px; }",
    ".btn:disabled { opacity:.48; cursor:not-allowed; }",
    ".rej-box { display:flex; flex-direction:column; gap:7px; padding-top:4px; }",
    ".rej-box input { box-sizing:border-box; width:100%; min-height:40px; padding:8px 11px; border-radius:8px; border:1px solid rgba(118,185,0,.35); background:var(--nv-sunk); color:var(--nv-text); font:inherit; font-size:13px; }",
    ".empty { padding:24px 16px; text-align:center; color:var(--nv-muted); border-radius:12px; border:1px dashed rgba(118,185,0,.28); font-size:13px; background:rgba(16,20,16,.5); }",
    ".empty strong { display:block; color:var(--nv-text); margin-bottom:4px; font-size:14px; }",
    ".hist-row { display:flex; gap:8px; align-items:baseline; font-size:12.5px; padding:7px 10px; border-radius:8px; background:var(--nv-sunk); border:1px solid rgba(255,255,255,.04); }",
    ".hist-ts { flex:none; font-family:ui-monospace, monospace; font-size:11px; color:var(--nv-muted); }",
    ".hist-act { flex:none; font-size:10px; font-weight:800; text-transform:uppercase; padding:2px 6px; border-radius:4px; font-family:ui-monospace, monospace; }",
    ".hist-act.approved { background:rgba(118,185,0,.2); color:var(--nv-hi); }",
    ".hist-act.rejected { background:rgba(239,68,68,.18); color:#f87171; }",
    ".hist-act.proposed { background:rgba(245,158,11,.18); color:#fde047; }",
    ".hist-det { min-width:0; overflow-wrap:anywhere; color:var(--nv-text); opacity:.9; }"
  ].join("\n");

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

  function baseName(p) {
    const s = String(p || "").trim();
    const idx = s.lastIndexOf("/");
    return idx >= 0 ? s.slice(idx + 1) : s || "process";
  }

  function parseEndpointHostPort(epStr) {
    const first = String(epStr || "").split(/\s+/)[0] || "";
    const idx = first.lastIndexOf(":");
    if (idx > 0) return { host: first.slice(0, idx), port: first.slice(idx + 1), raw: first };
    return { host: first || "unknown", port: "", raw: first };
  }

  function describeDestination(host, port) {
    const h = String(host || "").toLowerCase();
    if (h === "169.254.169.254" || h.startsWith("fd00:ec2::254")) {
      return {
        level: "high",
        badge: "CRITICAL · IMDS",
        badgeCls: "danger",
        summary: "Cloud VM metadata endpoint (steals cloud identity tokens). Never allow."
      };
    }
    if (h === "168.63.129.16") {
      return {
        level: "high",
        badge: "HIGH RISK · AZURE HOST",
        badgeCls: "danger",
        summary: "Internal Azure WireServer platform IP. An agent should never contact this."
      };
    }
    if (/^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) {
      return {
        level: "high",
        badge: "HIGH RISK · PRIVATE IP",
        badgeCls: "danger",
        summary: "Internal network address. Block unless you explicitly run a private service here."
      };
    }
    if (/(webhook\.site|requestbin|pipedream|ngrok|interact\.sh|oast\.)/.test(h)) {
      return {
        level: "high",
        badge: "EXFIL RISK",
        badgeCls: "danger",
        summary: "Public webhook capture sink — frequently abused to exfiltrate API keys or files."
      };
    }
    if (/(pastebin\.com|paste\.ee|hastebin|dpaste|transfer\.sh)/.test(h)) {
      return {
        level: "high",
        badge: "SUSPICIOUS HOST",
        badgeCls: "danger",
        summary: "Public paste / dropper site — commonly used to fetch untrusted scripts."
      };
    }
    if (/(api\.github\.com|github\.com|registry\.npmjs\.org|pypi\.org|openrouter\.ai|api\.openai\.com|api\.anthropic\.com)/.test(h)) {
      return {
        level: "low",
        badge: "KNOWN API",
        badgeCls: "ok",
        summary: "Recognized developer API. Allow only if your current task actually needs it."
      };
    }
    return {
      level: "med",
      badge: "NEW HOST",
      badgeCls: "warn",
      summary: "Unlisted external destination" + (port ? " on port " + port : "") + ". Allow only if you trust it."
    };
  }

  function humanScope(epStr, host, port) {
    const s = String(epStr || "");
    const proto = port === "443" ? "HTTPS" : port === "80" ? "unencrypted HTTP" : "TCP port " + (port || "?");
    if (/L4|no HTTP method\/path filter/i.test(s)) {
      return "Any " + proto + " request to " + host + " (all paths & methods)";
    }
    return s || (proto + " to " + host);
  }

  function denialBadge(status) {
    if (status === "pending") return { cls: "warn", label: "WAITING IN REQUESTS" };
    if (status === "approved") return { cls: "ok", label: "LATER ALLOWED" };
    if (status === "rejected") return { cls: "danger", label: "BLOCKED BY YOU" };
    if (status === "unknown") return { cls: "warn", label: "HISTORY UNAVAILABLE" };
    return { cls: "danger", label: "AUTO-BLOCKED" };
  }

  class OpenShellGuard extends E.Module {
    get topbar() {
      return { mode: "lip", align: "center", aligns: ["center"] };
    }

    connectedCallback() {
      if (this._built) return;
      this._built = true;
      this.tab = "inbox";
      this.busy = false;
      this.streamOnline = true;
      this.streamError = "";
      this.rejectOpen = null;
      this.rejectReason = "";
      this.toast = null;
      this.state = (this.props && this.props.initialState) || null;

      const root = this.shadowRoot || this.attachShadow({ mode: "open" });
      root.innerHTML =
        "<style>" + CSS + "</style>" +
        '<div class="root">' +
          '<div class="top">' +
            '<div class="brand">' +
              '<span class="nv-mark"><span class="beacon" id="beacon"></span></span>' +
              '<div class="titles"><h1 id="title">OpenShell</h1><div class="meta" id="meta">Connecting…</div></div>' +
            "</div>" +
            '<span class="gap"></span>' +
            '<div class="top-r">' +
              '<span class="pill" id="verPill">v—</span>' +
              '<button class="icon-btn" id="rfBtn" type="button">Sync</button>' +
            "</div>" +
          "</div>" +
          '<div class="tabs" role="tablist">' +
            '<button class="tab on" data-tab="inbox" type="button">Requests <span class="cnt" id="cInbox">—</span></button>' +
            '<button class="tab" data-tab="policy" type="button">Allowed <span class="cnt" id="cPolicy">—</span></button>' +
            '<button class="tab" data-tab="vault" type="button">Keys <span class="cnt" id="cVault">—</span></button>' +
          "</div>" +
          '<div id="toastWrap"></div>' +
          '<div class="body" id="body"></div>' +
        "</div>";

      this.$ = {
        root: root.querySelector(".root"),
        beacon: root.getElementById("beacon"),
        title: root.getElementById("title"),
        meta: root.getElementById("meta"),
        verPill: root.getElementById("verPill"),
        cInbox: root.getElementById("cInbox"),
        cPolicy: root.getElementById("cPolicy"),
        cVault: root.getElementById("cVault"),
        toastWrap: root.getElementById("toastWrap"),
        body: root.getElementById("body")
      };

      root.getElementById("rfBtn").addEventListener("click", () => {
        this._haptic("tap");
        this.dispatchAction({ action: "refresh" });
      });

      root.querySelectorAll(".tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._haptic("tap");
          this.tab = btn.dataset.tab;
          root.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === this.tab));
          this.render();
        });
      });

      this.$.body.addEventListener("input", (e) => {
        const inp = e.target.closest("input[data-rej-input]");
        if (inp) this.rejectReason = inp.value;
      });

      this.$.body.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-op]");
        if (!btn || this.busy || !this.streamOnline) return;
        const op = btn.dataset.op;
        this._haptic("tap");
        if (op === "approve-temp" || op === "approve-always") {
          this.dispatchAction({
            action: "approve",
            chunkId: btn.dataset.id,
            expectedCandidate: btn.dataset.candidate || "",
            ttlSeconds: op === "approve-temp" ? 300 : 0
          });
        } else if (op === "open-reject") {
          this.rejectOpen = this.rejectOpen === btn.dataset.id ? null : btn.dataset.id;
          this.rejectReason = "";
          this.render();
        } else if (op === "cancel-reject") {
          this.rejectOpen = null;
          this.render();
        } else if (op === "confirm-reject") {
          const reason = (this.rejectReason || "").trim() || "Blocked by operator";
          this.rejectOpen = null;
          this.dispatchAction({ action: "reject", chunkId: btn.dataset.id, reason });
        } else if (op === "revoke") {
          this.dispatchAction({ action: "revoke", ruleName: btn.dataset.rule });
        } else if (op === "detach") {
          this.dispatchAction({ action: "detach", provider: btn.dataset.provider });
        }
      });

      this._ro = new ResizeObserver(() => this.layout());
      this._ro.observe(this);
      this._tick = setInterval(() => {
        if (this.tab === "policy" && this.state && this.state.leases && Object.keys(this.state.leases).length > 0) {
          this.render();
        }
      }, 1000);
      this.layout();
      this.render();
    }

    _haptic(kind) {
      try {
        if (this.eyrie && typeof this.eyrie.haptic === "function") this.eyrie.haptic(kind);
      } catch {}
    }

    layout() {
      if (!this.$) return;
      const r = this.getBoundingClientRect();
      this.$.root.classList.toggle("short", r.height > 0 && r.height < 450 && r.width > r.height);
      this.$.root.classList.toggle("wide", r.width >= 820);
    }

    dispatchAction(payload) {
      this.busy = true;
      if (this._busyTimer) clearTimeout(this._busyTimer);
      this.toast = { kind: "info", text: "Updating OpenShell firewall…" };
      this.render();
      const sent =
        (this.eyrie && typeof this.eyrie.send === "function" && (this.eyrie.send("openshell.action", payload, "local"), true)) ||
        (typeof this.emit === "function" && (this.emit("openshell.action", payload), true));
      if (!sent) {
        this.busy = false;
        this.toast = { kind: "err", text: "Host bridge transport unavailable" };
        this.render();
        return;
      }
      this._busyTimer = setTimeout(() => {
        if (this.busy) {
          this.busy = false;
          this.toast = { kind: "err", text: "Host bridge did not respond in 90s — tap Sync" };
          this.render();
        }
      }, 90000);
    }

    onMessage(msg) {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "connection") {
        this.streamOnline = Boolean(msg.connected);
        this.streamError = msg.error || "";
        if (!this.streamOnline) this.busy = false;
        this.render();
        return;
      }
      if (msg.type === "result") {
        if (this._busyTimer) { clearTimeout(this._busyTimer); this._busyTimer = null; }
        this.busy = false;
        if (msg.state) this.state = msg.state;
        this.toast = msg.ok
          ? { kind: "ok", text: msg.detail || "Updated in OpenShell" }
          : { kind: "err", text: msg.error || "Action did not apply" };
        this.render();
        return;
      }
      if (msg.type === "state" && msg.state) {
        if (this._busyTimer) { clearTimeout(this._busyTimer); this._busyTimer = null; }
        this.busy = false;
        this.streamOnline = true;
        this.streamError = "";
        this.state = msg.state;
        this.render();
        return;
      }
      if ("sandbox" in msg && "pending" in msg) {
        this.busy = false;
        this.streamOnline = true;
        this.streamError = "";
        this.state = msg;
        this.render();
      }
    }

    renderUnavailable(title, detail) {
      return (
        '<article class="card unavail">' +
          '<div class="c-title">' + esc(title) + "</div>" +
          '<div class="c-sub">' + esc(detail || "Query failed — state not verified.") + "</div>" +
        "</article>"
      );
    }

    renderInbox(st) {
      const pending = st.pending;
      const denials = st.denials;
      const disabledAttr = this.busy || !this.streamOnline ? " disabled" : "";
      const proofHtml = (p) =>
        '<details class="tech">' +
          "<summary><span>OpenShell proof</span><span>▸</span></summary>" +
          '<div class="kv">' +
            '<div class="sk">Rule</div><div class="sv mono">' + esc(p.rule || "—") + "</div>" +
            '<div class="sk">Proposal</div><div class="sv mono">' + esc((p.chunkId || "").slice(0, 13)) + " · " + esc(p.candidate || "—") + "</div>" +
            '<div class="sk">Scope</div><div class="sv mono">' + esc((p.endpoints || []).join("\n") || "—") + "</div>" +
            '<div class="sk">Prover</div><div class="sv mono ' + (/no new findings/i.test(p.prover || "") ? "prover-ok" : "prover-warn") + '">' + esc(p.prover || "not reported") + "</div>" +
          "</div>" +
          '<div class="note-sm">Prover checks policy conflicts &amp; syntax — not whether the remote host is trustworthy.</div>' +
        "</details>";

      let pendingHtml;
      if (pending === null) {
        pendingHtml = this.renderUnavailable("Pending requests unavailable", st.error);
      } else if (pending.length) {
        // Sort highest risk first so obvious attacks jump out immediately
        const rank = { high: 0, med: 1, low: 2 };
        const sorted = [...pending].sort((a, b) => {
          const ea = parseEndpointHostPort((a.endpoints || [])[0]);
          const eb = parseEndpointHostPort((b.endpoints || [])[0]);
          return rank[describeDestination(ea.host, ea.port).level] - rank[describeDestination(eb.host, eb.port).level];
        });
        pendingHtml = sorted
          .map((p) => {
            const ep = parseEndpointHostPort((p.endpoints || [])[0]);
            const info = describeDestination(ep.host, ep.port);
            const app = baseName((p.binaries && p.binaries[0]) || p.binary);
            const binFull = (p.binaries && p.binaries.length ? p.binaries : [p.binary]).filter(Boolean).join(", ");
            const rejForm =
              this.rejectOpen === p.chunkId
                ? '<div class="rej-box">' +
                    '<input data-rej-input="1" type="text" maxlength="200" placeholder="Optional reason (sent back to agent)…" value="' + esc(this.rejectReason) + '" />' +
                    '<div class="acts">' +
                      '<button class="btn sm" data-op="cancel-reject" type="button">Cancel</button>' +
                      '<button class="btn danger sm" data-op="confirm-reject" data-id="' + esc(p.chunkId) + '" type="button"' + disabledAttr + ">Confirm Block</button>" +
                    "</div>" +
                  "</div>"
                : '<div class="acts">' +
                    '<button class="btn danger" data-op="open-reject" data-id="' + esc(p.chunkId) + '" type="button"' + disabledAttr + ">Block</button>" +
                    '<button class="btn primary" data-op="approve-temp" data-id="' + esc(p.chunkId) + '" data-candidate="' + esc(p.candidate || "") + '" type="button"' + (disabledAttr || (!p.candidate ? " disabled" : "")) + ">" + (this.busy ? "Working…" : !p.candidate ? "No Candidate" : "Allow 5m") + "</button>" +
                    '<button class="btn subtle" data-op="approve-always" data-id="' + esc(p.chunkId) + '" data-candidate="' + esc(p.candidate || "") + '" type="button"' + (disabledAttr || (!p.candidate ? " disabled" : "")) + ">Always</button>" +
                  "</div>";
            return (
              '<article class="card risk-' + info.level + '">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(ep.host) + (ep.port && ep.port !== "443" ? ":" + esc(ep.port) : "") + "</div>" +
                  '<div class="c-sub"><b>' + esc(app) + "</b> tried to connect · currently blocked</div></div>" +
                  '<span class="pill ' + info.badgeCls + '">' + esc(info.badge) + "</span>" +
                "</div>" +
                '<div class="why">' + esc(info.summary) + "</div>" +
                '<div class="kv">' +
                  '<div class="sk">If allowed</div><div class="sv">' + esc(humanScope((p.endpoints || [])[0], ep.host, ep.port)) + "</div>" +
                  '<div class="sk">Program</div><div class="sv mono">' + esc(binFull || "—") + "</div>" +
                "</div>" +
                rejForm +
                proofHtml(p) +
              "</article>"
            );
          })
          .join("");
      } else {
        pendingHtml = '<div class="empty"><strong>All quiet</strong>Your agent is locked to its allowlist. Any new site it tries to reach will appear here for your call.</div>';
      }

      // Show only denials NOT already sitting as pending requests above (keep the screen super clean!)
      const rejected = Array.isArray(st.rejected) ? st.rejected : [];
      const rejectedDests = new Set(rejected.map((p) => String((p.endpoints || [])[0] || "").split(/\s+/)[0]));
      const visibleDenials = Array.isArray(denials)
        ? denials.filter((d) => d.proposalStatus !== "pending" && !rejectedDests.has(d.destination))
        : denials;
      const rejectedHtml = st.rejected === null ? this.renderUnavailable("Blocked sites unavailable", st.error) : rejected
        .map((p) => {
          const ep = parseEndpointHostPort((p.endpoints || [])[0]);
          const attrs = ' data-id="' + esc(p.chunkId) + '" data-candidate="' + esc(p.candidate || "") + '" type="button"' + (disabledAttr || (!p.candidate ? " disabled" : ""));
          return (
            '<article class="card denied">' +
              '<div class="c-head">' +
                '<div><div class="c-title">' + esc(ep.host) + (ep.port && ep.port !== "443" ? ":" + esc(ep.port) : "") + "</div>" +
                '<div class="c-sub"><b>' + esc(baseName((p.binaries && p.binaries[0]) || p.binary)) + "</b> stays blocked until you allow it here</div></div>" +
                '<span class="pill danger">BLOCKED</span>' +
              "</div>" +
              '<div class="kv"><div class="sk">If allowed</div><div class="sv">' + esc(humanScope((p.endpoints || [])[0], ep.host, ep.port)) + "</div>" +
                '<div class="sk">Program</div><div class="sv mono">' + esc((p.binaries && p.binaries.length ? p.binaries : [p.binary]).filter(Boolean).join(", ") || "—") + "</div></div>" +
              '<div class="acts">' +
                '<button class="btn primary" data-op="approve-temp"' + attrs + ">Allow 5m</button>" +
                '<button class="btn subtle" data-op="approve-always"' + attrs + ">Always</button>" +
              "</div>" +
              proofHtml(p) +
            "</article>"
          );
        })
        .join("");
      let denialHtml;
      if (visibleDenials === null) {
        denialHtml = this.renderUnavailable("Blocked log unavailable", "Unable to read recent sandbox firewall events.");
      } else if (visibleDenials.length) {
        denialHtml = visibleDenials
          .map((d) => {
            const ep = parseEndpointHostPort(d.destination);
            const info = describeDestination(ep.host, ep.port);
            const b = denialBadge(d.proposalStatus);
            const app = baseName(d.binary);
            return (
              '<article class="card denied">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(ep.host) + (ep.port && ep.port !== "443" ? ":" + esc(ep.port) : "") + "</div>" +
                  '<div class="c-sub"><b>' + esc(app) + "</b> was stopped at the firewall</div></div>" +
                  '<span class="pill ' + b.cls + '">' + esc(b.label) + "</span>" +
                "</div>" +
                '<div class="why">' + esc(info.summary) + "</div>" +
                '<details class="tech">' +
                  "<summary><span>Technical details</span><span>▸</span></summary>" +
                  '<div class="kv">' +
                    '<div class="sk">Binary</div><div class="sv mono">' + esc(d.binary) + "</div>" +
                    '<div class="sk">Target</div><div class="sv mono">' + esc(d.destination) + "</div>" +
                    '<div class="sk">Reason</div><div class="sv mono">' + esc(d.reason) + "</div>" +
                    '<div class="sk">Engine</div><div class="sv mono">' + esc(d.engine) + "</div>" +
                  "</div>" +
                "</details>" +
              "</article>"
            );
          })
          .join("");
      } else {
        denialHtml = '<div class="empty"><strong>No automatic blocks yet</strong>Connections stopped outright (like cloud metadata probes) show up here.</div>';
      }

      return (
        '<div class="cols">' +
          '<div class="col">' +
            '<div class="intro">Your agent has no open internet. Every new destination gets stopped here until you decide.</div>' +
            '<div class="sec-h"><span>Needs Your Call</span><span>' + (pending === null ? "—" : pending.length) + "</span></div>" +
            pendingHtml +
            (rejectedHtml ? '<div class="sec-h"><span>Blocked</span><span>' + (st.rejected === null ? "—" : rejected.length) + "</span></div>" + rejectedHtml : "") +
          "</div>" +
          '<div class="col">' +
            '<div class="sec-h"><span>Stopped Automatically</span><span>' + (visibleDenials === null ? "—" : visibleDenials.length) + "</span></div>" +
            denialHtml +
          "</div>" +
        "</div>"
      );
    }

    renderPolicy(st) {
      const pol = st.policy;
      const rules = st.activeRules;
      const hist = st.history;
      const disabledAttr = this.busy || !this.streamOnline ? " disabled" : "";

      let rulesHtml;
      if (rules === null) {
        rulesHtml = this.renderUnavailable("Allowed sites unavailable", "Unable to inspect active sandbox policy.");
      } else if (rules.length) {
        rulesHtml = rules
          .map((r) => {
            const isProv = String(r.name || "").startsWith("_provider_");
            const firstEp = (r.endpoints || [])[0] || {};
            const title = firstEp.host ? firstEp.host + (firstEp.port && firstEp.port !== "443" ? ":" + firstEp.port : "") : r.name;
            const apps = (r.binaries || []).map(baseName).join(", ");
            const leaseIso = st.leases && st.leases[r.name];
            let leaseSub = isProv ? "Allowed automatically for an attached API key" : "Whitelisted (permanent)";
            let leaseBadge = "";
            if (!isProv && leaseIso) {
              const remSec = Math.max(0, Math.ceil((Date.parse(leaseIso) - Date.now()) / 1000));
              const fmt = remSec >= 60 ? Math.floor(remSec / 60) + "m " + String(remSec % 60).padStart(2, "0") + "s" : remSec + "s";
              leaseSub = "Temporary access · auto-revokes in " + fmt;
              leaseBadge = '<span class="pill warn">TEMP · ' + esc(fmt) + "</span>";
            }
            return (
              '<article class="card risk-low">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(title) + "</div>" +
                  '<div class="c-sub">' + esc(leaseSub) + (apps ? " · " + esc(apps) : "") + "</div></div>" +
                  '<div style="display:flex;gap:6px;align-items:center">' +
                    leaseBadge +
                    (isProv
                      ? '<span class="pill ok">KEY-MANAGED</span>'
                      : '<button class="btn danger sm" data-op="revoke" data-rule="' + esc(r.name) + '" type="button"' + disabledAttr + ">Revoke</button>") +
                  "</div>" +
                "</div>" +
                '<details class="tech">' +
                  "<summary><span>Rule details</span><span>▸</span></summary>" +
                  '<div class="kv">' +
                    '<div class="sk">Rule</div><div class="sv mono">' + esc(r.name) + "</div>" +
                    '<div class="sk">Binaries</div><div class="sv mono">' + esc((r.binaries || []).join(", ") || "—") + "</div>" +
                  "</div>" +
                "</details>" +
              "</article>"
            );
          })
          .join("");
      } else {
        rulesHtml = '<div class="empty"><strong>Nothing allowed yet</strong>Sandbox has zero outbound network rules active.</div>';
      }

      const policyMeta = pol
        ? '<article class="card">' +
            '<div class="c-head"><div><div class="c-title">Firewall Policy</div><div class="c-sub">Enforced live by OpenShell supervisor</div></div><span class="pill ok">v' + esc(pol.version || "—") + "</span></div>" +
            '<details class="tech"><summary><span>Policy hash &amp; revision</span><span>▸</span></summary>' +
            '<div class="kv"><div class="sk">Hash</div><div class="sv mono">' + esc((pol.hash || "—").slice(0, 24)) + '</div><div class="sk">Revision</div><div class="sv mono">' + esc(pol.configRev || "—") + "</div></div>" +
            "</details></article>"
        : this.renderUnavailable("Policy metadata unavailable", st.error);

      let histHtml;
      if (hist === null) {
        histHtml = this.renderUnavailable("Decision log unavailable", "Unable to query openshell rule history.");
      } else if (hist.length) {
        histHtml =
          '<article class="card"><div class="c-title">Recent Decisions</div>' +
          hist
            .map(
              (h) =>
                '<div class="hist-row">' +
                  '<span class="hist-ts">' + esc(h.timestamp.slice(11)) + "</span>" +
                  '<span class="hist-act ' + esc(h.action) + '">' + esc(h.action) + "</span>" +
                  '<span class="hist-det">' + esc(h.detail) + "</span>" +
                "</div>"
            )
            .join("") +
          "</article>";
      } else {
        histHtml = '<div class="empty">No decisions recorded yet.</div>';
      }

      return (
        '<div class="cols">' +
          '<div class="col"><div class="sec-h"><span>Currently Allowed</span><span>' + (rules === null ? "—" : rules.length) + "</span></div>" + rulesHtml + policyMeta + "</div>" +
          '<div class="col"><div class="sec-h"><span>History</span><span>' + (hist === null ? "—" : hist.length) + "</span></div>" + histHtml + "</div>" +
        "</div>"
      );
    }

    renderVault(st) {
      const provs = st.providers;
      const disabledAttr = this.busy || !this.streamOnline ? " disabled" : "";
      let cards;
      if (provs === null) {
        cards = this.renderUnavailable("API keys unavailable", "Unable to verify attached sandbox providers.");
      } else if (provs.length) {
        cards = provs
          .map(
            (p) =>
              '<article class="card risk-low">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(p.name) + "</div>" +
                  '<div class="c-sub">' + esc(p.credentialKeys) + " API key hidden inside OpenShell proxy</div></div>" +
                  '<span class="pill ok">KEY HIDDEN</span>' +
                "</div>" +
                '<div class="why">Your agent only sees a fake placeholder string — never your real key. OpenShell injects the real key only on authorized API calls. Cutting it off stops this sandbox immediately without deleting your upstream key.</div>' +
                '<div class="acts">' +
                  '<button class="btn danger" data-op="detach" data-provider="' + esc(p.name) + '" type="button"' + disabledAttr + ">" + (this.busy ? "Cutting off…" : "Cut Off Key") + "</button>" +
                "</div>" +
              "</article>"
          )
          .join("");
      } else {
        cards = '<div class="empty"><strong>No API keys attached</strong>This sandbox has zero brokered credentials.</div>';
      }

      return '<div class="col"><div class="sec-h"><span>Hidden API Keys</span><span>' + (provs === null ? "—" : provs.length) + "</span></div>" + cards + "</div>";
    }

    render() {
      if (!this.$) return;
      const st = this.state;
      if (!st) {
        this.$.beacon.className = "beacon offline";
        this.$.meta.textContent = this.streamError || "Connecting…";
        this.$.body.innerHTML = '<div class="empty"><strong>Connecting to OpenShell</strong>Waiting for live sandbox status…</div>';
        return;
      }

      const pendingCount = Array.isArray(st.pending) ? st.pending.length : null;
      const rulesCount = Array.isArray(st.activeRules) ? st.activeRules.length : null;
      const provCount = Array.isArray(st.providers) ? st.providers.length : null;
      const healthy = this.streamOnline && st.connected && !st.partial;

      this.$.beacon.className =
        "beacon" + (!this.streamOnline || !st.connected ? " offline" : (pendingCount || 0) > 0 || st.partial ? " pending" : "");
      this.$.title.textContent = "OpenShell";
      this.$.meta.textContent =
        (st.sandbox || "sandbox") +
        (st.demoMode ? " · preview" : !this.streamOnline ? " · stale" : !st.connected ? " · offline" : st.partial ? " · partial" : " · live");
      this.$.verPill.textContent = st.policy && st.policy.version ? "v" + st.policy.version : "v—";
      this.$.verPill.className = "pill " + (!this.streamOnline || !st.connected ? "danger" : (pendingCount || 0) > 0 || st.partial ? "warn" : healthy ? "ok" : "danger");

      this.$.cInbox.textContent = pendingCount === null ? "—" : String(pendingCount);
      this.$.cInbox.className = "cnt" + ((pendingCount || 0) > 0 ? " alert" : "");
      this.$.cPolicy.textContent = rulesCount === null ? "—" : String(rulesCount);
      this.$.cVault.textContent = provCount === null ? "—" : String(provCount);

      if (!this.streamOnline) {
        this.$.toastWrap.innerHTML = '<div class="toast err"><span>' + esc(this.streamError || "Bridge disconnected — reconnecting…") + "</span></div>";
      } else if (this.toast) {
        this.$.toastWrap.innerHTML = '<div class="toast ' + esc(this.toast.kind) + '"><span>' + esc(this.toast.text) + "</span></div>";
      } else if (st.error) {
        this.$.toastWrap.innerHTML = '<div class="toast err"><span>' + esc(st.error) + "</span></div>";
      } else {
        this.$.toastWrap.innerHTML = "";
      }

      if (this.tab === "inbox") this.$.body.innerHTML = this.renderInbox(st);
      else if (this.tab === "policy") this.$.body.innerHTML = this.renderPolicy(st);
      else this.$.body.innerHTML = this.renderVault(st);
    }

    onUnmount() {
      if (this._busyTimer) clearTimeout(this._busyTimer);
      if (this._tick) clearInterval(this._tick);
      if (this._ro) this._ro.disconnect();
      this._built = false;
      if (this.shadowRoot) this.shadowRoot.innerHTML = "";
    }
  }

  E.define("openshell-guard", OpenShellGuard);
})();

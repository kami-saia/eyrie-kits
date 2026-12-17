/*
 * OpenShell Guard (openshell-guard module): agency-first Access Inbox for NVIDIA OpenShell.
 *
 * Shows native pending OpenShell network proposals (with verbatim prover findings & exact scope),
 * recent read-only denial observations, effective policy rules with 1-tap revocation, and
 * supervisor-isolated credential providers with 1-tap sandbox detach.
 *
 * Transport:
 * - Desktop Canvas (desktop/index.html): mounts this exact module over the authenticated loopback
 *   bridge (bridge/openshell-guard-bridge.mjs).
 * - Eyrie Android frontend: receives verified state snapshots via module.send (onMessage) and
 *   emits operator intents via this.emit("openshell.action", payload). Requires a paired host-side
 *   operator handler outside the sandbox to forward actions to the local bridge.
 */
(function () {
  const E = window.eyrie;
  const CSS = [
    ":host { display:block; height:100%; container-type:size; }",
    ".root { display:flex; flex-direction:column; height:100%; box-sizing:border-box;",
    "  padding:12px 14px 0 calc(14px + var(--lip-side, 0px)); gap:10px;",
    "  color:var(--text, #eef2f8); background:var(--bg, #0b0e14);",
    "  font:14px/1.45 system-ui, -apple-system, Segoe UI, sans-serif; overflow:hidden; }",
    ".top { flex:none; display:grid; grid-template-columns:minmax(0,1fr) 64px minmax(0,1fr); align-items:center; gap:6px; min-height:42px; }",
    ".root.short .top { grid-template-columns:minmax(0,1fr) auto; } .root.short .top .gap { display:none; }",
    ".root.wide .top { grid-template-columns:minmax(0,1fr) 64px minmax(0,1fr); }",
    ".brand { display:flex; align-items:center; gap:8px; min-width:0; }",
    ".beacon { width:10px; height:10px; border-radius:50%; flex:none; background:#34d399; box-shadow:0 0 10px rgba(52,211,153,.55); }",
    ".beacon.pending { background:#f59e0b; box-shadow:0 0 12px rgba(245,158,11,.7); animation:pulse 1.6s ease-in-out infinite; }",
    ".beacon.offline { background:var(--danger, #ef4444); box-shadow:0 0 10px rgba(239,68,68,.55); }",
    "@keyframes pulse { 0%,100% { transform:scale(1); opacity:1; } 50% { transform:scale(1.22); opacity:.72; } }",
    ".titles { min-width:0; }",
    "h1 { margin:0; font-size:16px; font-weight:700; letter-spacing:-.01em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }",
    ".meta { font-size:11.5px; color:var(--muted, #94a3b8); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }",
    ".top-r { display:flex; justify-content:flex-end; align-items:center; gap:6px; min-width:0; }",
    ".pill { font-size:11px; font-weight:600; padding:3px 8px; border-radius:999px; border:1px solid var(--line, rgba(255,255,255,.1)); background:var(--panel, #131823); color:var(--muted, #94a3b8); white-space:nowrap; }",
    ".pill.warn { color:#fbbf24; border-color:rgba(251,191,36,.35); background:rgba(245,158,11,.12); }",
    ".pill.ok { color:#34d399; border-color:rgba(52,211,153,.35); background:rgba(16,185,129,.12); }",
    ".pill.danger { color:#f87171; border-color:rgba(248,113,113,.38); background:rgba(239,68,68,.12); }",
    ".icon-btn { flex:none; min-height:36px; min-width:36px; padding:0 11px; border-radius:10px; border:1px solid var(--line, rgba(255,255,255,.12)); background:var(--panel, #131823); color:var(--text, #eef2f8); font:inherit; font-size:12.5px; font-weight:600; cursor:pointer; }",
    ".icon-btn:active { opacity:.78; }",
    ".tabs { flex:none; display:grid; grid-template-columns:repeat(3,1fr); gap:6px; padding:4px; border-radius:14px; background:var(--panel, #131823); border:1px solid var(--line, rgba(255,255,255,.09)); }",
    ".tab { min-height:38px; border:none; border-radius:10px; background:transparent; color:var(--muted, #94a3b8); font:inherit; font-size:13px; font-weight:600; display:flex; align-items:center; justify-content:center; gap:6px; cursor:pointer; transition:background .15s ease, color .15s ease; }",
    ".tab.on { background:color-mix(in srgb, var(--accent, #5eead4) 18%, var(--bg, #0b0e14)); color:var(--text, #eef2f8); box-shadow:inset 0 0 0 1px color-mix(in srgb, var(--accent, #5eead4) 45%, transparent); }",
    ".cnt { font-size:11px; font-weight:700; min-width:18px; height:18px; padding:0 5px; border-radius:999px; display:inline-flex; align-items:center; justify-content:center; background:rgba(255,255,255,.08); color:var(--text, #eef2f8); }",
    ".cnt.alert { background:#f59e0b; color:#111827; }",
    ".toast { flex:none; padding:9px 12px; border-radius:12px; font-size:12.5px; display:flex; align-items:center; justify-content:space-between; gap:8px; border:1px solid var(--line, rgba(255,255,255,.12)); background:var(--panel, #131823); }",
    ".toast.ok { border-color:rgba(52,211,153,.4); background:rgba(16,185,129,.1); color:#a7f3d0; }",
    ".toast.err { border-color:rgba(248,113,113,.45); background:rgba(239,68,68,.12); color:#fecaca; }",
    ".body { flex:1; min-height:0; overflow:auto; display:flex; flex-direction:column; gap:12px; padding-bottom:18px; }",
    ".cols { display:grid; gap:12px; grid-template-columns:1fr; }",
    ".root.wide .cols, .root.short .cols { grid-template-columns:minmax(0,1.2fr) minmax(0,.9fr); align-items:start; }",
    ".col { display:flex; flex-direction:column; gap:10px; min-width:0; }",
    ".sec-h { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:2px 2px 0; font-size:11.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:var(--muted, #94a3b8); }",
    ".card { border-radius:16px; border:1px solid var(--line, rgba(255,255,255,.1)); background:linear-gradient(180deg, color-mix(in srgb, var(--panel, #131823) 96%, white 4%), var(--panel, #131823)); padding:13px 14px; display:flex; flex-direction:column; gap:10px; }",
    ".card.pending { border-color:rgba(245,158,11,.42); box-shadow:0 6px 24px rgba(0,0,0,.22); }",
    ".card.denied { border-color:rgba(239,68,68,.35); background:linear-gradient(180deg, rgba(239,68,68,.07), var(--panel, #131823)); }",
    ".card.unavail { border-color:rgba(248,113,113,.45); background:rgba(239,68,68,.08); }",
    ".c-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }",
    ".c-title { font-size:14.5px; font-weight:700; color:var(--text, #eef2f8); overflow-wrap:anywhere; }",
    ".c-sub { font-size:12px; color:var(--muted, #94a3b8); margin-top:2px; overflow-wrap:anywhere; }",
    ".badges { display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end; }",
    ".scope { display:grid; grid-template-columns:82px minmax(0,1fr); gap:6px 10px; padding:10px 11px; border-radius:12px; background:var(--sunk, rgba(0,0,0,.28)); border:1px solid var(--line, rgba(255,255,255,.07)); font-size:12.5px; }",
    ".sk { color:var(--muted, #94a3b8); font-weight:600; font-size:11.5px; }",
    ".sv { color:var(--text, #eef2f8); font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:12px; overflow-wrap:anywhere; }",
    ".sv.prover-ok { color:#34d399; }",
    ".sv.prover-warn { color:#fbbf24; }",
    ".rationale { font-size:13px; color:var(--text, #eef2f8); opacity:.9; overflow-wrap:anywhere; }",
    ".acts { display:flex; gap:8px; flex-wrap:wrap; }",
    ".btn { flex:1; min-width:118px; min-height:42px; padding:0 14px; border-radius:12px; border:1px solid var(--line, rgba(255,255,255,.14)); background:var(--panel, #131823); color:var(--text, #eef2f8); font:inherit; font-size:13.5px; font-weight:650; cursor:pointer; }",
    ".btn.primary { background:var(--accent, #5eead4); color:var(--on-accent, #042f2e); border-color:transparent; }",
    ".btn.danger { color:#fca5a5; border-color:rgba(248,113,113,.38); background:rgba(239,68,68,.1); }",
    ".btn.sm { flex:none; min-width:0; min-height:36px; padding:0 12px; font-size:12.5px; }",
    ".btn:disabled { opacity:.48; cursor:not-allowed; }",
    ".rej-box { display:flex; flex-direction:column; gap:7px; padding-top:4px; }",
    ".rej-box input { box-sizing:border-box; width:100%; min-height:40px; padding:8px 11px; border-radius:10px; border:1px solid var(--line, rgba(255,255,255,.16)); background:var(--sunk, rgba(0,0,0,.32)); color:var(--text, #eef2f8); font:inherit; font-size:13px; }",
    ".empty { padding:26px 16px; text-align:center; color:var(--muted, #94a3b8); border-radius:16px; border:1px dashed var(--line, rgba(255,255,255,.12)); font-size:13.5px; }",
    ".empty strong { display:block; color:var(--text, #eef2f8); margin-bottom:4px; font-size:14.5px; }",
    ".hist-row { display:flex; gap:8px; align-items:baseline; font-size:12.5px; padding:7px 10px; border-radius:10px; background:var(--sunk, rgba(0,0,0,.22)); }",
    ".hist-ts { flex:none; font-family:ui-monospace, monospace; font-size:11px; color:var(--muted, #94a3b8); }",
    ".hist-act { flex:none; font-size:10.5px; font-weight:700; text-transform:uppercase; padding:1px 6px; border-radius:6px; }",
    ".hist-act.approved { background:rgba(16,185,129,.16); color:#34d399; }",
    ".hist-act.rejected { background:rgba(239,68,68,.16); color:#f87171; }",
    ".hist-act.proposed { background:rgba(245,158,11,.16); color:#fbbf24; }",
    ".hist-det { min-width:0; overflow-wrap:anywhere; color:var(--text, #eef2f8); opacity:.9; }",
    ".vault-note { font-size:12px; color:var(--muted, #94a3b8); line-height:1.4; }"
  ].join("\n");

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

  function denialBadge(status) {
    if (status === "pending") return { cls: "warn", label: "PROPOSAL IN INBOX" };
    if (status === "approved") return { cls: "ok", label: "LATER APPROVED" };
    if (status === "rejected") return { cls: "danger", label: "PREVIOUSLY REJECTED" };
    if (status === "unknown") return { cls: "warn", label: "HISTORY UNAVAILABLE" };
    return { cls: "danger", label: "UNMATCHED · READ-ONLY" };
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
              '<span class="beacon" id="beacon"></span>' +
              '<div class="titles"><h1 id="title">OpenShell Guard</h1><div class="meta" id="meta">Connecting…</div></div>' +
            "</div>" +
            '<span class="gap"></span>' +
            '<div class="top-r">' +
              '<span class="pill" id="verPill">v—</span>' +
              '<button class="icon-btn" id="rfBtn" type="button">Sync</button>' +
            "</div>" +
          "</div>" +
          '<div class="tabs" role="tablist">' +
            '<button class="tab on" data-tab="inbox" type="button">Inbox <span class="cnt" id="cInbox">—</span></button>' +
            '<button class="tab" data-tab="policy" type="button">Policy <span class="cnt" id="cPolicy">—</span></button>' +
            '<button class="tab" data-tab="vault" type="button">Vault <span class="cnt" id="cVault">—</span></button>' +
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
        if (op === "approve") {
          this.dispatchAction({
            action: "approve",
            chunkId: btn.dataset.id,
            expectedCandidate: btn.dataset.candidate || ""
          });
        } else if (op === "open-reject") {
          this.rejectOpen = this.rejectOpen === btn.dataset.id ? null : btn.dataset.id;
          this.rejectReason = "";
          this.render();
        } else if (op === "cancel-reject") {
          this.rejectOpen = null;
          this.render();
        } else if (op === "confirm-reject") {
          const reason = (this.rejectReason || "").trim() || "Rejected by operator";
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
      this.toast = { kind: "info", text: "Verifying with OpenShell supervisor…" };
      this.render();
      if (typeof this.emit === "function") {
        this.emit("openshell.action", payload);
      }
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
        this.busy = false;
        if (msg.state) this.state = msg.state;
        this.toast = msg.ok
          ? { kind: "ok", text: msg.detail || "Verified by OpenShell" }
          : { kind: "err", text: msg.error || "Action did not apply" };
        this.render();
        return;
      }
      if (msg.type === "state" && msg.state) {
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

      let pendingHtml;
      if (pending === null) {
        pendingHtml = this.renderUnavailable("Pending proposals unavailable", st.error);
      } else if (pending.length) {
        pendingHtml = pending
          .map((p) => {
            const proverClean = /no new findings/i.test(p.prover || "");
            const epText = (p.endpoints || []).join("\n") || "(unspecified)";
            const binText = (p.binaries && p.binaries.length ? p.binaries : [p.binary]).filter(Boolean).join(", ");
            const rejForm =
              this.rejectOpen === p.chunkId
                ? '<div class="rej-box">' +
                    '<input data-rej-input="1" type="text" maxlength="200" placeholder="Reason for rejection (sent to agent)…" value="' + esc(this.rejectReason) + '" />' +
                    '<div class="acts">' +
                      '<button class="btn sm" data-op="cancel-reject" type="button">Cancel</button>' +
                      '<button class="btn danger sm" data-op="confirm-reject" data-id="' + esc(p.chunkId) + '" type="button"' + disabledAttr + ">Confirm Reject</button>" +
                    "</div>" +
                  "</div>"
                : '<div class="acts">' +
                    '<button class="btn danger" data-op="open-reject" data-id="' + esc(p.chunkId) + '" type="button"' + disabledAttr + ">Reject</button>" +
                    '<button class="btn primary" data-op="approve" data-id="' + esc(p.chunkId) + '" data-candidate="' + esc(p.candidate || "") + '" type="button"' + (disabledAttr || (!p.candidate ? " disabled" : "")) + ">" + (this.busy ? "Working…" : !p.candidate ? "Missing Candidate" : "Approve Rule") + "</button>" +
                  "</div>";
            return (
              '<article class="card pending">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(p.rule || "Pending Network Rule") + "</div>" +
                  '<div class="c-sub">Proposal ' + esc((p.chunkId || "").slice(0, 8)) + (p.candidate ? " · candidate " + esc(p.candidate) : "") + "</div></div>" +
                  '<div class="badges">' +
                    (p.confidence ? '<span class="pill warn">' + esc(p.confidence) + "</span>" : "") +
                    '<span class="pill warn">PENDING</span>' +
                  "</div>" +
                "</div>" +
                (p.rationale ? '<div class="rationale">' + esc(p.rationale) + "</div>" : "") +
                '<div class="scope">' +
                  '<div class="sk">Binary</div><div class="sv">' + esc(binText || "—") + "</div>" +
                  '<div class="sk">Scope</div><div class="sv">' + esc(epText) + "</div>" +
                  '<div class="sk">Prover</div><div class="sv ' + (proverClean ? "prover-ok" : "prover-warn") + '">' + esc(p.prover || "not reported") + "</div>" +
                "</div>" +
                rejForm +
              "</article>"
            );
          })
          .join("");
      } else {
        pendingHtml = '<div class="empty"><strong>No pending access proposals</strong>OpenShell reported zero pending proposals for this sandbox.</div>';
      }

      let denialHtml;
      if (denials === null) {
        denialHtml = this.renderUnavailable("Denial logs unavailable", "Unable to query recent sandbox OCSF denial logs.");
      } else if (denials.length) {
        denialHtml = denials
          .map((d) => {
            const b = denialBadge(d.proposalStatus);
            return (
              '<article class="card denied">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(d.destination) + "</div>" +
                  '<div class="c-sub">' + esc(d.classification) + "</div></div>" +
                  '<div class="badges"><span class="pill ' + b.cls + '">' + esc(b.label) + "</span></div>" +
                "</div>" +
                '<div class="scope">' +
                  '<div class="sk">Binary</div><div class="sv">' + esc(d.binary) + "</div>" +
                  '<div class="sk">Reason</div><div class="sv">' + esc(d.reason) + "</div>" +
                  '<div class="sk">Engine</div><div class="sv">' + esc(d.engine) + "</div>" +
                "</div>" +
              "</article>"
            );
          })
          .join("");
      } else {
        denialHtml = '<div class="empty"><strong>No recent denials recorded</strong>Historical OCSF network denials appear here as read-only evidence.</div>';
      }

      return (
        '<div class="cols">' +
          '<div class="col"><div class="sec-h"><span>Pending Proposals</span><span>' + (pending === null ? "—" : pending.length) + "</span></div>" + pendingHtml + "</div>" +
          '<div class="col"><div class="sec-h"><span>Recent Denials (Read-Only)</span><span>' + (denials === null ? "—" : denials.length) + "</span></div>" + denialHtml + "</div>" +
        "</div>"
      );
    }

    renderPolicy(st) {
      const pol = st.policy;
      const rules = st.activeRules;
      const hist = st.history;
      const disabledAttr = this.busy || !this.streamOnline ? " disabled" : "";

      const summaryCard = pol
        ? '<article class="card">' +
            '<div class="c-head">' +
              '<div><div class="c-title">Effective Sandbox Policy</div>' +
              '<div class="c-sub">Source: ' + esc(pol.source || "sandbox") + "</div></div>" +
              '<span class="pill ok">' + esc(pol.status || "Effective") + " · v" + esc(pol.version || "—") + "</span>" +
            "</div>" +
            '<div class="scope">' +
              '<div class="sk">Hash</div><div class="sv">' + esc((pol.hash || "—").slice(0, 24)) + "</div>" +
              '<div class="sk">Revision</div><div class="sv">' + esc(pol.configRev || "—") + "</div>" +
            "</div>" +
          "</article>"
        : this.renderUnavailable("Effective policy metadata unavailable", st.error);

      let rulesHtml;
      if (rules === null) {
        rulesHtml = this.renderUnavailable("Active network rules unavailable", "Unable to inspect full sandbox policy.");
      } else if (rules.length) {
        rulesHtml = rules
          .map((r) => {
            const eps = (r.endpoints || [])
              .map((e) => e.host + (e.port ? ":" + e.port : "") + (e.access ? " [" + e.access + "]" : ""))
              .join(", ");
            return (
              '<article class="card">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(r.name) + "</div>" +
                  '<div class="c-sub">' + esc(eps || "endpoint rule") + "</div></div>" +
                  (String(r.name || "").startsWith("_provider_")
                    ? '<span class="pill ok">PROVIDER RULE</span>'
                    : '<button class="btn danger sm" data-op="revoke" data-rule="' + esc(r.name) + '" type="button"' + disabledAttr + ">Revoke</button>") +
                "</div>" +
                '<div class="scope">' +
                  '<div class="sk">Binaries</div><div class="sv">' + esc((r.binaries || []).join(", ") || "—") + "</div>" +
                "</div>" +
              "</article>"
            );
          })
          .join("");
      } else {
        rulesHtml = '<div class="empty"><strong>Zero active network rules</strong>Verified effective policy contains no network allow rules.</div>';
      }

      let histHtml;
      if (hist === null) {
        histHtml = this.renderUnavailable("Rule history unavailable", "Unable to query openshell rule history.");
      } else if (hist.length) {
        histHtml =
          '<article class="card"><div class="c-title">Decision History</div>' +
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
        histHtml = '<div class="empty">No rule decisions recorded yet.</div>';
      }

      return (
        '<div class="cols">' +
          '<div class="col">' + summaryCard + '<div class="sec-h"><span>Active Network Rules</span><span>' + (rules === null ? "—" : rules.length) + "</span></div>" + rulesHtml + "</div>" +
          '<div class="col"><div class="sec-h"><span>Audit Trail</span><span>' + (hist === null ? "—" : hist.length) + "</span></div>" + histHtml + "</div>" +
        "</div>"
      );
    }

    renderVault(st) {
      const provs = st.providers;
      const disabledAttr = this.busy || !this.streamOnline ? " disabled" : "";
      let cards;
      if (provs === null) {
        cards = this.renderUnavailable("Provider list unavailable", "Unable to verify attached sandbox providers.");
      } else if (provs.length) {
        cards = provs
          .map(
            (p) =>
              '<article class="card">' +
                '<div class="c-head">' +
                  '<div><div class="c-title">' + esc(p.name) + "</div>" +
                  '<div class="c-sub">Profile: ' + esc(p.type) + " · " + esc(p.credentialKeys) + " brokered secret(s)</div></div>" +
                  '<span class="pill ok">PLACEHOLDER ONLY</span>' +
                "</div>" +
                '<div class="vault-note">Real secret stays inside the OpenShell supervisor proxy and is substituted only at profile-authorized hosts. Detaching revokes sandbox access immediately without deleting the upstream API key.</div>' +
                '<div class="acts">' +
                  '<button class="btn danger" data-op="detach" data-provider="' + esc(p.name) + '" type="button"' + disabledAttr + ">" + (this.busy ? "Detaching…" : "Detach from Sandbox") + "</button>" +
                "</div>" +
              "</article>"
          )
          .join("");
      } else {
        cards = '<div class="empty"><strong>No credential providers attached</strong>Verified sandbox has zero brokered credential providers attached.</div>';
      }

      return '<div class="col"><div class="sec-h"><span>Attached Credential Providers</span><span>' + (provs === null ? "—" : provs.length) + "</span></div>" + cards + "</div>";
    }

    render() {
      if (!this.$) return;
      const st = this.state;
      if (!st) {
        this.$.beacon.className = "beacon offline";
        this.$.meta.textContent = this.streamError || "Waiting for host bridge…";
        this.$.body.innerHTML = '<div class="empty"><strong>Connecting to OpenShell Guard</strong>Start the host bridge or push live state from your gateway.</div>';
        return;
      }

      const pendingCount = Array.isArray(st.pending) ? st.pending.length : null;
      const rulesCount = Array.isArray(st.activeRules) ? st.activeRules.length : null;
      const provCount = Array.isArray(st.providers) ? st.providers.length : null;
      const healthy = this.streamOnline && st.connected && !st.partial;

      this.$.beacon.className =
        "beacon" + (!this.streamOnline || !st.connected ? " offline" : (pendingCount || 0) > 0 || st.partial ? " pending" : "");
      this.$.title.textContent = st.demoMode ? "OpenShell Guard · Preview" : "OpenShell Guard";
      this.$.meta.textContent =
        (st.sandbox || "sandbox") +
        (!this.streamOnline ? " · disconnected (stale)" : !st.connected ? " · unreachable" : st.partial ? " · partial data" : " · verified");
      this.$.verPill.textContent = st.policy && st.policy.version ? "v" + st.policy.version : "v—";
      this.$.verPill.className = "pill " + (!this.streamOnline || !st.connected ? "danger" : (pendingCount || 0) > 0 || st.partial ? "warn" : healthy ? "ok" : "danger");

      this.$.cInbox.textContent = pendingCount === null ? "—" : String(pendingCount);
      this.$.cInbox.className = "cnt" + ((pendingCount || 0) > 0 ? " alert" : "");
      this.$.cPolicy.textContent = rulesCount === null ? "—" : String(rulesCount);
      this.$.cVault.textContent = provCount === null ? "—" : String(provCount);

      if (!this.streamOnline) {
        this.$.toastWrap.innerHTML = '<div class="toast err"><span>' + esc(this.streamError || "Bridge stream disconnected — state may be stale; reconnecting…") + "</span></div>";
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
      if (this._ro) this._ro.disconnect();
      this._built = false;
      if (this.shadowRoot) this.shadowRoot.innerHTML = "";
    }
  }

  E.define("openshell-guard", OpenShellGuard);
})();

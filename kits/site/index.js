/*
 * Site package (`site` module): renders a static site from an installed content package directly in the
 * shell (shadow DOM, no iframe), so the app itself becomes the site.
 *
 * props: { package: "<content package name>", page?: "path/in/package.html", background? }
 * module.send payloads: { navigate: "path" } | { back: true } | { scrollTo: "#id" | number }
 * events (local): site.page { page }
 *
 * Static content only: page scripts are not run. Links inside the package navigate in place with
 * a view transition; anything else is handed to the system (browser, mail, dialer).
 */
(function () {
  const fontSheets = new Map();   // package -> <style> in document.head holding hoisted @font-face

  // Rewrite url(...) in CSS text against the stylesheet's own URL so it survives being moved.
  // bust(href) tags package URLs with the package version (see Site.bust).
  function absolutizeCss(text, base, bust) {
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => {
      if (/^(data:|https?:|#)/i.test(u)) return m;
      try { return "url(\"" + bust(new URL(u, base).href) + "\")"; } catch (_) { return m; }
    });
  }

  // Shadow trees can't host @font-face and have no <html>/<body>; map those selectors onto the
  // module's own root elements and pull font faces out into the document.
  function scopeCss(text) {
    const faces = [];
    const rest = text.replace(/@font-face\s*\{[^}]*\}/g, (m) => { faces.push(m); return ""; });
    const scoped = rest
      .replace(/(^|[\s,{}>+~(])(:root|html)(?=[\s,{:.[>+~)])/g, "$1:host")
      .replace(/(^|[\s,{}>+~(])body(?=[\s,{:.[>+~)])/g, "$1.site-body");
    return { faces: faces.join("\n"), css: scoped };
  }

  class Site extends eyrie.Module {
    connectedCallback() {
      if (this._built) return;
      this._built = true;
      this.style.cssText = "display:block;height:100%;overflow:hidden;";
      this.root = this.shadowRoot || this.attachShadow({ mode: "open" });
      this.stack = [];
      this.cssCache = new Map();
      this.eyrie.on("module.updated", (p) => {
        if (p && p.name === this.props.package) { this.cssCache.clear(); this._ver = p.version || String(Date.now()); this.show(this.page || this.entry(), { replace: true, keepScroll: true }); }
      });
      this._key = (this.props.package || "") + "\u0000" + this.entry();
      this.show(this.entry(), { replace: true });
    }

    onUnmount() { this._built = false; }

    entry() { return this.props.page || "index.html"; }

    base() { return eyrie.pkgUrl(this.props.package || "", ""); }

    // The webview outlives package updates and Chromium's memory cache reuses images by URL, so
    // a new version that keeps the same file names would show the old pixels. Tag every package
    // URL with the installed version, as the shell does for module entries and styles.
    version() {
      const pkg = this.props.package || "";
      if (this._verPkg !== pkg) { this._verPkg = pkg; this._ver = null; }
      if (!this._ver) {
        const res = eyrie.call("modulePackage", { name: pkg });
        this._ver = (res && res.ok && res.version) || "";
      }
      return this._ver;
    }

    bust(href) {
      const v = this.version();
      if (!v || !href.startsWith(this.base())) return href;
      const u = new URL(href);
      u.searchParams.set("v", v);
      return u.href;
    }

    render() {
      if (!this.root) return;
      // A new package or start page resets the site; other prop changes only restyle.
      const key = (this.props.package || "") + "\u0000" + this.entry();
      if (key !== this._key) { this._key = key; this.stack = []; this.show(this.entry(), { replace: true, animate: true }); }
    }

    // Resolve an href against the current page. Returns the in-package path, or null if external.
    inPackage(href, from) {
      let u;
      try { u = new URL(href, from || this.base()); } catch (_) { return null; }
      const base = this.base();
      if (!u.href.startsWith(base)) return null;
      return { path: decodeURIComponent(u.pathname.slice(new URL(base).pathname.length)), hash: u.hash };
    }

    async styles(urls) {
      const out = [];
      let faces = "";
      for (const url of urls) {
        let entry = this.cssCache.get(url);
        if (!entry) {
          const r = await fetch(url);
          if (!r.ok) { eyrie.log("warn", "site: css " + url + " -> " + r.status); continue; }
          entry = scopeCss(absolutizeCss(await r.text(), url, (h) => this.bust(h)));
          this.cssCache.set(url, entry);
        }
        faces += entry.faces + "\n";
        out.push(entry.css);
      }
      return { faces, css: out };
    }

    hoistFonts(faces) {
      const pkg = this.props.package || "";
      let el = fontSheets.get(pkg);
      if (!el) { el = document.createElement("style"); el.dataset.sitePkg = pkg; document.head.appendChild(el); fontSheets.set(pkg, el); }
      if (el.textContent !== faces) el.textContent = faces;
    }

    async show(path, opts) {
      opts = opts || {};
      const pkg = this.props.package;
      if (!pkg) return this.message("No site package set");
      const want = (path || "index.html").replace(/^\/+/, "");
      const seq = (this._seq = (this._seq || 0) + 1);
      const url = this.base() + (want.endsWith("/") || want === "" ? want + "index.html" : want);
      let html;
      try {
        const r = await fetch(this.bust(url));
        if (!r.ok) throw new Error(String(r.status));
        html = await r.text();
      } catch (e) {
        if (seq === this._seq) this.message("Can't open " + want + " (" + e.message + ")");
        return;
      }
      if (seq !== this._seq) return;
      const doc = new DOMParser().parseFromString(html, "text/html");
      const pageUrl = url;
      const bust = (h) => this.bust(h);
      const sheetUrls = Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]')).map((l) => bust(new URL(l.getAttribute("href"), pageUrl).href));
      const inline = Array.from(doc.querySelectorAll("style")).map((s) => scopeCss(absolutizeCss(s.textContent, pageUrl, bust)));
      const { faces, css } = await this.styles(sheetUrls);
      if (seq !== this._seq) return;
      this.hoistFonts(faces + inline.map((x) => x.faces).join("\n"));

      // Absolutize resource URLs so they load from the package, then drop anything executable.
      doc.body.querySelectorAll("script, iframe, object, embed").forEach((n) => n.remove());
      doc.body.querySelectorAll("*").forEach((n) => {
        for (const a of Array.from(n.attributes)) if (/^on/i.test(a.name)) n.removeAttribute(a.name);
      });
      for (const [sel, attr] of [["img[src]", "src"], ["source[src]", "src"], ["video[src]", "src"], ["audio[src]", "src"], ["video[poster]", "poster"]]) {
        doc.body.querySelectorAll(sel).forEach((n) => { try { n.setAttribute(attr, bust(new URL(n.getAttribute(attr), pageUrl).href)); } catch (_) {} });
      }
      doc.body.querySelectorAll("img[srcset], source[srcset]").forEach((n) => n.removeAttribute("srcset"));

      const swap = () => {
        const prevScroll = this.scroller ? this.scroller.scrollTop : 0;
        this.root.innerHTML = "";
        const base = document.createElement("style");
        base.textContent = ":host{display:block;height:100%;}" +
          ".site-scroll{height:100%;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;}";
        this.root.appendChild(base);
        for (const t of css.concat(inline.map((x) => x.css))) {
          const s = document.createElement("style");
          s.textContent = t;
          this.root.appendChild(s);
        }
        const scroller = document.createElement("div");
        scroller.className = "site-scroll";
        const body = document.createElement("div");
        body.className = "site-body " + (doc.body.className || "");
        if (doc.body.id) body.id = doc.body.id;
        body.style.cssText = "min-height:100%;" + (this.props.background ? "background:" + this.props.background + ";" : "");
        while (doc.body.firstChild) body.appendChild(document.adoptNode(doc.body.firstChild));
        scroller.appendChild(body);
        this.root.appendChild(scroller);
        this.scroller = scroller;
        scroller.addEventListener("click", (e) => this.onClick(e, pageUrl));
        if (opts.keepScroll) scroller.scrollTop = prevScroll;
        else if (opts.hash) this.scrollToHash(opts.hash);
        else scroller.scrollTop = opts.scrollTop || 0;
      };
      if (!opts.replace && this.page && this.scroller) this.stack.push({ page: this.page, scrollTop: this.scroller.scrollTop });
      this.page = want;
      this.pageUrl = pageUrl;
      if (opts.animate && document.startViewTransition && !document.hidden) document.startViewTransition(swap); else swap();
      this.eyrie.canGoBack(this.stack.length > 0);
      this.eyrie.send("site.page", { page: want, title: (doc.title || "").slice(0, 200) });
    }

    scrollToHash(hash) {
      const id = decodeURIComponent(String(hash).replace(/^#/, ""));
      const t = id && this.root.getElementById(id);
      if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
      else if (this.scroller && !id) this.scroller.scrollTo({ top: 0, behavior: "smooth" });
    }

    onClick(e, pageUrl) {
      const a = e.composedPath().find((n) => n.tagName === "A" && n.hasAttribute && n.hasAttribute("href"));
      if (!a) return;
      e.preventDefault();
      const href = a.getAttribute("href");
      if (href.charAt(0) === "#") { this.scrollToHash(href); return; }
      const hit = this.inPackage(href, pageUrl);
      if (hit) {
        const target = hit.path || "index.html";
        if (target === this.page || (target.endsWith("/") && target + "index.html" === this.page)) {
          if (hit.hash) this.scrollToHash(hit.hash); else this.scroller.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }
        this.eyrie.haptic("tap");
        this.show(target, { animate: true, hash: hit.hash });
        return;
      }
      let abs;
      try { abs = new URL(href, pageUrl).href; } catch (_) { return; }
      if (/^(https?:|mailto:|tel:)/i.test(abs)) eyrie.call("openExternal", { url: abs });
    }

    back() {
      const prev = this.stack.pop();
      if (!prev) return false;
      this.show(prev.page, { replace: true, animate: true, scrollTop: prev.scrollTop });
      return true;
    }

    message(text) {
      if (!this.root) return;
      this.root.innerHTML = "<style>:host{display:flex;height:100%;align-items:center;justify-content:center;color:var(--muted);font:15px system-ui;padding:24px;text-align:center}</style>";
      this.root.appendChild(document.createTextNode(text));
    }

    onBack() { return this.back(); }

    onMessage(p) {
      if (!p || typeof p !== "object") return;
      if (typeof p.navigate === "string") this.show(p.navigate, { animate: p.animate !== false });
      else if (p.back) this.back();
      else if (typeof p.scrollTo === "string") this.scrollToHash(p.scrollTo);
      else if (typeof p.scrollTo === "number" && this.scroller) this.scroller.scrollTo({ top: p.scrollTo, behavior: "smooth" });
    }
  }

  eyrie.define("site", Site);
})();

/* Web package (`web` module): hosts a URL or inline HTML in a sandboxed iframe. */
(function () {
  class Web extends eyrie.Module {
    connectedCallback() {
      if (this._built) return;
      this._built = true;
      this.style.display = "block";
      // Hosted URLs can be revoked (e.g. reconnect); re-resolve relative ones when native says so.
      this.eyrie.on("hosted.changed", (e) => {
        const p = this.props || {};
        if (e && e.gateway && e.gateway !== p.gateway) return;
        if (p.html || !p.url || p.url.charAt(0) !== "/" || p.url.charAt(1) === "/") return;
        eyrie.log("info", "web: hosted url changed, reloading");
        this._key = null;
        this.render();
      });
      this.render();
    }

    onUnmount() { this._built = false; }

    render() {
      const p = this.props || {};
      const key = (p.gateway || "") + "\u0000" + (p.url || "") + "\u0000" + (p.html || "");
      if (key === this._key) return;
      this._key = key;
      // Content switches crossfade (the first render enters with the slot).
      if (this.frame && eyrie.motion && !eyrie.motion.off()) {
        const old = this.frame; old.style.position = "absolute"; old.style.inset = "0"; old.style.zIndex = "1"; old.style.pointerEvents = "none";
        this.style.position = this.style.position || "relative";
        Array.from(this.children).forEach((c) => { if (c !== old) c.remove(); });
        eyrie.motion.exit(old, "fade", { duration: eyrie.motion.DUR });
        this.frame = null;
      } else this.innerHTML = "";
      const f = document.createElement("iframe");
      f.style.cssText = "border:0;width:100%;height:100%;display:block;background:" + (p.background || "#fff");
      // No allow-same-origin for inline html: it must not reach the shell's origin or the bridge.
      f.setAttribute("sandbox", p.html ? "allow-scripts allow-forms" : "allow-scripts allow-forms allow-same-origin allow-popups");
      if (p.html) f.srcdoc = String(p.html);
      else if (p.url && /^https?:\/\//i.test(p.url)) f.src = p.url;
      else if (p.url && p.url.charAt(0) === "/" && p.url.charAt(1) !== "/") {
        // Harness-relative path: native maps it to a loadable URL (the shell never knows the origin).
        const want = key;
        // `gateway`: a secondary's path resolves against that gateway, never the primary's.
        eyrie.rpc("resolveUrl", p.gateway ? { url: p.url, gateway: p.gateway } : { url: p.url }).then((u) => {
          if (this._key === want) f.src = u;
        }).catch((e) => {
          if (this._key !== want) return;
          eyrie.log("warn", "web: url unavailable: " + e.message);
          this.innerHTML = "";
          const d = document.createElement("div");
          d.className = "missing";
          d.textContent = "Can't reach the gateway";
          this.appendChild(d);
        });
      } else {
        const d = document.createElement("div");
        d.className = "missing";
        d.textContent = "Nothing to show";
        this.appendChild(d);
        return;
      }
      this.appendChild(f);
      this.frame = f;
    }

    onMessage(payload) {
      if (this.frame && this.frame.contentWindow) this.frame.contentWindow.postMessage(payload, "*");
    }
  }

  eyrie.define("web", Web);
})();

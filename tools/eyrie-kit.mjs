#!/usr/bin/env node
// Portable zero-dependency Eyrie kit CLI (Node 22+).
// Usage:
//   node eyrie-kit.mjs list [--repo kami-saia/eyrie-kits] [--ref main] [--raw-base url]
//   node eyrie-kit.mjs fetch <name> <destDir> [--repo kami-saia/eyrie-kits] [--ref main] [--raw-base url]
//   node eyrie-kit.mjs pull <name> <destDir> [--node <id>] [--url ws://...] [--token <tok>]
//   node eyrie-kit.mjs push <dir> <name> <version> [--entry index.js|-] [--styles a.css,b.css] [--replace] [--node <id>] [--url ws://...] [--token <tok>]
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";

const DEFAULT_REPO = "kami-saia/eyrie-kits";
const META_FILE = ".eyrie-kit.json";
const TEXT_EXT = new Set([".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".md"]);
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const MAX_PATH_CHARS = 200;
const utf8Strict = new TextDecoder("utf-8", { fatal: true });

function die(msg, code = 1) {
  console.error(msg);
  process.exit(code);
}

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (k === "replace") { flags[k] = true; continue; }
      const v = argv[++i];
      if (v === undefined) die(`missing value for --${k}`, 2);
      flags[k] = v;
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

export function cleanRelPath(raw) {
  if (typeof raw !== "string") throw new Error("bad path: not a string");
  if (raw.includes("\\") || raw.includes("\0")) throw new Error(`bad path '${raw}'`);
  const p = raw.trim().replace(/^\.\//, "");
  if (!p || p.length > MAX_PATH_CHARS || p.startsWith("/")) throw new Error(`bad path '${raw}'`);
  const segs = p.split("/");
  for (const s of segs) {
    if (!SEGMENT_RE.test(s) || s === "." || s === "..") throw new Error(`bad path '${raw}'`);
  }
  return segs.join("/");
}

function safeChildPath(baseAbs, rel) {
  const clean = cleanRelPath(rel);
  const full = resolve(baseAbs, clean);
  if (!full.startsWith(baseAbs + sep)) throw new Error(`path escapes destination: '${rel}'`);
  return { clean, full };
}

export function packageSha256(fileBytesMap) {
  const h = createHash("sha256");
  for (const p of Object.keys(fileBytesMap).sort()) {
    h.update(Buffer.from(p, "utf8"));
    h.update(Buffer.from([0]));
    h.update(fileBytesMap[p]);
  }
  return h.digest("hex");
}

function assertCleanDest(destDir) {
  const abs = resolve(destDir);
  if (existsSync(abs)) {
    const st = lstatSync(abs);
    if (st.isSymbolicLink() || !st.isDirectory()) die(`destination is not a directory: ${destDir}`, 2);
    if (readdirSync(abs).length > 0) die(`destination directory must be empty: ${destDir}`, 2);
  } else {
    mkdirSync(dirname(abs), { recursive: true });
  }
  return abs;
}

// Never recursively delete destination: rmdirSync fails atomically if anything entered dest during I/O.
function publishStage(stageDir, destAbs) {
  if (existsSync(destAbs)) {
    const st = lstatSync(destAbs);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`destination is not a directory: ${destAbs}`);
    try {
      rmdirSync(destAbs);
    } catch (_) {
      throw new Error(`destination directory is not empty: ${destAbs}`);
    }
  }
  renameSync(stageDir, destAbs);
}

function decodeFileValue(val) {
  if (typeof val === "string") return Buffer.from(val, "utf8");
  if (val && typeof val === "object" && typeof val.base64 === "string") {
    return Buffer.from(val.base64.replace(/[\r\n\t ]+/g, ""), "base64");
  }
  throw new Error("unsupported file value in module.get response");
}

function encodeFileForPut(rel, buf) {
  const ext = extname(rel).toLowerCase();
  if (TEXT_EXT.has(ext) && !buf.includes(0)) {
    try {
      const text = utf8Strict.decode(buf);
      if (Buffer.from(text, "utf8").equals(buf)) return text;
    } catch (_) {}
  }
  return { base64: buf.toString("base64") };
}

async function resolveRawBase(flags) {
  if (flags["raw-base"]) {
    return { rawBase: flags["raw-base"].replace(/\/+$/, ""), repo: flags.repo || DEFAULT_REPO, ref: flags.ref || "pinned" };
  }
  const repo = flags.repo || DEFAULT_REPO;
  const ref = flags.ref || "main";
  let pinned = ref;
  if (!/^[0-9a-f]{40}$/i.test(ref)) {
    const r = await fetch(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`, {
      headers: { Accept: "application/vnd.github.sha", "User-Agent": "eyrie-kit-cli/1" }
    });
    if (!r.ok) throw new Error(`failed to resolve ${repo}@${ref}: HTTP ${r.status}`);
    const sha = (await r.text()).trim();
    if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error(`unexpected commit sha for ${repo}@${ref}: ${sha}`);
    pinned = sha;
  }
  return { rawBase: `https://raw.githubusercontent.com/${repo}/${pinned}`, repo, ref: pinned };
}

function resolveGatewayConn(flags) {
  let cfg = {};
  const cfgPath = process.env.OPENCLAW_CONFIG_PATH || join(process.env.HOME || "", ".openclaw", "openclaw.json");
  try { cfg = JSON.parse(readFileSync(cfgPath, "utf8")); } catch (_) {}
  const port = cfg.gateway?.port || Number(process.env.OPENCLAW_GATEWAY_PORT) || 18789;
  const url = flags.url || process.env.OPENCLAW_GATEWAY_URL || `ws://127.0.0.1:${port}`;
  const cfgTok = typeof cfg.gateway?.auth?.token === "string" ? cfg.gateway.auth.token : "";
  const token = flags.token || process.env.OPENCLAW_GATEWAY_TOKEN || cfgTok;
  if (!token) {
    throw new Error("No plain gateway token found (set OPENCLAW_GATEWAY_TOKEN or pass --token).");
  }
  return { url, token };
}

async function callGatewayRpc(conn, calls) {
  return await new Promise((resolvePromise, rejectPromise) => {
    const ws = new WebSocket(conn.url);
    const pending = new Map();
    let seq = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch (_) {}
      rejectPromise(err instanceof Error ? err : new Error(String(err)));
    };
    const timer = setTimeout(() => fail(new Error("gateway WS timeout")), 120000);
    const req = (method, params) => new Promise((res, rej) => {
      const id = "ek-" + (++seq);
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ type: "req", id, method, params }));
    });

    ws.addEventListener("error", (e) => fail(new Error("gateway WS error: " + (e.message || "connection failed"))));
    ws.addEventListener("close", () => { if (!settled) fail(new Error("gateway WS closed unexpectedly")); });
    ws.addEventListener("message", async (ev) => {
      let f;
      try { f = JSON.parse(String(ev.data)); } catch (_) { return; }
      if (f.type === "event" && f.event === "connect.challenge") {
        try {
          await req("connect", {
            minProtocol: 3,
            maxProtocol: 4,
            client: { id: "cli", version: "0.1.0", platform: process.platform, mode: "cli" },
            role: "operator",
            scopes: ["operator.read", "operator.write"],
            auth: { token: conn.token }
          });
          const out = await calls(req);
          clearTimeout(timer);
          settled = true;
          ws.close();
          resolvePromise(out);
        } catch (err) {
          clearTimeout(timer);
          fail(err);
        }
        return;
      }
      if (f.type === "res" && pending.has(f.id)) {
        const { res, rej } = pending.get(f.id);
        pending.delete(f.id);
        if (f.ok) res(f.payload);
        else rej(new Error(f.error?.message || JSON.stringify(f.error) || "gateway error"));
      }
    });
  });
}

async function resolveNode(req, explicitNode, neededCmd) {
  const st = await req("node.list", {});
  const nodes = st.nodes || [];
  if (explicitNode) {
    const hit = nodes.find((n) => n.nodeId === explicitNode);
    if (!hit) throw new Error(`node '${explicitNode}' not found in node.list`);
    if (hit.connected === false) throw new Error(`node '${explicitNode}' is not connected`);
    if (neededCmd && !(hit.commands || []).includes(neededCmd)) {
      throw new Error(`node '${explicitNode}' does not advertise '${neededCmd}'`);
    }
    return hit;
  }
  const live = nodes.filter((n) => n.connected !== false && (!neededCmd || (n.commands || []).includes(neededCmd)));
  if (live.length !== 1) {
    throw new Error(`need exactly one connected node supporting ${neededCmd}, found ${live.length}: ${live.map((n) => n.nodeId).join(", ")}`);
  }
  return live[0];
}

async function invokeNode(req, nodeId, command, params, timeoutMs = 60000) {
  const res = await req("node.invoke", {
    nodeId,
    command,
    params,
    timeoutMs,
    idempotencyKey: `ek-${command}-${Date.now()}-${randomBytes(4).toString("hex")}`
  });
  if (!res || res.ok === false) {
    throw new Error(res?.error?.message || res?.error || `${command} failed`);
  }
  return res.payload ?? (res.payloadJSON ? JSON.parse(res.payloadJSON) : {});
}

async function cmdList(flags) {
  const { rawBase, repo, ref } = await resolveRawBase(flags);
  const r = await fetch(`${rawBase}/index.json`);
  if (!r.ok) throw new Error(`failed to fetch index.json: HTTP ${r.status}`);
  const idx = await r.json();
  const kits = Object.entries(idx.kits || {}).map(([name, k]) => ({
    name,
    version: k.version,
    title: k.title,
    bytes: k.bytes,
    files: (k.files || []).length,
    bundled: Boolean(k.bundled),
    description: k.description
  }));
  console.log(JSON.stringify({ repo, ref, schema: idx.schema, kits }, null, 2));
}

async function cmdFetch(name, destDir, flags) {
  if (!name || !destDir) die("usage: eyrie-kit.mjs fetch <name> <destDir>", 2);
  const destAbs = assertCleanDest(destDir);
  const { rawBase, repo, ref } = await resolveRawBase(flags);
  const ir = await fetch(`${rawBase}/index.json`);
  if (!ir.ok) throw new Error(`failed to fetch index.json: HTTP ${ir.status}`);
  const idx = await ir.json();
  const kit = idx.kits && Object.hasOwn(idx.kits, name) ? idx.kits[name] : null;
  if (!kit) throw new Error(`kit '${name}' not found in ${repo}@${ref}`);
  if (typeof kit.sha256 !== "string" || !SHA256_RE.test(kit.sha256)) {
    throw new Error(`catalog entry for '${name}' is missing a valid sha256 digest`);
  }
  if (!Array.isArray(kit.files) || kit.files.length === 0) {
    throw new Error(`catalog entry for '${name}' has no files`);
  }
  const cleanKitPath = cleanRelPath(kit.path);
  // Validate every relative path BEFORE downloading or writing anything.
  const validatedFiles = kit.files.map((rel) => cleanRelPath(rel));
  if (new Set(validatedFiles).size !== validatedFiles.length) {
    throw new Error(`catalog entry for '${name}' contains duplicate file paths`);
  }

  const stage = join(dirname(destAbs), `.eyrie-stage-${randomBytes(6).toString("hex")}`);
  mkdirSync(stage, { recursive: true });
  try {
    const byteMap = Object.create(null);
    for (const rel of validatedFiles) {
      const { clean, full } = safeChildPath(stage, rel);
      const fr = await fetch(`${rawBase}/${cleanKitPath}/${clean}`);
      if (!fr.ok) throw new Error(`failed to fetch ${cleanKitPath}/${clean}: HTTP ${fr.status}`);
      const buf = Buffer.from(await fr.arrayBuffer());
      byteMap[clean] = buf;
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, buf);
    }
    const gotSha = packageSha256(byteMap);
    if (gotSha !== kit.sha256) {
      throw new Error(`digest mismatch for ${name}: expected ${kit.sha256}, got ${gotSha}`);
    }
    const meta = {
      name,
      version: kit.version,
      entry: kit.entry || null,
      styles: kit.styles || [],
      sha256: gotSha,
      source: "repo",
      repo,
      ref
    };
    writeFileSync(join(stage, META_FILE), JSON.stringify(meta, null, 2) + "\n");
    publishStage(stage, destAbs);
    console.log(JSON.stringify({ ok: true, name, version: kit.version, sha256: gotSha, files: Object.keys(byteMap).length, dir: destAbs }));
  } catch (err) {
    rmSync(stage, { recursive: true, force: true });
    throw err;
  }
}

async function cmdPull(name, destDir, flags) {
  if (!name || !destDir) die("usage: eyrie-kit.mjs pull <name> <destDir>", 2);
  const destAbs = assertCleanDest(destDir);
  const conn = resolveGatewayConn(flags);
  const result = await callGatewayRpc(conn, async (req) => {
    const node = await resolveNode(req, flags.node, "module.get");
    const nodeId = node.nodeId;
    let full = null;
    try {
      full = await invokeNode(req, nodeId, "module.get", { name });
    } catch (err) {
      if (!/encoded limit/i.test(String(err.message || err))) throw err;
    }
    if (full && full.files) {
      const byteMap = Object.create(null);
      for (const [rawP, v] of Object.entries(full.files)) {
        const clean = cleanRelPath(rawP);
        if (Object.hasOwn(byteMap, clean)) throw new Error(`duplicate path '${clean}' in module.get response`);
        byteMap[clean] = decodeFileValue(v);
      }
      return {
        nodeId,
        name: full.name,
        version: full.version,
        revision: full.revision,
        sha256: full.sha256,
        entry: full.entry || null,
        styles: full.styles || [],
        byteMap
      };
    }
    // Oversized package (>6 MiB encoded): read metadata + individual files pinned to one revision.
    const meta = await invokeNode(req, nodeId, "module.get", { name, metadataOnly: true });
    const byteMap = Object.create(null);
    for (const row of meta.files || []) {
      const clean = cleanRelPath(row.path);
      if (Object.hasOwn(byteMap, clean)) throw new Error(`duplicate path '${clean}' in module.get metadata`);
      const part = await invokeNode(req, nodeId, "module.get", { name, path: clean });
      if (part.revision !== meta.revision) {
        throw new Error(`package '${name}' changed mid-pull (revision ${meta.revision} -> ${part.revision}); retry pull`);
      }
      const val = part.selectedFiles && Object.hasOwn(part.selectedFiles, clean) ? part.selectedFiles[clean] : undefined;
      if (val === undefined) throw new Error(`missing file '${clean}' in single-file reply`);
      byteMap[clean] = decodeFileValue(val);
    }
    return {
      nodeId,
      name: meta.name,
      version: meta.version,
      revision: meta.revision,
      sha256: meta.sha256,
      entry: meta.entry || null,
      styles: meta.styles || [],
      byteMap
    };
  });

  if (typeof result.sha256 !== "string" || !SHA256_RE.test(result.sha256)) {
    throw new Error(`module.get for '${name}' returned an invalid or missing sha256`);
  }
  const gotSha = packageSha256(result.byteMap);
  if (gotSha !== result.sha256) {
    throw new Error(`assembled digest mismatch for ${name}: expected ${result.sha256}, got ${gotSha}`);
  }

  const stage = join(dirname(destAbs), `.eyrie-stage-${randomBytes(6).toString("hex")}`);
  mkdirSync(stage, { recursive: true });
  try {
    for (const [rel, buf] of Object.entries(result.byteMap)) {
      const { full } = safeChildPath(stage, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, buf);
    }
    const meta = {
      name: result.name,
      version: result.version,
      revision: result.revision,
      sha256: gotSha,
      entry: result.entry,
      styles: result.styles,
      source: "phone"
    };
    writeFileSync(join(stage, META_FILE), JSON.stringify(meta, null, 2) + "\n");
    publishStage(stage, destAbs);
    console.log(JSON.stringify({ ok: true, nodeId: result.nodeId, name: result.name, version: result.version, revision: result.revision, sha256: gotSha, files: Object.keys(result.byteMap).length, dir: destAbs }));
  } catch (err) {
    rmSync(stage, { recursive: true, force: true });
    throw err;
  }
}

function packDirectory(dirAbs) {
  const rootSt = lstatSync(dirAbs);
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) throw new Error(`not a directory: ${dirAbs}`);
  const files = Object.create(null);
  const byteMap = Object.create(null);
  (function walk(d) {
    for (const f of readdirSync(d).sort()) {
      if (f.startsWith(".")) continue;
      const p = join(d, f);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) throw new Error(`refusing symlink in package directory: ${relative(dirAbs, p)}`);
      if (st.isDirectory()) { walk(p); continue; }
      if (!st.isFile()) throw new Error(`refusing non-regular file in package directory: ${relative(dirAbs, p)}`);
      const rel = cleanRelPath(relative(dirAbs, p).split("\\").join("/"));
      const buf = readFileSync(p);
      byteMap[rel] = buf;
      files[rel] = encodeFileForPut(rel, buf);
    }
  })(dirAbs);
  return { files, byteMap };
}

async function cmdPush(dir, nameArg, versionArg, flags) {
  if (!dir) die("usage: eyrie-kit.mjs push <dir> <name> <version> [--entry index.js|-] [--replace]", 2);
  const dirAbs = resolve(dir);
  const metaPath = join(dirAbs, META_FILE);
  let meta = null;
  if (existsSync(metaPath)) {
    const mst = lstatSync(metaPath);
    if (mst.isSymbolicLink() || !mst.isFile()) throw new Error(`refusing non-regular ${META_FILE}`);
    try { meta = JSON.parse(readFileSync(metaPath, "utf8")); } catch (e) { throw new Error(`invalid ${META_FILE}: ${e.message}`); }
  }
  const name = nameArg || meta?.name;
  const version = versionArg;
  if (!name || !version) die("usage: eyrie-kit.mjs push <dir> <name> <version> [--entry index.js|-] [--replace]", 2);

  const { files } = packDirectory(dirAbs);
  let entry;
  if (flags.entry !== undefined) {
    entry = flags.entry === "-" ? null : flags.entry;
  } else if (meta && "entry" in meta) {
    entry = meta.entry;
  } else if (Object.hasOwn(files, "index.js")) {
    entry = "index.js";
  } else {
    entry = null;
  }

  const jsFiles = Object.keys(files).filter((f) => /\.m?js$/.test(f));
  if (jsFiles.length && !entry && !process.env.EYRIE_CONTENT_OK) {
    die(`REFUSED: ${name} has JS files (${jsFiles.join(", ")}) but no entry. Pass --entry index.js (or EYRIE_CONTENT_OK=1 for content).`, 2);
  }
  if (entry && !Object.hasOwn(files, entry)) die(`entry '${entry}' not found in ${dir}`, 2);

  const styles = flags.styles !== undefined
    ? flags.styles.split(",").map((s) => s.trim()).filter(Boolean)
    : (Array.isArray(meta?.styles) ? meta.styles : []);

  const params = { name, version, files };
  if (entry) params.entry = entry;
  if (styles.length) params.styles = styles;

  // Default-on edit guard (no flag needed):
  // - Matching pulled checkout with revision -> expectedRevision.
  // - Everything else (stock repo fetch, raw dir without metadata, or cross-name push) -> createOnly.
  // - Only --replace opts out of guarded writes.
  const guarded = !flags.replace;
  if (guarded) {
    if (meta && meta.revision && meta.name === name) {
      params.expectedRevision = meta.revision;
    } else {
      params.createOnly = true;
    }
  }

  const conn = resolveGatewayConn(flags);
  const res = await callGatewayRpc(conn, async (req) => {
    const node = await resolveNode(req, flags.node, "module.put");
    // Older APKs without module.get silently ignore expectedRevision/createOnly on module.put.
    // Refuse guarded writes BEFORE sending module.put so we never silently overwrite installed kits.
    if (guarded && !(node.commands || []).includes("module.get")) {
      throw new Error(
        `node '${node.nodeId}' does not advertise 'module.get' (older APK without revision/createOnly guards). ` +
        `Refusing guarded push to avoid overwriting existing '${name}'; warn the user and re-run with --replace only if full replacement is intended.`
      );
    }
    const payload = await invokeNode(req, node.nodeId, "module.put", params, 60000);
    return { nodeId: node.nodeId, payload };
  });

  // Advance local tracking metadata when the phone returned a revision.
  const nextMeta = {
    name,
    version: res.payload.version || version,
    sha256: res.payload.sha256,
    entry: res.payload.entry ?? entry,
    styles: res.payload.styles ?? styles,
    source: "phone"
  };
  if (typeof res.payload.revision === "string" && res.payload.revision) {
    nextMeta.revision = res.payload.revision;
  }
  writeFileSync(metaPath, JSON.stringify(nextMeta, null, 2) + "\n");
  console.log(JSON.stringify({ ok: true, nodeId: res.nodeId, ...res.payload }));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const [cmd, ...rest] = pos;
  try {
    if (cmd === "list") await cmdList(flags);
    else if (cmd === "fetch") await cmdFetch(rest[0], rest[1], flags);
    else if (cmd === "pull") await cmdPull(rest[0], rest[1], flags);
    else if (cmd === "push") await cmdPush(rest[0], rest[1], rest[2], flags);
    else die("usage: eyrie-kit.mjs <list|fetch|pull|push> ...", 2);
  } catch (err) {
    die(err?.message || String(err), 1);
  }
}

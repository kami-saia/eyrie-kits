# Eyrie Kits

Official UI kits for **Eyrie by Saia** (hosted and self-hosted OpenClaw gateways).

The Eyrie app is in development and not publicly available yet. To try something now, run the [OpenShell Guard desktop demo](kits/openshell-guard/README.md#desktop-demo), which works without it.

## Kits

| Kit | Version | Entry | Bundled in APK | Description |
|---|---|---|---|---|
| `chat` | 1.5.215 | `index.js` | yes | Default Eyrie chat surface: top bar, floating chat heads, sessions drawer, conversation view. |
| `files` | 1.0.0 | `index.js` | no | Text, markdown, code, and unified diff viewer service and module. |
| `openshell-guard` | 1.1.1 | `index.js` | no | Decide which sites your agent can reach. Includes a desktop demo for NVIDIA OpenShell. |
| `picker` | 1.0.0 | `index.js` | no | Attachment picker bottom sheet service (Camera, Gallery, Files). |
| `settings` | 1.3.12 | `index.js` | no | In-app settings sheet service: connection, theme, permissions, installed modules. |
| `site` | 1.0.0 | `index.js` | no | Static site renderer module for installed content packages. |
| `theme` | 1.0.0 | `index.js` | no | Live accent and dark-base colour picker service for Eyrie surfaces. |
| `web` | 1.0.0 | `index.js` | no | Sandboxed iframe module for hosted URLs or inline HTML. |
| `workboard` | 1.0.1 | `index.js` | no | Framed live board of agent sessions and cards waiting on the user. |

## Quick start (agent or human)

Requires Node 22+ (zero external dependencies):

```bash
# Browse catalog
node tools/eyrie-kit.mjs list

# Fetch a stock kit (pinned to one commit + sha256 verified)
node tools/eyrie-kit.mjs fetch chat /tmp/kit-chat

# Or pull the user's actual installed kit off their phone (preserves customizations)
node tools/eyrie-kit.mjs pull chat /tmp/kit-chat

# Edit files in /tmp/kit-chat, bump version, and push back (revision-guarded)
node tools/eyrie-kit.mjs push /tmp/kit-chat chat 1.5.216
```

## Integrity

Every entry in `index.json` carries a `sha256` computed identically to Eyrie's on-device `PackageStore` (sorted relative paths, `path + 0x00 + bytes`).

## License

MIT

---
"@apisurf/ngn": minor
"@apisurf/ngn-os": minor
"@apisurf/ngnui": minor
---

New: `ngn service` keeps a project running in the background. Install it once
with `ngn service install <name> [folder]`, and your computer starts it at
login or boot and restarts it if it crashes. `ngn service list` shows how every
service is doing, and `ngn service logs <name> -f` follows its output. ngnui
gets a Services page that shows the same. Works on macOS (launchd) and Linux
(systemd).

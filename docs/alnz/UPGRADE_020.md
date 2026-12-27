# NZ Pager Monitor — Build 20261227-020: local AI

## Upgrade the application

For an existing canonical NZ installation, open **Settings → System → Update**
and install the application update. The normal updater does not install Ollama,
download models, change the receiver runtime, or add privileged permissions
specifically for this feature. The feature is **off by default**.

## One-time host setup (Raspberry Pi / Debian systemd)

Use the Pi's existing Cockpit terminal or SSH. You only need a terminal for this
initial third-party runtime setup, not for normal NZ application updates.
If Ollama is already installed, skip the installer and review any existing
service configuration before changing it. Allow sufficient disk space and
avoid installation during critical monitoring.

Official instructions: [Ollama Linux](https://docs.ollama.com/linux).
Download the installer from the official site and review it before executing.
The installer may request sudo for installation.

```bash
curl -fsSL https://ollama.com/install.sh -o /tmp/nz-ollama-install.sh
less /tmp/nz-ollama-install.sh
# Press q to exit less; run the next command only after reviewing.
sh /tmp/nz-ollama-install.sh
```

Configure the systemd service to listen only locally, disable cloud features,
and limit competition with the receiver. The 150% CPU quota means at most
1.5 CPU cores' worth of CPU time, not 150% of the entire Pi. This is a starting
point rather than a verified performance guarantee.

```bash
sudo install -d -m 0755 /etc/systemd/system/ollama.service.d
sudo tee /etc/systemd/system/ollama.service.d/10-nz-pager-local.conf >/dev/null <<'CONFIG'
[Service]
Environment="OLLAMA_HOST=127.0.0.1:11434"
Environment="OLLAMA_NO_CLOUD=1"
Environment="OLLAMA_NUM_PARALLEL=1"
Environment="OLLAMA_MAX_LOADED_MODELS=1"
Environment="OLLAMA_MAX_QUEUE=2"
Nice=10
CPUQuota=150%
CONFIG
sudo systemctl daemon-reload
sudo systemctl restart ollama
sudo systemctl is-active ollama
ollama pull qwen2.5:1.5b
ollama list
```

See [Ollama local-only mode](https://docs.ollama.com/faq) and the
[Qwen2.5 model](https://ollama.com/library/qwen2.5). The 1.5B model download
is around 1 GB; inference needs additional RAM. On a smaller or busy host,
optionally pull `qwen2.5:0.5b` instead, but expect potentially worse results.
The model is not downloaded automatically. The initial installer and model
download require internet access; inference is designed for offline use.
Do not expose port 11434 to the internet or LAN. No API key or Ollama account
is required for this setup.

## Enable and verify

1. In **Settings → Site**, ensure the geocoding country is New Zealand (NZ).
2. Open **AI Geocode**. Confirm Ollama is reachable and the chosen model is installed.
3. Select the model and save the setting, leaving fallback disabled. Run
   **Test local model**. It uses the fictional address
   `12 EXAMPLE RDTESTVILLE` and expects an evidence-preserving format repair,
   without using real messages or performing a map lookup.
   Build 021 also accepts normal comma-separated output such as
   `12 Example Rd, Testville`, normalizing it to spaces. If Build 020 rejected
   that result, update the application without reinstalling Ollama and repeat
   the test.
4. If the test succeeds, enable local AI assistance and save. If it fails,
   keep the feature disabled and inspect the runtime and host resource status.
5. Review the aggregate activity counts and System Health. These counters
   reset on service restart. If reception, decoding or system responsiveness
   suffers, disable fallback immediately. Normal NZ geocoding continues.

## What the feature does and does not do

- Standard NZ parsers and the original offline LINZ address and road-section
  lookups remain authoritative. The feature only runs when the initial
  normal lookup does not find a result and the additional explicit address
  field lookup is not found or unsupported. An ambiguous/unavailable LINZ
  result is not resolved by asking the model to guess.
- Only a short numbered address field from recognised FLEX FENZ messages
  or the final POCSAG Flat/Unit field is eligible. Headers, medical narrative,
  cross streets and incident suffixes are excluded. Road-only, intersection,
  coordinate, partial/inferred, unknown and corrupted formats are not
  repaired. Some valid addresses will still be missed deliberately.
- The model can rearrange spacing or expand recognised road abbreviations.
  It cannot invent missing names or numbers, change spelling or discard
  the locality or unit. It must return a unique match from the installed
  LINZ address index. The match is not proof of the actual incident location.
- AI-assisted pins use the existing integer location flag value 2. They are
  labelled **AI-assisted LINZ match — verify location**, and cannot replace
  an existing mapped location. A later deterministic or exact result may
  supersede the AI reference. A revised message invalidates an approximate
  pin. AI locations are not used in external notification location links or
  the exact-location heatmap. CSV export labels them `ai_assisted`.
- New results are produced in the background, not in the notification
  delivery path. Explicit manual re-geocoding can wait for the bounded
  local fallback. There is no historical mass enrichment. Only one
  eligible request at a time, at most six attempts per minute, a 25-second
  model request timeout, 60-second cooldown on runtime errors, and resource
  and web-maintenance guards. Skipped messages remain unmapped. No unlimited
  inference queue.
- The NZ integration sends requests only to the fixed loopback endpoint
  and allows only the two named installed local model tags. It does not
  write prompts or responses to its own logs or settings; keep the Ollama
  service configured in local-only mode and protect access to the host.
  The application cannot independently verify a third-party runtime's
  network policy or model file provenance. Existing Groq/OpenAI/HERE
  settings are retained for non-NZ use but not used by NZ forward geocoding.
  This does not alter unrelated reverse-geocoding or existing notification
  integrations.
- This release does not decode MPDS clinical determinant codes or infer
  clinical severity. A separate versioned, authorised reference would be
  required for exact code interpretation. Do not use these map references
  for emergency dispatch decisions.

Automated tests use synthetic addresses, controlled fake inference, and
SQLite fixtures. They do not establish accuracy or speed of actual model
inference on a Raspberry Pi, or guarantee an improved mapping rate.

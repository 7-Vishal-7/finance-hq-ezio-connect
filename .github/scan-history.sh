#!/usr/bin/env bash
set -euo pipefail

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
version=8.30.1
archive="gitleaks_${version}_linux_x64.tar.gz"
curl --fail --silent --show-error --location \
  "https://github.com/gitleaks/gitleaks/releases/download/v${version}/${archive}" \
  --output "$scratch/$archive"
(cd "$scratch" && printf '%s  %s\n' \
  '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb' "$archive" | sha256sum --check)
tar -xzf "$scratch/$archive" -C "$scratch" gitleaks
"$scratch/gitleaks" git --log-opts='--all --full-history' --redact=100 --no-banner \
  --exit-code 0 --report-format json --report-path "$scratch/findings.json" .

python3 - "$scratch/findings.json" <<'PY'
import json
import sys
from pathlib import Path

# A historical test deletes a fixed synthetic Auth session UUID. Suppress only
# that exact finding. Future changes at the same path are still scanned.
known_synthetic = {
    ("c1719902f4fc3a4d7f25dc7ce92eef1d3b246c2c", "ezio-connect/tests/revocation.sql", "generic-api-key", 30),
}
report = json.loads(Path(sys.argv[1]).read_text()) or []
failures = [finding for finding in report if (
    finding["Commit"], finding["File"], finding["RuleID"], finding["StartLine"]
) not in known_synthetic]
for finding in failures:
    print(f'{finding["Commit"][:12]} {finding["File"]}:{finding["StartLine"]} {finding["RuleID"]}')
if failures:
    raise SystemExit("Secret scanning found unexpected matches. Review privately.")
print(f"Secret scan passed. Dismissed {len(report)} exact historical synthetic match(es).")
PY

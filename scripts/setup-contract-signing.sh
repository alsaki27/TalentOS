#!/usr/bin/env bash
# One-time setup for signed candidate contracts. Run while signed in to Cloudflare:
#
#   scripts/setup-contract-signing.sh <signature.png> <company-seal.png>
#
# 1. Uploads Skarion's signature and company seal to the private R2 bucket. They
#    must never be committed: this repository is public.
# 2. Creates the certificate that seals each PDF against edits and stores it as
#    the Worker secret CONTRACT_SEAL_PEM. Running again replaces it for new
#    contracts; sealed ones keep verifying with the certificate inside them.
set -euo pipefail
[[ $# -eq 2 && -f $1 && -f $2 ]] || { echo "Usage: $0 <signature.png> <company-seal.png>" >&2; exit 1; }
signature="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
company_seal="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
cd "$(dirname "$0")/.."
umask 077
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT

bucket=talentos-approved-resume-pdfs # the RESUME_PDF_STAGING binding in wrangler.toml
for pair in "signature.png=$signature" "seal.png=$company_seal"; do
  npx wrangler r2 object put "$bucket/contract-assets/${pair%%=*}" \
    --file="${pair#*=}" --content-type=image/png --remote
done

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 3650 \
  -subj "/O=Skarion/CN=Skarion Contract Seal" \
  -addext "basicConstraints=critical,CA:FALSE" \
  -addext "keyUsage=critical,digitalSignature,nonRepudiation" \
  -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null

cat "$dir/key.pem" "$dir/cert.pem" | npx wrangler secret put CONTRACT_SEAL_PEM

# The certificate is public: keep it to check copies or to trust it in Acrobat.
cp "$dir/cert.pem" "$HOME/skarion-contract-seal.cer"
chmod 644 "$HOME/skarion-contract-seal.cer"
echo "Done. Public certificate saved to $HOME/skarion-contract-seal.cer"
openssl x509 -in "$dir/cert.pem" -noout -fingerprint -sha256

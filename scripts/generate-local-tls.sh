#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_dir=$(CDPATH= cd -- "$script_dir/.." && pwd)
output_dir="$repo_dir/infra/tls/.generated"

umask 077
mkdir -p "$output_dir"

openssl req -x509 -newkey rsa:4096 -sha256 -nodes \
  -keyout "$output_dir/zombio-local-ca-key.pem" \
  -out "$output_dir/zombio-local-ca.pem" \
  -days 825 \
  -subj "/CN=ZombIO Local Development CA"

openssl req -newkey rsa:2048 -sha256 -nodes \
  -keyout "$output_dir/server-key.pem" \
  -out "$output_dir/server.csr" \
  -subj "/CN=zombio.test"

printf '%s\n' \
  'authorityKeyIdentifier=keyid,issuer' \
  'basicConstraints=CA:FALSE' \
  'keyUsage=digitalSignature,keyEncipherment' \
  'extendedKeyUsage=serverAuth' \
  'subjectAltName=DNS:zombio.test,DNS:api.zombio.test,DNS:admin.zombio.test,DNS:localhost,IP:127.0.0.1' \
  > "$output_dir/server.ext"

openssl x509 -req -sha256 \
  -in "$output_dir/server.csr" \
  -CA "$output_dir/zombio-local-ca.pem" \
  -CAkey "$output_dir/zombio-local-ca-key.pem" \
  -CAcreateserial \
  -out "$output_dir/server.pem" \
  -days 825 \
  -extfile "$output_dir/server.ext"

rm -f "$output_dir/server.csr" "$output_dir/server.ext" "$output_dir/zombio-local-ca.srl"
printf 'Generated local TLS material in %s\n' "$output_dir"

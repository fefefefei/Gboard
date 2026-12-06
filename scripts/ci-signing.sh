#!/bin/bash
set -Eeuo pipefail

[[ "${GITHUB_ACTIONS:-}" == true && -n "${RUNNER_TEMP:-}" && -n "${GITHUB_ENV:-}" ]] || {
    printf 'Run ci-signing.sh only on the disposable GitHub Actions runner.\n' >&2
    exit 1
}

signing_dir="$RUNNER_TEMP/gboard-ci-signing"
keychain="$RUNNER_TEMP/gboard-ci.keychain-db"

cleanup() {
    local line path keychains=()
    if [[ -f "$signing_dir/keychains" ]]; then
        while IFS= read -r line; do
            path="${line#*\"}"
            path="${path%\"*}"
            keychains+=("$path")
        done < "$signing_dir/keychains"
        security list-keychains -d user -s "${keychains[@]}"
    fi
    if [[ -f "$signing_dir/cert.pem" ]]; then
        sudo security remove-trusted-cert -d "$signing_dir/cert.pem" || true
    fi
    if [[ -f "$keychain" ]]; then security delete-keychain "$keychain"; fi
    rm -rf "$signing_dir"
}

case "${1:-}" in
    setup)
        umask 077
        mkdir "$signing_dir"
        security list-keychains -d user > "$signing_dir/keychains"
        password=$(/usr/bin/openssl rand -hex 24)
        cat > "$signing_dir/openssl.cnf" <<'EOF'
[req]
distinguished_name = subject
x509_extensions = extensions
prompt = no
[subject]
CN = Gboard CI
[extensions]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF
        /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
            -config "$signing_dir/openssl.cnf" -keyout "$signing_dir/key.pem" -out "$signing_dir/cert.pem"
        /usr/bin/openssl pkcs12 -export -inkey "$signing_dir/key.pem" -in "$signing_dir/cert.pem" \
            -out "$signing_dir/identity.p12" -passout "pass:$password" \
            -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
        security create-keychain -p "$password" "$keychain"
        security set-keychain-settings -lut 21600 "$keychain"
        security unlock-keychain -p "$password" "$keychain"
        security import "$signing_dir/identity.p12" -k "$keychain" -P "$password" -T /usr/bin/codesign -T /usr/bin/security
        security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
        security list-keychains -d user -s "$keychain"
        sudo security add-trusted-cert -d -r trustRoot -p codeSign -k "$keychain" "$signing_dir/cert.pem"
        security find-identity -v -p codesigning "$keychain"
        printf 'GBOARD_SIGNING_IDENTITY=Gboard CI\n' >> "$GITHUB_ENV"
        ;;
    cleanup) cleanup ;;
    *) printf 'Usage: bash scripts/ci-signing.sh setup|cleanup\n' >&2; exit 1 ;;
esac

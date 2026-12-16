#!/bin/bash
set -Eeuo pipefail

usage() {
    printf 'Usage: bash scripts/ci-signing.sh <setup|cleanup>\n' >&2
    return 1
}

require_env() {
    local name="$1"
    if [[ -z "${!name:-}" ]]; then
        printf 'Missing required environment variable: %s\n' "$name" >&2
        return 1
    fi
}

setup_signing() {
    local signing_identity signing_dir cert_path keychain_path pem_path keychain_password
    local line existing_keychains=() identities

    require_env GBOARD_SIGNING_CERT_P12
    require_env GBOARD_SIGNING_CERT_PASSWORD

    signing_identity="${GBOARD_SIGNING_IDENTITY:-Gboard}"
    signing_dir="${GBOARD_SIGNING_DIR:-${RUNNER_TEMP:-/tmp}/gboard-signing}"
    cert_path="$signing_dir/signing-cert.p12"
    keychain_path="$signing_dir/gboard-release.keychain-db"
    pem_path="$signing_dir/signing-cert.pem"

    umask 077
    mkdir -p "$signing_dir"
    trap 'rm -f "${cert_path:-}"' RETURN

    printf '%s' "$GBOARD_SIGNING_CERT_P12" | tr -d '[:space:]' | /usr/bin/base64 --decode > "$cert_path"
    if [[ ! -s "$cert_path" ]]; then
        printf 'Decoded signing certificate is empty.\n' >&2
        return 1
    fi

    if [[ -f "$keychain_path" ]]; then
        /usr/bin/security delete-keychain "$keychain_path" 2>/dev/null || rm -f "$keychain_path"
    fi
    keychain_password=$(/usr/bin/openssl rand -base64 32)
    /usr/bin/security create-keychain -p "$keychain_password" "$keychain_path"
    /usr/bin/security set-keychain-settings -lut 21600 "$keychain_path"
    /usr/bin/security unlock-keychain -p "$keychain_password" "$keychain_path"

    /usr/bin/security import "$cert_path" \
        -P "$GBOARD_SIGNING_CERT_PASSWORD" \
        -f pkcs12 \
        -k "$keychain_path" \
        -T /usr/bin/codesign \
        -T /usr/bin/security
    rm -f "$cert_path"

    /usr/bin/security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain_path" >/dev/null

    while IFS= read -r line; do
        line="${line#"${line%%[![:space:]]*}"}"
        line="${line%"${line##*[![:space:]]}"}"
        line="${line#\"}"
        line="${line%\"}"
        if [[ -n "$line" && "$line" != "$keychain_path" ]]; then
            existing_keychains+=("$line")
        fi
    done < <(/usr/bin/security list-keychains -d user)
    /usr/bin/security list-keychains -d user -s "$keychain_path" ${existing_keychains[@]+"${existing_keychains[@]}"}

    /usr/bin/security find-certificate -c "$signing_identity" -p "$keychain_path" > "$pem_path"
    if [[ ! -s "$pem_path" ]]; then
        printf 'Certificate %s was not found in imported keychain.\n' "$signing_identity" >&2
        return 1
    fi

    sudo /usr/bin/security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "$pem_path"

    identities=$(/usr/bin/security find-identity -v -p codesigning "$keychain_path")
    if ! printf '%s\n' "$identities" | /usr/bin/grep -Fq "\"$signing_identity\""; then
        printf 'Valid codesigning identity %s was not found:\n%s\n' "$signing_identity" "$identities" >&2
        return 1
    fi

    if [[ -n "${GITHUB_ENV:-}" ]]; then
        printf 'GBOARD_KEYCHAIN=%s\nGBOARD_SIGNING_DIR=%s\n' "$keychain_path" "$signing_dir" >> "$GITHUB_ENV"
    fi
    printf 'Configured ephemeral signing keychain for %s\n' "$signing_identity"
}

cleanup_signing() {
    local signing_identity signing_dir keychain_path pem_path
    signing_identity="${GBOARD_SIGNING_IDENTITY:-Gboard}"
    signing_dir="${GBOARD_SIGNING_DIR:-${RUNNER_TEMP:-/tmp}/gboard-signing}"
    keychain_path="$signing_dir/gboard-release.keychain-db"
    pem_path="$signing_dir/signing-cert.pem"

    if [[ -f "$pem_path" ]]; then
        sudo /usr/bin/security remove-trusted-cert -d "$pem_path" 2>/dev/null || true
        sudo /usr/bin/security delete-certificate -c "$signing_identity" /Library/Keychains/System.keychain 2>/dev/null || true
    fi
    if [[ -f "$keychain_path" ]]; then
        /usr/bin/security delete-keychain "$keychain_path" 2>/dev/null || true
    fi
    rm -rf "$signing_dir"
}

main() {
    if (( $# != 1 )); then
        usage
    fi
    case "$1" in
        setup) setup_signing ;;
        cleanup) cleanup_signing ;;
        *) usage ;;
    esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi

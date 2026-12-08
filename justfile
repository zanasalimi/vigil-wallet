set shell := ["bash", "-euo", "pipefail", "-c"]
# A bare "bash" on Windows can resolve to the WSL launcher in System32.
set windows-shell := ["C:/Program Files/Git/bin/bash.exe", "-euo", "pipefail", "-c"]

# Cargo rejects a workspace with no members, so Rust steps run only once a crate exists.
rust := `if ls crates/*/Cargo.toml >/dev/null 2>&1; then echo yes; else echo no; fi`

# Formatters and linters see only files Git would track, so local-only files stay out.
files := "git ls-files -z --cached --others --exclude-standard"
js := "git ls-files -z --cached --others --exclude-standard -- '*.js' '*.mjs' '*.cjs' '*.ts' '*.tsx' '*.mts' '*.cts'"

# Everything CI runs.
check: lint test audit

# JavaScript bindings for the Rust core, generated from a build without the signer surface.
bindings:
    pnpm --filter @vigil/core-ffi run bindings

# Builds the API image and starts the backend, returning once every service is healthy.
# Needs a .env made from .env.example.
dev:
    docker compose up --build --detach --wait

fmt:
    {{ files }} | xargs -0 -r -n 200 pnpm exec prettier --write --ignore-unknown
    if [ "{{ rust }}" = yes ]; then cargo fmt --all; fi

lint: bindings
    {{ files }} | xargs -0 -r -n 200 pnpm exec prettier --check --ignore-unknown
    {{ js }} | xargs -0 -r -n 200 pnpm exec eslint
    pnpm -r --if-present run typecheck
    pnpm --filter @vigil/mobile run check:theme
    if [ "{{ rust }}" = yes ]; then cargo fmt --all --check; else echo "No Rust crates; skipping rustfmt."; fi
    if [ "{{ rust }}" = yes ]; then cargo clippy --workspace --all-targets --all-features --locked -- -D warnings; else echo "No Rust crates; skipping clippy."; fi

test: bindings
    pnpm -r --if-present run test
    node --test fixtures/attacks/validate.test.mjs
    if [ "{{ rust }}" = yes ]; then cargo test --workspace --all-features --locked; else echo "No Rust crates; skipping cargo test."; fi

audit:
    pnpm audit --audit-level high
    if [ "{{ rust }}" = yes ]; then cargo deny --locked check; else echo "No Rust crates; skipping cargo deny."; fi
    if [ "{{ rust }}" = yes ]; then cargo audit; else echo "No Rust crates; skipping cargo audit."; fi

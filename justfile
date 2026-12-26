set shell := ["bash", "-euo", "pipefail", "-c"]
# A bare "bash" on Windows can resolve to the WSL launcher in System32.
set windows-shell := ["C:/Program Files/Git/bin/bash.exe", "-euo", "pipefail", "-c"]

# Cargo rejects a workspace with no members, so Rust steps run only once a crate exists.
rust := `if ls crates/*/Cargo.toml >/dev/null 2>&1; then echo yes; else echo no; fi`

# Formatters and linters see only files Git would track, so local-only files stay out.
files := "git ls-files -z --cached --others --exclude-standard"
js := "git ls-files -z --cached --others --exclude-standard -- '*.js' '*.mjs' '*.cjs' '*.ts' '*.tsx' '*.mts' '*.cts'"

# Everything CI runs.
check: lint test contracts release-gate sqlx-check audit

# JavaScript bindings for the Rust core, generated from a build without the signer surface.
bindings:
    pnpm --filter @vigil/core-ffi run bindings

# Builds the API image and starts the backend, returning once every service is healthy.
# Needs a .env made from .env.example.
dev:
    docker compose up --build --detach --wait

# Rewrites the committed query data in .sqlx from the schema the migrations produce.
sqlx-prepare:
    bash docker/sqlx/with-database.sh cargo sqlx prepare --workspace -- --all-targets --all-features

# Fails when .sqlx is out of date, so CI can build the API without a database.
sqlx-check:
    bash docker/sqlx/with-database.sh cargo sqlx prepare --workspace --check -- --all-targets --all-features

# A release build must not pin the committed development server key. Runs the signer build
# without development features, then scans the release configuration and every generated
# binding and native library that exists for the key's id and public key bytes.
release-gate:
    cargo test --locked -p vigil-core-ffi --features signer --test release_build
    cargo test --locked -p vigil-core --test signed_response
    pnpm --filter @vigil/core-ffi exec node scripts/release-gate.mts src/generated cpp/generated $(ls -d android/src/main/jniLibs ios 2>/dev/null)

# Creates the four pad vaults on Base Sepolia and hands them to the burn address. Needs
# VIGIL_PADS_KEY_FILE (the deployer key, outside the repository, funded with test ETH) and
# VIGIL_PADS_RPC_URL (an https Base Sepolia endpoint). Safe to run again.
pads-deploy:
    cargo run --locked --release -p vigil-pads

fmt:
    {{ files }} | xargs -0 -r -n 50 pnpm exec prettier --write --ignore-unknown
    if [ "{{ rust }}" = yes ]; then cargo fmt --all; fi

lint: bindings
    {{ files }} | xargs -0 -r -n 50 pnpm exec prettier --check --ignore-unknown
    {{ js }} | xargs -0 -r -n 50 pnpm exec eslint
    pnpm -r --if-present run typecheck
    pnpm --filter @vigil/mobile run check:theme
    pnpm --filter @vigil/mobile run check:native-copy
    if [ "{{ rust }}" = yes ]; then cargo fmt --all --check; else echo "No Rust crates; skipping rustfmt."; fi
    if [ "{{ rust }}" = yes ]; then cargo clippy --workspace --all-targets --all-features --locked -- -D warnings; else echo "No Rust crates; skipping clippy."; fi

test: bindings
    pnpm -r --if-present run test
    node --test fixtures/attacks/validate.test.mjs
    if [ "{{ rust }}" = yes ]; then cargo test --workspace --all-features --locked; else echo "No Rust crates; skipping cargo test."; fi
    # `--all-features` turns on `dev-key`, so only a build without it shows that the server
    # refuses the development key.
    if [ "{{ rust }}" = yes ]; then cargo test --locked -p vigil-api --lib signing::; fi

# Builds the canceller, checks the build against the bytecode lock the core embeds, and runs the
# vault tests: the Safe, the Delay and the factories at their pinned addresses, driven with the
# calldata the core produces. The core's verifier then checks what those contracts returned, and
# the Safe contracts are rebuilt from the vendored source with solc 0.7.6 and compared with the
# code on chain.
# Skipped on a machine without Foundry; in CI a missing Foundry is a failure, so the check can
# never pass without building and testing the contracts.
contracts:
    if command -v forge >/dev/null 2>&1; then \
        (cd contracts && forge build && node scripts/lock.mjs && node scripts/safe-rebuild.mjs && rm -rf out/snapshots && forge test) && \
        if [ "{{ rust }}" = yes ]; then VIGIL_FORK_SNAPSHOTS="$PWD/contracts/out/snapshots" cargo test -p vigil-core --test vault_fork_verify --locked -- --include-ignored; fi; \
    elif [ -n "${CI:-}" ]; then echo "Foundry is required in CI to build and test the contracts." >&2; exit 1; \
    else echo "Foundry not found; skipping contracts."; fi

# Rewrites the calldata the vault tests replay, from the core that produces it.
fork-fixtures:
    VIGIL_WRITE_FORK_FIXTURES=1 cargo test -p vigil-core --test vault_fork_fixtures --locked

# Compares the committed runtime code of the pinned contracts with the chains, as the Delay and
# Safe tests assume it. Needs the network, so it is never part of `check`.
pinned-code-check:
    node contracts/scripts/pinned-code.mjs --check https://sepolia.base.org https://mainnet.base.org

# Maestro flows against an emulator that is already running with the app installed.
# See apps/mobile/e2e/README.md for the build, the test dapp and the environment they need.
e2e *args='apps/mobile/e2e':
    maestro test {{ args }}

# Simulation latency over recorded state: p50 and p95 for a transfer, an approval, a permit
# and a swap-like call, as one run and as the eight runs of an API request.
bench-simulation:
    cargo bench --locked -p vigil-simulator --bench latency

# Time from a flagged contract to the wake reaching the push service, in virtual time, with the
# production watcher configuration. Needs no containers.
bench-alerts:
    cargo test --locked -p vigil-api --test alert_latency -- --nocapture --test-threads=1

# Line coverage of the crates the testing rules hold above 80%. Needs cargo-llvm-cov.
coverage:
    cargo llvm-cov --locked --all-features -p vigil-core -p vigil-simulator -p vigil-risk --summary-only

# Mutation testing of the crates that decide what the user is told. Slow: run it on its own.
# Pass a crate to narrow it, for example `just mutants -p vigil-risk`.
mutants *crates='-p vigil-core -p vigil-simulator -p vigil-risk':
    cargo mutants {{ crates }} --jobs 2 -- --locked

# Stryker on the signing-adjacent and formatting logic of the app. Slow: run it on its own.
mutation:
    pnpm --filter @vigil/mobile run mutation

audit:
    pnpm audit --audit-level high
    # crypto-bigint 0.5 comes with k256 0.13 through revm. It must never reach the device
    # crates. cargo tree fails when the package is absent, which is the passing case.
    if [ "{{ rust }}" = yes ] && cargo tree --locked -p vigil-core -p vigil-core-ffi --all-features -e normal --target all -i crypto-bigint@0.5.5 2>/dev/null | grep -q crypto-bigint; then echo "crypto-bigint 0.5 is reachable from vigil-core or vigil-core-ffi" >&2; exit 1; fi
    if [ "{{ rust }}" = yes ]; then cargo deny --locked check; else echo "No Rust crates; skipping cargo deny."; fi
    # One ignore list in three files, which the tools cannot share.
    ids() { grep -oE '"RUSTSEC-[0-9]{4}-[0-9]{4}"' "$1" | sort; }; diff <(ids deny.toml) <(ids .cargo/audit.toml); diff <(ids deny.toml) <(ids fuzz/.cargo/audit.toml)
    if [ "{{ rust }}" = yes ]; then cargo audit; (cd fuzz && cargo audit); else echo "No Rust crates; skipping cargo audit."; fi

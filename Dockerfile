# syntax=docker/dockerfile:1

FROM rust:1.100.1-slim-bookworm@sha256:e7e97f5b70b6b2ddad4aa07a235d2cf56863618ea254483aebf9e93fbac6f3bc AS chef
# rust-toolchain.toml also lists the Android targets; the server image needs only the host one.
ENV RUSTUP_TOOLCHAIN=1.100.1 \
    SQLX_OFFLINE=true
RUN cargo install cargo-chef --version 0.1.78 --locked
WORKDIR /build

FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS builder
COPY --from=planner /build/recipe.json recipe.json
# Dependencies build in their own layer, so source changes do not rebuild them.
# Empty for a deployed server. `dev-key` builds one for local development that accepts the
# public development signing key.
ARG VIGIL_API_FEATURES=""
RUN cargo chef cook --release --locked --package vigil-api --recipe-path recipe.json
COPY . .
RUN cargo build --release --locked --package vigil-api --bin vigil-api --features "$VIGIL_API_FEATURES"

FROM gcr.io/distroless/cc-debian12:nonroot@sha256:9dac0a79194e45a7da0158a9c6da57b217585af0786db3845d1f0ec1a0dd182f
COPY --from=builder /build/target/release/vigil-api /usr/local/bin/vigil-api
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/vigil-api"]
CMD ["serve"]

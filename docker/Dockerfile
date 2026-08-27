FROM docker.io/trycua/xfce-cua@sha256:274eb636f5cf3fc58f705916ee72b7a701270b3877369d08533a385c5325be9b

LABEL com.localfleet.image="mvp"

# The base image's desktop user is `cua`; installs need root, then we restore it.
USER root
RUN DEBIAN_FRONTEND=noninteractive apt-get update \
    && apt-get install -y --no-install-recommends mousepad micro git curl jq \
    && rm -rf /var/lib/apt/lists/*

# Shared host volume is bind-mounted here; owned by the desktop user.
RUN install -d -o cua -g cua -m 0755 /workspace

USER cua

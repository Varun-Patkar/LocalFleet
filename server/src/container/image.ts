// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
//
// Locally-built XFCE desktop image extending the pinned trycua/xfce-cua base.
// The pinned digest is the official multi-architecture Cua XFCE manifest.
export const IMAGE_TAG = "localfleet/xfce-desktop:mvp";
export const BASE_IMAGE =
  "docker.io/trycua/xfce-cua@sha256:274eb636f5cf3fc58f705916ee72b7a701270b3877369d08533a385c5325be9b";

/** Args for `docker <args>` that build the desktop image from docker/Dockerfile. */
export function buildArgs(): string[] {
  return ["build", "-t", IMAGE_TAG, "-f", "docker/Dockerfile", "."];
}

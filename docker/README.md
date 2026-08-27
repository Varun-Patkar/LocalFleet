# LocalFleet desktop image

Build the full XFCE desktop image from the repo root with `docker build -t localfleet/xfce-desktop:mvp -f docker/Dockerfile .`; it extends the pinned `trycua/xfce-cua` base, installs an editor and common CLI tools (`mousepad`, `micro`, `git`, `curl`, `jq`), and creates the `/workspace` mountpoint owned by the desktop user for the shared fleet volume.

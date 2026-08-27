import { test, expect } from "vitest";
import { IMAGE_TAG, BASE_IMAGE, buildArgs } from "./image.ts";
test("image constants and build args", () => {
  expect(IMAGE_TAG).toBe("localfleet/xfce-desktop:mvp");
  expect(BASE_IMAGE.startsWith("docker.io/trycua/xfce-cua")).toBe(true);
  expect(buildArgs()).toContain("build");
});

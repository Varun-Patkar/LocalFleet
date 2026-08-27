import { test, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PermissionCard } from "./PermissionCard.tsx";

test("Allow calls onDecide with allow", () => {
  const onDecide = vi.fn();
  render(<PermissionCard req={{ requestId: "r1", requestType: "permission", tool: "Bash", summary: "rm -rf" } as any} onDecide={onDecide} />);
  fireEvent.click(screen.getByText("Allow"));
  expect(onDecide).toHaveBeenCalledWith("r1", { behavior: "allow" });
});

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { flow, mount } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";

async function editFlow(inputs: commands.FlowInputDefinition[]) {
  let current = { ...flow, inputs };
  vi.mocked(commands.listFlows).mockImplementation(async () => [structuredClone(current)]);
  vi.mocked(commands.saveFlow).mockImplementation(async (draft) => {
    current = { ...draft, revision: draft.revision + 1 };
    return structuredClone(current);
  });
  mount();
  fireEvent.click(await screen.findByText("Release"));
}

function run() {
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
}

async function saveAndOpenRun() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toBeEnabled());
  run();
}

it.each(["remove", "rename", "make public", "change type"])("drops cancelled secret values after editing the same input (%s)", async (edit) => {
  await editFlow([{ name: "deployment", type: "string", required: false, secret: true }]);
  run();
  const marker = "private-deployment-value";
  fireEvent.change(screen.getByLabelText("deployment", { exact: true }), { target: { value: marker } });
  expect(screen.getByLabelText("Input preview (masked)")).not.toHaveTextContent(marker);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toHaveFocus());
  if (edit === "remove") fireEvent.click(screen.getByRole("button", { name: "Remove input" }));
  if (edit === "rename") fireEvent.change(screen.getByLabelText("Input name"), { target: { value: "region" } });
  if (edit === "make public") fireEvent.change(screen.getByLabelText("Secret"), { target: { value: "false" } });
  if (edit === "change type") fireEvent.change(screen.getByLabelText("Type"), { target: { value: "number" } });
  await saveAndOpenRun();
  expect(screen.getByLabelText("Input preview (masked)")).not.toHaveTextContent(marker);
  expect(screen.getByLabelText("Run inputs (JSON object)")).toHaveValue("{}");
  run();
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ inputs: {}, secretInputNames: [] }), 4));
});

it("uses the current default and keeps only unrelated manual inputs and flags", async () => {
  await editFlow([{ name: "version", type: "number", required: true, secret: false, default: 5 }]);
  run();
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: '{"version":5,"extra":"extra-value"}' } });
  fireEvent.change(screen.getByLabelText("Secret input names (comma separated)"), { target: { value: "version, extra" } });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toHaveFocus());
  fireEvent.change(screen.getByLabelText("Default (optional)"), { target: { value: "8" } });
  await saveAndOpenRun();
  expect(screen.getByLabelText("version", { exact: true })).toHaveValue(8);
  expect(screen.getByLabelText("Input preview (masked)")).not.toHaveTextContent("extra-value");
  run();
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({
    inputs: { version: 8, extra: "extra-value" }, secretInputNames: ["extra"],
  }), 4));
});

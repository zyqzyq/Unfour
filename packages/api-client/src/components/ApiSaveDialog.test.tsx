// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@unfour/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiSaveDialog } from "./ApiSaveDialog";

afterEach(cleanup);

function renderDialog(overrides: Partial<Parameters<typeof ApiSaveDialog>[0]> = {}) {
  const onSave = vi.fn();
  const onCancel = vi.fn();
  render(
    <I18nProvider initialLocale="en">
      <ApiSaveDialog
        collections={[]}
        defaultCollectionId={null}
        defaultName=""
        defaultParentFolderId={null}
        folders={[]}
        onCancel={onCancel}
        onSave={onSave}
        open
        savedRequests={[]}
        saving={false}
        {...overrides}
      />
    </I18nProvider>,
  );
  return { onCancel, onSave };
}

describe("ApiSaveDialog", () => {
  it("pins the first real destination even when collections arrive after the dialog opens", () => {
    const first = { workspaceId: "w", createdAt: "", updatedAt: "", description: null, id: "a", name: "First", sortOrder: 0 };
    const other = { ...first, id: "b", name: "Other" };
    const onSave = vi.fn();
    const dialog = (collections: typeof first[]) => (
      <I18nProvider initialLocale="en">
        <ApiSaveDialog collections={collections} defaultCollectionId={null} defaultParentFolderId={null}
          defaultName="Health" folders={[]} savedRequests={[]} onSave={onSave} onCancel={vi.fn()} open saving={false} />
      </I18nProvider>
    );
    const page = render(dialog([]));
    page.rerender(dialog([first]));
    expect(screen.getByText("First").closest("[role=treeitem]")).toHaveAttribute("aria-selected", "true");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Auth" } });
    page.rerender(dialog([other]));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText(/selected location is unavailable/)).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("requires a new selection instead of silently substituting another location", () => {
    const { onSave } = renderDialog({
      defaultName: "Health", defaultCollectionId: "removed",
      collections: [{ workspaceId: "w", createdAt: "", updatedAt: "", description: null, id: "b", name: "Other", sortOrder: 0 }],
    });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText(/selected location is unavailable/)).toBeVisible();
    fireEvent.click(screen.getByText("Other"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ collectionId: "b" }));
  });

  it("honors an explicit save destination even when another collection is ordered first", () => {
    const collection = { workspaceId: "w", createdAt: "", updatedAt: "", description: null };
    const { onSave } = renderDialog({
      defaultName: "Health check", defaultCollectionId: "a",
      collections: [
        { ...collection, id: "z", name: "Zebra", sortOrder: 0 },
        { ...collection, id: "a", name: "Alpha", sortOrder: 1 },
      ],
    });
    expect(screen.getAllByRole("treeitem").map((row) => row.dataset.treeId)).toEqual(["pick:z:root", "pick:a:root"]);
    expect(screen.getByText("Alpha").closest("[role=treeitem]")?.getAttribute("aria-selected")).toBe("true");
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    expect(onSave).toHaveBeenCalledWith({ name: "Health check", collectionId: "a", parentFolderId: null });
  });

  it("submits the entered name with Enter", () => {
    const { onSave } = renderDialog({ defaultName: "Health check" });

    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      collectionId: null,
      name: "Health check",
      parentFolderId: null,
    });
  });

  it("keeps existing disabled and duplicate validation on submit", () => {
    const { onSave } = renderDialog({ defaultName: "   " });
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows a save failure inside the dialog and keeps the entered name", () => {
    renderDialog({
      defaultName: "Create user",
      error: "Workspace storage is full",
    });

    expect(screen.getByRole("dialog")).toHaveTextContent("Workspace storage is full");
    expect(screen.getByDisplayValue("Create user")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("blocks submit and cancel while pending without dropping the entered values", () => {
    const { onCancel, onSave } = renderDialog({
      defaultName: "Create user",
      error: "Workspace storage is full",
      saving: true,
    });

    expect(screen.getByDisplayValue("Create user")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Workspace storage is full");
    expect(screen.getByRole("button", { name: "Saving" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    fireEvent.submit(screen.getByRole("button", { name: "Saving" }).closest("form")!);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});

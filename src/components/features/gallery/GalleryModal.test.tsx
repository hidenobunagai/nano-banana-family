import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { GalleryModal } from "./GalleryModal";
import * as storage from "@/utils/galleryStorage";

const galleryItem = {
  id: "art-1",
  createdAt: Date.now(),
  mode: "freestyle" as const,
  prompt: "海賊風のポスター",
  imageBase64: "QUJD",
  mimeType: "image/png",
};

function renderWithToast(ui: React.ReactElement) {
  return render(<ToastProvider>{ui}</ToastProvider>);
}

describe("GalleryModal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders empty state when no items in gallery", async () => {
    vi.spyOn(storage, "loadFromGallery").mockResolvedValue([]);

    await act(async () => {
      render(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    });

    expect(await screen.findByText("まだ保存された画像がありません")).toBeInTheDocument();
  });

  it("renders gallery items and allows viewing detail", async () => {
    vi.spyOn(storage, "loadFromGallery").mockResolvedValue([
      {
        id: "art-1",
        createdAt: Date.now(),
        mode: "freestyle",
        prompt: "海賊風のポスター",
        imageBase64: "QUJD",
        mimeType: "image/png",
      },
    ]);

    await act(async () => {
      render(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    });

    expect(await screen.findByText("自由生成")).toBeInTheDocument();
    expect(screen.getByText("作品ギャラリー (1件)")).toBeInTheDocument();

    // Click item to view detail
    await act(async () => {
      fireEvent.click(screen.getByAltText("海賊風のポスター"));
    });
    expect(screen.getByRole("link", { name: "ダウンロード" })).toBeInTheDocument();
  });

  it("renders every tile as a button with an accessible name", async () => {
    vi.spyOn(storage, "loadFromGallery").mockResolvedValue([galleryItem]);

    await act(async () => {
      renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    });

    const tile = await screen.findByRole("button", { name: /自由生成の画像を表示/ });
    expect(tile).toHaveAttribute("type", "button");
    // The delete action must not be nested inside the tile button.
    expect(tile.querySelector("button")).toBeNull();
  });

  it("locks the body scroll while open and restores it with the focus on close", async () => {
    vi.spyOn(storage, "loadFromGallery").mockResolvedValue([]);
    const opener = document.createElement("button");
    opener.textContent = "ギャラリー";
    document.body.appendChild(opener);
    opener.focus();

    const { rerender } = render(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.body.style.overflow).toBe("hidden");

    rerender(<GalleryModal isOpen={false} onClose={vi.fn()} />);

    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("renders the gallery in pages and loads the next page on demand", async () => {
    const items = Array.from({ length: 15 }, (_, index) => ({
      id: `art-${index}`,
      createdAt: Date.now() - index,
      mode: "freestyle" as const,
      prompt: `作品 ${index}`,
      imageBase64: "QUJD",
      mimeType: "image/png",
    }));
    vi.spyOn(storage, "loadFromGallery").mockResolvedValue(items);

    await act(async () => {
      renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    });

    expect(await screen.findByText("作品ギャラリー (15件)")).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(12);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /もっと見る/ }));
    });

    expect(screen.getAllByRole("img")).toHaveLength(15);
    expect(screen.queryByRole("button", { name: /もっと見る/ })).not.toBeInTheDocument();
  });

  it("calls onClose on close button click", async () => {
    const handleClose = vi.fn();
    vi.spyOn(storage, "loadFromGallery").mockResolvedValue([]);

    await act(async () => {
      render(<GalleryModal isOpen={true} onClose={handleClose} />);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    });
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it("reports a failed load instead of staying on the loading state", async () => {
    vi.spyOn(storage, "loadFromGallery").mockRejectedValue(
      new DOMException("UnknownError", "UnknownError"),
    );

    await act(async () => {
      renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    });

    expect(await screen.findByText("ギャラリーを読み込めませんでした")).toBeInTheDocument();
    expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument();
    expect(screen.getByText("まだ保存された画像がありません")).toBeInTheDocument();
  });

  it("removes an item on a successful delete without reloading the gallery", async () => {
    const loadSpy = vi.spyOn(storage, "loadFromGallery").mockResolvedValue([galleryItem]);
    vi.spyOn(storage, "deleteFromGallery").mockResolvedValue(true);

    await act(async () => {
      renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
    });
    expect(await screen.findByText("自由生成")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "削除" }));
    });

    expect(await screen.findByText("ギャラリーから削除しました")).toBeInTheDocument();
    expect(screen.queryByText("自由生成")).not.toBeInTheDocument();
    // Showing a toast must not re-run the load effect: that would steal focus back
    // to the close button and re-read the store after every toast.
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  describe("delete failure", () => {
    it("reports a rejected delete and keeps the item", async () => {
      vi.spyOn(storage, "loadFromGallery").mockResolvedValue([galleryItem]);
      vi.spyOn(storage, "deleteFromGallery").mockRejectedValue(
        new DOMException("UnknownError", "UnknownError"),
      );

      await act(async () => {
        renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
      });
      expect(await screen.findByText("自由生成")).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "削除" }));
      });

      expect(await screen.findByText("削除できませんでした")).toBeInTheDocument();
      expect(screen.getByText("自由生成")).toBeInTheDocument();
      expect(screen.queryByText("ギャラリーから削除しました")).not.toBeInTheDocument();
    });

    it("reports a false delete result and keeps the item", async () => {
      vi.spyOn(storage, "loadFromGallery").mockResolvedValue([galleryItem]);
      vi.spyOn(storage, "deleteFromGallery").mockResolvedValue(false);

      await act(async () => {
        renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
      });
      expect(await screen.findByText("自由生成")).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "削除" }));
      });

      expect(await screen.findByText("削除できませんでした")).toBeInTheDocument();
      expect(screen.getByText("自由生成")).toBeInTheDocument();
    });
  });

  describe("mode filter", () => {
    const mixedItems = [
      galleryItem,
      {
        id: "art-2",
        createdAt: Date.now() - 1000,
        mode: "icon" as const,
        prompt: "連絡先アイコン",
        imageBase64: "QUJD",
        mimeType: "image/png",
      },
      {
        id: "art-3",
        createdAt: Date.now() - 2000,
        mode: "story" as const,
        prompt: "家族の絵本",
        imageBase64: "QUJD",
        mimeType: "image/png",
      },
    ];

    it("filters the tiles by mode and shows the per-mode counts", async () => {
      vi.spyOn(storage, "loadFromGallery").mockResolvedValue(mixedItems);

      await act(async () => {
        renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
      });

      expect(await screen.findByText("作品ギャラリー (3件)")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "すべて (3件)" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getAllByRole("img")).toHaveLength(3);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "アイコン (1件)" }));
      });

      expect(screen.getByRole("button", { name: "アイコン (1件)" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getAllByRole("img")).toHaveLength(1);
      expect(screen.getByAltText("連絡先アイコン")).toBeInTheDocument();
      expect(screen.queryByAltText("海賊風のポスター")).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "すべて (3件)" }));
      });
      expect(screen.getAllByRole("img")).toHaveLength(3);
    });

    it("shows a dedicated empty state when the selected mode has no items", async () => {
      vi.spyOn(storage, "loadFromGallery").mockResolvedValue([galleryItem]);

      await act(async () => {
        renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
      });
      expect(await screen.findByText("自由生成")).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "ストーリー (0件)" }));
      });

      expect(screen.getByText("このモードの作品はまだありません")).toBeInTheDocument();
      expect(screen.queryByText("まだ保存された画像がありません")).not.toBeInTheDocument();
      expect(screen.queryByAltText("海賊風のポスター")).not.toBeInTheDocument();
    });

    it("pages within the filtered items instead of the whole gallery", async () => {
      const items = [
        ...Array.from({ length: 13 }, (_, index) => ({
          id: `story-${index}`,
          createdAt: Date.now() - index,
          mode: "story" as const,
          prompt: `絵本 ${index}`,
          imageBase64: "QUJD",
          mimeType: "image/png",
        })),
        galleryItem,
      ];
      vi.spyOn(storage, "loadFromGallery").mockResolvedValue(items);

      await act(async () => {
        renderWithToast(<GalleryModal isOpen={true} onClose={vi.fn()} />);
      });

      await act(async () => {
        fireEvent.click(await screen.findByRole("button", { name: "ストーリー (13件)" }));
      });

      expect(screen.getAllByRole("img")).toHaveLength(12);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /もっと見る（残り 1件）/ }));
      });
      expect(screen.getAllByRole("img")).toHaveLength(13);
    });
  });
});

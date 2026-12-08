"use client";

import { Button, cn } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  deleteFromGallery,
  galleryItemSrc,
  loadFromGallery,
  type GalleryItem,
} from "@/utils/galleryStorage";
import { Copy, Download, Image as ImageIcon, Trash2, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

interface GalleryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectImage?: (item: GalleryItem) => void;
}

/**
 * Number of tiles rendered at once.
 *
 * Shared items now load their images on demand from the server, but locally
 * stored items still carry whole base64 images, so the pages keep the
 * rendering cost bounded.
 */
const GALLERY_PAGE_SIZE = 12;

type GalleryModeFilter = "all" | GalleryItem["mode"];

const MODE_FILTERS: { value: GalleryModeFilter; label: string }[] = [
  { value: "all", label: "すべて" },
  { value: "freestyle", label: "自由生成" },
  { value: "icon", label: "アイコン" },
  { value: "story", label: "ストーリー" },
];

function modeLabel(mode: GalleryItem["mode"]): string {
  return mode === "freestyle" ? "自由生成" : mode === "icon" ? "アイコン" : "ストーリー";
}

export function GalleryModal({ isOpen, onClose, onSelectImage }: GalleryModalProps) {
  const { error: showError, success: showSuccess } = useToast();
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [modeFilter, setModeFilter] = useState<GalleryModeFilter>("all");
  const [visibleCount, setVisibleCount] = useState(GALLERY_PAGE_SIZE);
  const [selectedItem, setSelectedItem] = useState<GalleryItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [usage, setUsage] = useState<{ total: number; mine: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Remember the opener and lock the background scroll while the dialog is open.
  // Declared before the load effect so the opener is captured before the focus
  // moves into the dialog.
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
      opener?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    let ignore = false;
    if (isOpen) {
      loadFromGallery()
        .then((loaded) => {
          if (!ignore) {
            setItems(loaded);
            setModeFilter("all");
            setVisibleCount(GALLERY_PAGE_SIZE);
            setIsLoading(false);
          }
        })
        .catch(() => {
          // IndexedDB can reject on a failed read; report it and fall back to the
          // empty state instead of leaving the spinner up forever.
          if (!ignore) {
            setItems([]);
            setIsLoading(false);
            showError("ギャラリーを読み込めませんでした");
          }
        });
      closeButtonRef.current?.focus();
    }
    return () => {
      ignore = true;
    };
  }, [isOpen, showError]);

  // Today's generation counts (shared gallery header). Best effort: the
  // gallery itself works without them.
  useEffect(() => {
    if (!isOpen) return;
    let ignore = false;
    fetch("/api/usage")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { total?: number; mine?: number } | null) => {
        if (!ignore && data && typeof data.total === "number") {
          setUsage({ total: data.total, mine: data.mine ?? 0 });
        }
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [isOpen]);

  // Focus trap and Escape handler
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selectedItem) {
          setSelectedItem(null);
        } else {
          onClose();
        }
        return;
      }

      if (e.key !== "Tab") return;
      const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (!focusables || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, selectedItem, onClose]);

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    let success = false;
    try {
      success = await deleteFromGallery(id);
    } catch {
      // A rejected delete is reported the same way as a false result.
    }
    if (!success) {
      showError("削除できませんでした");
      return;
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (selectedItem?.id === id) {
      setSelectedItem(null);
    }
    showSuccess("ギャラリーから削除しました");
  };

  const handleCopy = async (item: GalleryItem) => {
    try {
      const response = await fetch(galleryItemSrc(item));
      const blob = await response.blob();
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      showSuccess("画像をクリップボードにコピーしました！");
    } catch {
      showError("画像のコピーに失敗しました");
    }
  };

  const handleClose = () => {
    setSelectedItem(null);
    onClose();
  };

  const handleModeFilterChange = (filter: GalleryModeFilter) => {
    setModeFilter(filter);
    setVisibleCount(GALLERY_PAGE_SIZE);
  };

  const countForFilter = (filter: GalleryModeFilter): number =>
    filter === "all" ? items.length : items.filter((item) => item.mode === filter).length;

  const filteredItems =
    modeFilter === "all" ? items : items.filter((item) => item.mode === modeFilter);
  const visibleItems = filteredItems.slice(0, visibleCount);
  const remainingCount = filteredItems.length - visibleItems.length;

  if (!isOpen) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="gallery-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[85vh] bg-white rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-[var(--color-neutral-300)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--color-neutral-200)]">
          <div className="flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-[var(--color-primary-600)]" />
            <div>
              <h2
                id="gallery-modal-title"
                className="text-std-20 font-bold text-[var(--color-neutral-900)]"
              >
                作品ギャラリー ({items.length}件)
              </h2>
              {usage && (
                <p className="text-dns-14 text-[var(--color-neutral-500)]">
                  今日の生成: 家族で{usage.total}回（あなた{usage.mine}回）
                </p>
              )}
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={handleClose}
            className="p-2 rounded-full text-[var(--color-neutral-500)] hover:text-[var(--color-neutral-800)] hover:bg-[var(--color-neutral-100)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary-600)]"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {isLoading ? (
            <div className="flex items-center justify-center py-16 text-[var(--color-neutral-500)]">
              読み込み中...
            </div>
          ) : items.length === 0 ? (
            <div className="text-center py-16 space-y-2">
              <p className="text-std-16 text-[var(--color-neutral-700)] font-medium">
                まだ保存された画像がありません
              </p>
              <p className="text-dns-14 text-[var(--color-neutral-500)]">
                画像を生成すると、自動的にこのギャラリーに保存されます。
              </p>
            </div>
          ) : (
            <>
              <div role="group" aria-label="モードで絞り込む" className="mb-5 flex flex-wrap gap-2">
                {MODE_FILTERS.map((filter) => {
                  const isActive = modeFilter === filter.value;
                  return (
                    <button
                      key={filter.value}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => handleModeFilterChange(filter.value)}
                      className={cn(
                        "px-3.5 py-1.5 rounded-full text-dns-14 font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary-600)]",
                        isActive
                          ? "bg-[var(--color-primary-600)] border-[var(--color-primary-600)] text-white"
                          : "bg-white border-[var(--color-neutral-300)] text-[var(--color-neutral-700)] hover:bg-[var(--color-neutral-100)]",
                      )}
                    >
                      {filter.label} ({countForFilter(filter.value)}件)
                    </button>
                  );
                })}
              </div>
              {filteredItems.length === 0 ? (
                <div className="text-center py-16 space-y-2">
                  <p className="text-std-16 text-[var(--color-neutral-700)] font-medium">
                    このモードの作品はまだありません
                  </p>
                  <p className="text-dns-14 text-[var(--color-neutral-500)]">
                    「すべて」を選ぶと、ほかのモードの作品を確認できます。
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                    {visibleItems.map((item) => {
                      const src = galleryItemSrc(item);
                      const itemModeLabel = modeLabel(item.mode);

                      return (
                        <div
                          key={item.id}
                          className="group relative flex flex-col rounded-2xl overflow-hidden border border-[var(--color-neutral-200)] bg-[var(--color-neutral-50)] hover:shadow-[var(--shadow-level-2)] transition-all"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedItem(item)}
                            aria-label={`${itemModeLabel}の画像を表示: ${item.title || item.prompt || "無題の作品"}`}
                            className="relative block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary-600)]"
                          >
                            <div className="relative aspect-square w-full bg-[var(--color-neutral-100)] overflow-hidden">
                              <Image
                                src={src}
                                alt={item.title || item.prompt || "生成画像"}
                                fill
                                className="object-cover transition-transform duration-300 group-hover:scale-105"
                                unoptimized
                                loading="lazy"
                                decoding="async"
                              />
                              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-xs font-semibold bg-black/60 text-white backdrop-blur-xs">
                                {itemModeLabel}
                              </span>
                            </div>
                          </button>

                          <div className="p-2.5 flex items-center justify-between gap-1 bg-white">
                            <span className="text-xs text-[var(--color-neutral-500)] truncate">
                              {new Date(item.createdAt).toLocaleDateString("ja-JP", {
                                month: "short",
                                day: "numeric",
                              })}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleDelete(item.id, e)}
                              className="p-2 rounded-full text-[var(--color-neutral-600)] hover:text-[var(--color-error-dark)] hover:bg-[var(--color-error-light)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-error-dark)]"
                              aria-label="削除"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {remainingCount > 0 && (
                    <div className="mt-6 flex justify-center">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setVisibleCount((count) => count + GALLERY_PAGE_SIZE)}
                      >
                        もっと見る（残り {remainingCount}件）
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {/* Selected Item Preview Modal */}
        {selectedItem && (
          <div
            className="absolute inset-0 z-10 bg-white/95 backdrop-blur-md p-6 flex flex-col justify-between"
            onClick={() => setSelectedItem(null)}
          >
            <div className="flex justify-between items-start">
              <div>
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--color-primary-100)] text-[var(--color-primary-700)] mb-1">
                  {modeLabel(selectedItem.mode)}
                </span>
                <p className="text-dns-14 text-[var(--color-neutral-700)] max-w-lg line-clamp-2">
                  {selectedItem.title || selectedItem.prompt || "無題の作品"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="p-2 rounded-full text-[var(--color-neutral-500)] hover:bg-[var(--color-neutral-100)]"
                aria-label="プレビューを閉じる"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative flex-1 my-4 flex items-center justify-center overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={galleryItemSrc(selectedItem)}
                alt={selectedItem.title || selectedItem.prompt || "プレビュー"}
                className="max-h-full max-w-full object-contain rounded-xl shadow-lg"
              />
            </div>

            <div className="flex flex-wrap gap-2 justify-end" onClick={(e) => e.stopPropagation()}>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleCopy(selectedItem)}
                className="gap-1.5"
              >
                <Copy className="w-4 h-4" />
                コピー
              </Button>
              <a
                href={galleryItemSrc(selectedItem)}
                download={`gallery-${selectedItem.mode}-${selectedItem.createdAt}.${selectedItem.mimeType.replace("image/", "") || "png"}`}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[var(--radius-md)] bg-[var(--color-primary-600)] hover:bg-[var(--color-primary-700)] text-white text-dns-14 font-medium transition-colors"
              >
                <Download className="w-4 h-4" />
                ダウンロード
              </a>
              {onSelectImage && (
                <Button
                  size="sm"
                  onClick={() => {
                    onSelectImage(selectedItem);
                    onClose();
                  }}
                >
                  この画像を使う
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

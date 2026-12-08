"use client";
import { cn } from "@/components/ui/Button";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, RefreshCw, Upload } from "lucide-react";
import Image from "next/image";
import { ChangeEvent, useRef, useState } from "react";

interface FileInputProps {
  label?: string;
  subLabel?: string;
  previewUrl: string | null;
  isOptimizing: boolean;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  accept?: string;
  /** alt for the preview image; editors with other wording (e.g. "写真") override it */
  imageAlt?: string;
}

/** Label block above an upload slot; shared so columns align without hacks. */
export function FileInputLabel({ label, subLabel }: { label?: string; subLabel?: string }) {
  if (!label && !subLabel) return null;
  return (
    <div className="flex flex-col mb-2">
      {label && (
        <span className="text-std-16 font-bold text-[var(--color-neutral-700)]">{label}</span>
      )}
      {subLabel && <span className="text-dns-14 text-[var(--color-neutral-500)]">{subLabel}</span>}
    </div>
  );
}

export function FileInput({
  label,
  subLabel,
  previewUrl,
  isOptimizing,
  onChange,
  accept = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif",
  imageAlt = "選択した参考画像のプレビュー",
}: FileInputProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0] && inputRef.current) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(e.dataTransfer.files[0]);
      inputRef.current.files = dataTransfer.files;
      onChange({ target: inputRef.current } as ChangeEvent<HTMLInputElement>);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (e.clipboardData.files && e.clipboardData.files.length > 0) {
      const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
      if (file && inputRef.current) {
        e.preventDefault();
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        inputRef.current.files = dataTransfer.files;
        onChange({ target: inputRef.current } as ChangeEvent<HTMLInputElement>);
      }
    }
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    onChange(e);
    // Clear the value after handling it: the browser does not fire a change
    // event when the same file is picked again while the value is unchanged.
    e.target.value = "";
  };

  return (
    <div>
      <FileInputLabel label={label} subLabel={subLabel} />

      <AnimatePresence mode="wait">
        {!previewUrl ? (
          <motion.label
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            key="upload-placeholder"
            tabIndex={0}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={cn(
              "relative flex flex-col items-center justify-center w-full h-48 rounded-[var(--radius-lg)] border-2 border-dashed transition-all cursor-pointer group overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary-600)]",
              isDragging
                ? "border-[var(--color-primary-600)] bg-[var(--color-primary-50)] scale-[1.02]"
                : "border-[var(--color-neutral-300)] hover:border-[var(--color-neutral-400)] bg-[var(--color-neutral-50)]",
            )}
          >
            <div className="flex flex-col items-center justify-center text-[var(--color-neutral-500)] group-hover:text-[var(--color-primary-600)] transition-colors z-10">
              {isOptimizing ? (
                <Loader2 className="w-8 h-8 mb-2 animate-spin text-[var(--color-primary-600)]" />
              ) : (
                <Upload
                  className={cn(
                    "w-8 h-8 mb-2 transition-transform duration-300",
                    isDragging ? "scale-110" : "group-hover:scale-110",
                  )}
                />
              )}
              <p className="text-oln-14 font-medium">
                {isDragging ? "ここにドロップ" : "クリックして追加"}
              </p>
              <p className="text-oln-14 text-[var(--color-neutral-600)] mt-0.5">
                または貼り付け (Ctrl+V)
              </p>
            </div>
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              accept={accept}
              onChange={handleInputChange}
              disabled={isOptimizing}
            />
          </motion.label>
        ) : (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            key="preview-image"
            className="relative h-48 rounded-[var(--radius-lg)] overflow-hidden border border-[var(--color-neutral-300)] group shadow-[var(--shadow-level-1)]"
          >
            <Image
              src={previewUrl}
              alt={imageAlt}
              width={800}
              height={600}
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
              unoptimized
            />
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-all duration-300 flex items-center justify-center">
              <label className="cursor-pointer rounded-[var(--radius-full)] focus-within:ring-2 focus-within:ring-white focus-within:ring-offset-2 focus-within:ring-offset-[var(--color-primary-600)]">
                <div className="px-5 py-2.5 bg-white/90 backdrop-blur-md rounded-[var(--radius-full)] text-[var(--color-neutral-900)] hover:bg-white hover:scale-105 active:scale-95 transition-all font-medium text-oln-14 flex items-center gap-2 shadow-[var(--shadow-level-2)]">
                  <RefreshCw className="w-4 h-4" />
                  画像を変更
                </div>
                <input
                  type="file"
                  className="sr-only"
                  accept={accept}
                  onChange={handleInputChange}
                  aria-label="画像を変更"
                />
              </label>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

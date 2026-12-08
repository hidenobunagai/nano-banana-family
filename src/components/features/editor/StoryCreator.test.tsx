import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_STORY_UPLOADS } from "@/utils/promptConstants";
import { ToastProvider } from "@/components/ui/Toast";
import { StoryCreator } from "./StoryCreator";

vi.mock("@/utils/imageOptimization", () => ({
  resizeImage: vi.fn(async (file: File) => file),
}));

vi.mock("@/hooks/useProgressSimulation", () => ({
  useProgressSimulation: ({ onComplete }: { onComplete?: () => void }) => {
    let completed = false;
    return {
      progress: 50,
      currentStep: 2,
      timeRemaining: 2,
      reset: vi.fn(),
      complete: vi.fn(() => {
        if (!completed) {
          completed = true;
          onComplete?.();
        }
      }),
    };
  },
}));

function makeFile(name = "photo.png") {
  return new File([new Uint8Array([1])], name, { type: "image/png" });
}

function mockFetchSuccess() {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ imageBase64: "U1RPUlk=", mimeType: "image/png" }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Responds with a different image on every call, so history entries are distinguishable. */
function mockFetchDistinct() {
  let call = 0;
  const fetchMock = vi.fn(async () => {
    call += 1;
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ imageBase64: `SU1H${call}`, mimeType: "image/png" }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function imageSrc(alt: string): string {
  return (screen.getByAltText(alt) as HTMLImageElement).src;
}

async function uploadFirstFile(container: HTMLElement) {
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(fileInput, { target: { files: [makeFile()] } });
  await waitFor(() => expect(screen.getByAltText("選択した写真のプレビュー")).toBeInTheDocument());
}

describe("StoryCreator", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
      writable: true,
      value: vi.fn(() => "blob:mock-preview"),
    });
    Object.defineProperty(URL, "revokeObjectURL", { writable: true, value: vi.fn() });
    Object.defineProperty(window, "scrollTo", { writable: true, value: vi.fn() });
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      writable: true,
      value: vi.fn(),
    });
    vi.unstubAllGlobals();
  });

  it("disables submit button until at least one photo is uploaded", async () => {
    const { container } = render(<StoryCreator />);
    const submitButton = screen.getByRole("button", { name: "ストーリーを生成する" });

    expect(submitButton).toBeDisabled();

    await uploadFirstFile(container);
    expect(submitButton).toBeEnabled();
  });

  it("adds a screenshot pasted anywhere in the window as a photo", async () => {
    render(
      <ToastProvider>
        <StoryCreator />
      </ToastProvider>,
    );
    const submitButton = screen.getByRole("button", { name: "ストーリーを生成する" });
    expect(submitButton).toBeDisabled();

    // The window listener, not the upload slot, catches the paste: nothing is focused.
    fireEvent.paste(window, {
      clipboardData: { files: [makeFile("screenshot.png")], types: ["Files"] },
    });

    await waitFor(() =>
      expect(screen.getByAltText("選択した写真のプレビュー")).toBeInTheDocument(),
    );
    expect(submitButton).toBeEnabled();
    // The paste toast follows the story wording instead of the shared "参考画像" default.
    expect(screen.getByText("クリップボードの画像を写真に追加しました！")).toBeInTheDocument();
  });

  it("leaves text pasted into the story settings field to the browser", () => {
    render(<StoryCreator />);

    fireEvent.paste(screen.getByLabelText("追加のストーリー設定"), {
      clipboardData: { files: [], types: ["text/plain"], getData: () => "こんにちは" },
    });

    // Plain text must not be swallowed as a photo.
    expect(screen.queryByAltText("選択した写真のプレビュー")).not.toBeInTheDocument();
  });

  it("changes story format and tone options", async () => {
    render(<StoryCreator />);

    const comicButton = screen.getByRole("button", { name: /4コマ漫画/ });
    fireEvent.click(comicButton);
    expect(comicButton).toHaveAttribute("aria-pressed", "true");

    const cuteToneButton = screen.getByRole("button", { name: "かわいい" });
    fireEvent.click(cuteToneButton);
    expect(cuteToneButton).toHaveAttribute("aria-pressed", "true");
  });

  it("caps upload slots at the shared MAX_STORY_UPLOADS limit", () => {
    render(<StoryCreator />);

    // Slots are labelled as photos, the wording the rest of this screen uses.
    expect(screen.getByText("写真 1")).toBeInTheDocument();
    // Starts with one slot, so the hint counts down from the shared constant.
    expect(screen.getByText(`画像を追加（あと ${MAX_STORY_UPLOADS - 1} 枚）`)).toBeInTheDocument();
    // The step hint interpolates the same constant rather than hardcoding "1〜5".
    expect(
      screen.getByText(`日常の写真、おでかけの写真を 1〜${MAX_STORY_UPLOADS} 枚選んでください。`),
    ).toBeInTheDocument();

    for (let i = 0; i < MAX_STORY_UPLOADS - 1; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));
    }
    expect(screen.queryByRole("button", { name: /画像を追加/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /写真 \d+ を削除/ })).toHaveLength(
      MAX_STORY_UPLOADS,
    );
  });

  it("generates a story image on submission and allows reset", async () => {
    const fetchMock = mockFetchSuccess();
    const { container } = render(<StoryCreator />);

    await uploadFirstFile(container);
    const submitButton = screen.getByRole("button", { name: "ストーリーを生成する" });
    expect(submitButton).toBeEnabled();

    fireEvent.click(submitButton);

    expect(await screen.findByAltText("ストーリー生成の結果画像")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter((call) => (call as unknown[])[0] === "/api/create-story"),
    ).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/create-story",
      expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
    );

    // Reset editor
    fireEvent.click(screen.getByRole("button", { name: "最初からやり直す" }));
    expect(
      screen.getByText(/写真を選ぶと、AI が絵本や漫画のストーリー作品を自動生成します/),
    ).toBeInTheDocument();
  });

  it("clears the generated result when a photo slot is removed", async () => {
    mockFetchSuccess();
    const { container } = render(<StoryCreator />);

    await uploadFirstFile(container);
    fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));

    const placeholderInputs = Array.from(container.querySelectorAll('input[type="file"]')).filter(
      (input) => !input.getAttribute("aria-label"),
    );
    fireEvent.change(placeholderInputs[placeholderInputs.length - 1] as HTMLInputElement, {
      target: { files: [makeFile("photo2.png")] },
    });
    await waitFor(() => expect(screen.getAllByAltText("選択した写真のプレビュー")).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: "ストーリーを生成する" }));
    expect(await screen.findByAltText("ストーリー生成の結果画像")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "写真 1 を削除" }));

    await waitFor(() =>
      expect(screen.queryByAltText("ストーリー生成の結果画像")).not.toBeInTheDocument(),
    );
  });

  it("leaves the comparison view when a photo slot is removed", async () => {
    mockFetchDistinct();
    const { container } = render(<StoryCreator />);

    await uploadFirstFile(container);
    fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));
    const placeholderInputs = Array.from(container.querySelectorAll('input[type="file"]')).filter(
      (input) => !input.getAttribute("aria-label"),
    );
    fireEvent.change(placeholderInputs[placeholderInputs.length - 1] as HTMLInputElement, {
      target: { files: [makeFile("photo2.png")] },
    });
    await waitFor(() => expect(screen.getAllByAltText("選択した写真のプレビュー")).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: "ストーリーを生成する" }));
    await screen.findByAltText("ストーリー生成の結果画像");
    const first = imageSrc("ストーリー生成の結果画像");
    fireEvent.click(screen.getByRole("button", { name: "同じ写真でもう一度生成" }));
    await waitFor(() => expect(imageSrc("ストーリー生成の結果画像")).not.toBe(first));

    fireEvent.click(screen.getByRole("button", { name: "前の結果と比較" }));
    expect(imageSrc("ストーリー生成の結果画像")).toBe(first);

    fireEvent.click(screen.getByRole("button", { name: "写真 1 を削除" }));

    // Without leaving the comparison view the previous story would stay on
    // screen with no control left to exit it.
    await waitFor(() =>
      expect(screen.queryByAltText("ストーリー生成の結果画像")).not.toBeInTheDocument(),
    );
  });

  it("disables the download while comparing with the previous result", async () => {
    mockFetchDistinct();
    const { container } = render(<StoryCreator />);

    await uploadFirstFile(container);
    fireEvent.click(screen.getByRole("button", { name: "ストーリーを生成する" }));
    await screen.findByAltText("ストーリー生成の結果画像");
    const first = imageSrc("ストーリー生成の結果画像");

    fireEvent.click(screen.getByRole("button", { name: "同じ写真でもう一度生成" }));
    await waitFor(() => expect(imageSrc("ストーリー生成の結果画像")).not.toBe(first));

    // The download filename belongs to the newest result, so it must not be
    // offered while an older result is on screen.
    expect(screen.getByRole("link", { name: /ストーリー画像をダウンロード/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前の結果と比較" }));
    expect(screen.getByRole("button", { name: /ストーリー画像をダウンロード/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "最新の結果に戻る" }));
    expect(screen.getByRole("link", { name: /ストーリー画像をダウンロード/ })).toBeInTheDocument();
  });

  it("steps the result history back and forward with the pane buttons", async () => {
    mockFetchDistinct();
    const { container } = render(<StoryCreator />);

    await uploadFirstFile(container);
    fireEvent.click(screen.getByRole("button", { name: "ストーリーを生成する" }));
    await screen.findByAltText("ストーリー生成の結果画像");
    const first = imageSrc("ストーリー生成の結果画像");

    fireEvent.click(screen.getByRole("button", { name: "同じ写真でもう一度生成" }));
    await waitFor(() => expect(imageSrc("ストーリー生成の結果画像")).not.toBe(first));
    const second = imageSrc("ストーリー生成の結果画像");

    fireEvent.click(screen.getByRole("button", { name: "前の結果" }));
    expect(imageSrc("ストーリー生成の結果画像")).toBe(first);

    fireEvent.click(screen.getByRole("button", { name: "次の結果" }));
    expect(imageSrc("ストーリー生成の結果画像")).toBe(second);
  });
});

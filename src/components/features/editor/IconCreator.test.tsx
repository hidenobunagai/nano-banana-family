import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ICON_UPLOADS } from "@/utils/promptConstants";
import { IconCreator } from "./IconCreator";

vi.mock("@/utils/imageOptimization", () => ({
  resizeImage: vi.fn(async (file: File) => file),
}));

vi.mock("@/hooks/useProgressSimulation", () => ({
  useProgressSimulation: ({ onComplete }: { onComplete?: () => void }) => {
    let completed = false;
    return {
      progress: 50,
      currentStep: 3,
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

function makeFile(name = "test.png") {
  return new File([new Uint8Array([1])], name, { type: "image/png" });
}

function mockFetchSuccess() {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ imageBase64: "QUJD", mimeType: "image/png" }),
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

describe("IconCreator", () => {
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

  it("disables submit until a contact name is provided", () => {
    render(<IconCreator />);
    const submitButton = screen.getByRole("button", { name: "アイコンを生成" });

    expect(submitButton).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });

    expect(submitButton).toBeEnabled();
  });

  it("generates an icon with the entered name and selected style", async () => {
    const fetchMock = mockFetchSuccess();
    render(<IconCreator />);

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });
    fireEvent.click(screen.getByRole("button", { name: "アイコンを生成" }));

    expect(await screen.findByAltText("テスト連絡先 の生成アイコン")).toBeInTheDocument();
    expect(screen.getByAltText("テスト連絡先 の四角いプレビュー")).toBeInTheDocument();

    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/icon-generate")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/icon-generate",
      expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
    );
    const [, init] = fetchMock.mock.calls[0]!;
    const body = init!.body as FormData;
    expect(body.get("name")).toBe("テスト連絡先");
    expect(body.get("style")).toBe("auto");

    expect(screen.getByRole("link", { name: "ダウンロード" })).toHaveAttribute(
      "download",
      expect.stringMatching(/^icon-\d+\.png$/),
    );
  });

  it("sends the URL and custom prompt when provided", async () => {
    const fetchMock = mockFetchSuccess();
    render(<IconCreator />);

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });
    fireEvent.change(screen.getByPlaceholderText("https://example.com"), {
      target: { value: "https://example.com/school" },
    });
    fireEvent.change(screen.getByPlaceholderText(/追加したい雰囲気/), {
      target: { value: "かわいくして" },
    });
    fireEvent.click(screen.getByRole("button", { name: "アイコンを生成" }));

    await screen.findByAltText("テスト連絡先 の生成アイコン");

    const [, init] = fetchMock.mock.calls[0]!;
    const body = init!.body as FormData;
    expect(body.get("url")).toBe("https://example.com/school");
    expect(body.get("customPrompt")).toBe("かわいくして");
  });

  it("shows the error banner when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        text: async () => JSON.stringify({ error: "テスト用エラー" }),
      })),
    );
    render(<IconCreator />);

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });
    fireEvent.click(screen.getByRole("button", { name: "アイコンを生成" }));

    expect(await screen.findByText("テスト用エラー")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "同じ条件で再試行" })).toBeInTheDocument();
    expect(screen.getByText("アイコンがここに表示されます")).toBeInTheDocument();
  });

  it("caps upload slots at the shared MAX_ICON_UPLOADS limit", () => {
    render(<IconCreator />);

    // The add button reports the slots still available from the shared constant.
    expect(screen.getByText(`画像を追加（あと ${MAX_ICON_UPLOADS} 枚）`)).toBeInTheDocument();

    for (let i = 0; i < MAX_ICON_UPLOADS - 1; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));
    }
    expect(screen.getByText("画像を追加（あと 1 枚）")).toBeInTheDocument();

    // The last allowed slot can still be added, then the button disappears.
    fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));
    expect(screen.queryByRole("button", { name: /画像を追加/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /参考画像 \d+ を削除/ })).toHaveLength(
      MAX_ICON_UPLOADS,
    );
  });

  it("includes uploaded reference images in the request", async () => {
    const fetchMock = mockFetchSuccess();
    const { container } = render(<IconCreator />);

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });
    fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeFile("ref.png")] } });
    await waitFor(() =>
      expect(screen.getByAltText("選択した参考画像のプレビュー")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "アイコンを生成" }));
    await screen.findByAltText("テスト連絡先 の生成アイコン");

    const [, init] = fetchMock.mock.calls[0]!;
    const body = init!.body as FormData;
    expect(body.getAll("images")).toHaveLength(1);
  });

  it("steps the result history back and forward with the pane buttons", async () => {
    mockFetchDistinct();
    render(<IconCreator />);

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });

    fireEvent.click(screen.getByRole("button", { name: "アイコンを生成" }));
    await screen.findByAltText("テスト連絡先 の生成アイコン");
    const first = imageSrc("テスト連絡先 の生成アイコン");

    fireEvent.click(screen.getByRole("button", { name: "同じ条件でもう一度" }));
    await waitFor(() => expect(imageSrc("テスト連絡先 の生成アイコン")).not.toBe(first));
    const second = imageSrc("テスト連絡先 の生成アイコン");

    fireEvent.click(screen.getByRole("button", { name: "前の結果" }));
    expect(imageSrc("テスト連絡先 の生成アイコン")).toBe(first);

    fireEvent.click(screen.getByRole("button", { name: "次の結果" }));
    expect(imageSrc("テスト連絡先 の生成アイコン")).toBe(second);
  });

  it("clears uploaded reference images and the name when reset is clicked", async () => {
    const { container } = render(<IconCreator />);

    fireEvent.change(screen.getByPlaceholderText("例: 桜小学校児童クラブ"), {
      target: { value: "テスト連絡先" },
    });
    fireEvent.click(screen.getByRole("button", { name: /画像を追加/ }));
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeFile("ref.png")] } });
    await waitFor(() =>
      expect(screen.getByAltText("選択した参考画像のプレビュー")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "入力をクリア" }));

    expect(screen.getByPlaceholderText("例: 桜小学校児童クラブ")).toHaveValue("");
    expect(screen.queryByAltText("選択した参考画像のプレビュー")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /画像を追加/ })).toBeInTheDocument();
  });
});

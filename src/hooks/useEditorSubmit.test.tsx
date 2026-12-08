import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataUrlToFile, useEditorSubmit } from "./useEditorSubmit";

describe("useEditorSubmit", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup(overrides: Partial<Parameters<typeof useEditorSubmit>[0]> = {}) {
    const onSuccess = vi.fn();
    const onFinished = vi.fn();
    const options = {
      validate: () => null,
      buildFormData: () => new FormData(),
      endpoint: "/api/test",
      errorFallback: "fallback error message",
      downloadPrefix: "test",
      onSuccess,
      onFinished,
      ...overrides,
    };
    const { result } = renderHook(() => useEditorSubmit(options));
    return { result, onSuccess, onFinished };
  }

  function mockFetchResponse({ ok, status, body }: { ok: boolean; status: number; body: unknown }) {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          ({
            ok,
            status,
            text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
          }) as Response,
      ),
    );
  }

  it("skips the request and reports the validation error", async () => {
    const { result } = setup({ validate: () => "入力してください。" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe("入力してください。");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sets the result data URL and calls onSuccess/onFinished on success", async () => {
    mockFetchResponse({
      ok: true,
      status: 200,
      body: { imageBase64: "QUJD", mimeType: "image/webp" },
    });
    const { result, onSuccess, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/webp;base64,QUJD");
    expect(result.current.resultFilename).toMatch(/^test-\d+\.webp$/);
    expect(onSuccess).toHaveBeenCalledWith("data:image/webp;base64,QUJD");
    expect(onFinished).toHaveBeenCalledWith(expect.any(Number));
    expect(result.current.errorMessage).toBeNull();
  });

  it("defaults to image/png mime type when missing", async () => {
    mockFetchResponse({
      ok: true,
      status: 200,
      body: { imageBase64: "QUJD" },
    });
    const { result } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");
  });

  it("reports the payload error message on a failed response", async () => {
    mockFetchResponse({
      ok: false,
      status: 500,
      body: { error: "サーバーエラー" },
    });
    const { result, onSuccess, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe("サーバーエラー");
    expect(result.current.resultImage).toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onFinished).toHaveBeenCalledWith(expect.any(Number));
  });

  it("falls back to the generic fallback message when the payload has no error", async () => {
    mockFetchResponse({
      ok: false,
      status: 400,
      body: {},
    });
    const { result } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe("fallback error message");
  });

  it("handles a malformed success payload", async () => {
    mockFetchResponse({
      ok: true,
      status: 200,
      body: { foo: "bar" },
    });
    const { result, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe(
      "画像データを取得できませんでした。もう一度お試しください。",
    );
    expect(onFinished).toHaveBeenCalled();
  });

  it("maps a 413 with a non-JSON body to the friendly size message", async () => {
    mockFetchResponse({
      ok: false,
      status: 413,
      body: "<html>Request Entity Too Large</html>",
    });
    const { result, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe(
      "画像サイズが大きすぎる可能性があります。別の画像に変えるか、そのままでもう一度お試しください。",
    );
    expect(onFinished).toHaveBeenCalled();
  });

  it("falls back on a non-JSON 500 body", async () => {
    mockFetchResponse({ ok: false, status: 500, body: "<html>Internal Server Error</html>" });
    const { result } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe("fallback error message");
  });

  it("reports a friendly message on a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const { result, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe(
      "通信に失敗しました。ネットワーク接続を確認してもう一度お試しください。",
    );
    expect(onFinished).toHaveBeenCalled();
  });

  it("reports a timeout and still finishes when the request exceeds the deadline", async () => {
    // Spy on the static instead of replacing the global: AbortSignal's statics
    // are non-enumerable, so `{ ...AbortSignal }` would drop abort/any/timeout.
    // AbortSignal.timeout() aborts with a DOMException named "TimeoutError",
    // which is what production does.
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
    );
    const timeoutError = new DOMException("timed out", "TimeoutError");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(timeoutError)),
    );
    const { result, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBe(
      "生成に時間がかかっています。時間をおいてもう一度お試しください。",
    );
    expect(onFinished).toHaveBeenCalled();
  });

  it("does not show the raw browser timeout message", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(new DOMException("The operation timed out.", "TimeoutError")),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
      ),
    );
    const { result } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).not.toContain("The operation timed out.");
    expect(result.current.errorMessage).toBe(
      "生成に時間がかかっています。時間をおいてもう一度お試しください。",
    );
  });

  it("stays silent and skips onFinished when the request is aborted", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(abortError)),
    );
    const { result, onFinished } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.errorMessage).toBeNull();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("stays silent when the user aborts the running request", async () => {
    // A second submit aborts the controller of the first one.
    const abortError = new DOMException("This operation was aborted", "AbortError");
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        call += 1;
        if (call > 1) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ imageBase64: "QUJD" }),
          } as Response);
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(abortError));
        });
      }),
    );
    const { result, onFinished } = setup();

    await act(async () => {
      const first = result.current.submit();
      await Promise.resolve();
      await result.current.submit();
      await first;
    });

    expect(result.current.errorMessage).toBeNull();
    // Only the second (successful) request reports its duration.
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("uses a plain AbortController when AbortSignal.timeout is unavailable", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
    delete (AbortSignal as { timeout?: unknown }).timeout;
    try {
      mockFetchResponse({
        ok: true,
        status: 200,
        body: { imageBase64: "QUJD", mimeType: "image/png" },
      });
      const { result } = setup();

      await act(async () => {
        await result.current.submit();
      });

      expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");
      expect(result.current.errorMessage).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(AbortSignal, "timeout", descriptor);
    }
  });

  it("uses a plain AbortController when AbortSignal.any is unavailable", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");
    delete (AbortSignal as { any?: unknown }).any;
    try {
      mockFetchResponse({
        ok: true,
        status: 200,
        body: { imageBase64: "QUJD", mimeType: "image/png" },
      });
      const { result } = setup();

      await act(async () => {
        await result.current.submit();
      });

      expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");
      expect(result.current.errorMessage).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(AbortSignal, "any", descriptor);
    }
  });

  it("reports the timeout through the fallback timer when AbortSignal.timeout is unavailable", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
    delete (AbortSignal as { timeout?: unknown }).timeout;
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_input: RequestInfo | URL, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
            }),
        ),
      );
      const { result } = setup();

      await act(async () => {
        result.current.submit();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });

      expect(result.current.errorMessage).toBe(
        "生成に時間がかかっています。時間をおいてもう一度お試しください。",
      );
    } finally {
      vi.useRealTimers();
      if (descriptor) Object.defineProperty(AbortSignal, "timeout", descriptor);
    }
  });

  it("scrolls to the result pane once when a second submit replaces a pending scroll", async () => {
    vi.useFakeTimers();
    try {
      const scrollIntoView = vi.fn();
      const pane = document.createElement("div");
      pane.id = "result-pane";
      pane.scrollIntoView = scrollIntoView;
      document.body.appendChild(pane);

      mockFetchResponse({
        ok: true,
        status: 200,
        body: { imageBase64: "QUJD", mimeType: "image/png" },
      });
      const { result } = setup();

      await act(async () => {
        await result.current.submit();
      });
      await act(async () => {
        await result.current.submit();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      pane.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears result and error state on reset", async () => {
    const { result } = setup();

    act(() => result.current.reset());

    expect(result.current.resultImage).toBeNull();
    expect(result.current.errorMessage).toBeNull();
    expect(result.current.resultFilename).toBeNull();
  });

  it("preserves the previous result image on HTTP error", async () => {
    mockFetchResponse({
      ok: true,
      status: 200,
      body: { imageBase64: "QUJD", mimeType: "image/png" },
    });
    const { result, onSuccess } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");
    expect(onSuccess).toHaveBeenCalledTimes(1);

    mockFetchResponse({
      ok: false,
      status: 500,
      body: { error: "サーバーエラー" },
    });

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");
    expect(result.current.errorMessage).toBe("サーバーエラー");
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("preserves the previous result image on network error", async () => {
    mockFetchResponse({
      ok: true,
      status: 200,
      body: { imageBase64: "QUJD", mimeType: "image/png" },
    });
    const { result } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");
    expect(result.current.errorMessage).toBe(
      "通信に失敗しました。ネットワーク接続を確認してもう一度お試しください。",
    );
  });

  it("replaces the result image when a subsequent submission succeeds", async () => {
    mockFetchResponse({
      ok: true,
      status: 200,
      body: { imageBase64: "QUJD", mimeType: "image/png" },
    });
    const { result, onSuccess } = setup();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,QUJD");

    mockFetchResponse({
      ok: true,
      status: 200,
      body: { imageBase64: "WFla", mimeType: "image/png" },
    });

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.resultImage).toBe("data:image/png;base64,WFla");
    expect(onSuccess).toHaveBeenCalledTimes(2);
    expect(result.current.errorMessage).toBeNull();
  });

  describe("submitEdit", () => {
    it("posts the result image and the instruction to the freestyle endpoint", async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ imageBase64: "RURJVA==", mimeType: "image/png" }),
      }));
      vi.stubGlobal("fetch", fetchMock);
      const { result, onSuccess } = setup();

      await act(async () => {
        await result.current.submitEdit("もっと明るく", "data:image/png;base64,QUJD");
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: FormData }];
      expect(url).toBe("/api/freestyle-edit");
      expect(init.body.get("prompt")).toBe("もっと明るく");
      const image = init.body.get("images") as File;
      expect(image).toBeInstanceOf(File);
      expect(image.type).toBe("image/png");
      expect(onSuccess).toHaveBeenCalledWith("data:image/png;base64,RURJVA==");
      expect(result.current.resultImage).toBe("data:image/png;base64,RURJVA==");
    });

    it("reports an error and skips the request when the instruction is empty", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const { result } = setup();

      await act(async () => {
        await result.current.submitEdit("  ", "data:image/png;base64,QUJD");
      });

      expect(result.current.errorMessage).toBe("編集の指示を入力してください。");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("dataUrlToFile", () => {
    it("converts a base64 data URL back into a File with the same bytes", async () => {
      const file = dataUrlToFile("data:image/jpeg;base64,QUJD");
      expect(file.name).toBe("result-image.jpeg");
      expect(file.type).toBe("image/jpeg");
      expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([65, 66, 67]);
    });

    it("throws for a value that is not a base64 data URL", () => {
      expect(() => dataUrlToFile("https://example.com/a.png")).toThrow();
    });
  });
});

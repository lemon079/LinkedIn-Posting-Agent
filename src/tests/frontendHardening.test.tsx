/**
 * @jest-environment jsdom
 */
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";

jest.mock("remark-gfm", () => () => {});
jest.mock("react-markdown", () => {
  return function MockReactMarkdown({ children }: { children: string }) {
    return <>{children}</>;
  };
});
jest.mock("use-media", () => ({
  useMedia: () => true,
}));
jest.mock("@/lib/supabase/client", () => ({
  supabase: null,
}));

import { LinkedInFeed } from "@/components/LinkedInFeed";
import { AssistantComposer } from "@/components/assistant-ui/composer";
import { AssistantThread } from "@/components/assistant-ui/thread";
import { parseSseChunkLines } from "@/hooks/useDraftStream";
import { SettingsDialog } from "@/components/SettingsDialog";

describe("Wave 5: Frontend Correctness & UX Hardening", () => {
  test("ImageMosaic delete callbacks pass original indices in mixed [doc, img1, img2] arrays", () => {
    const onRemoveFile = jest.fn();
    const files = [
      { name: "deck.pdf", type: "application/pdf", readUrl: "https://example.com/deck.pdf" },
      { name: "photo1.png", type: "image/png", readUrl: "https://example.com/1.png" },
      { name: "photo2.png", type: "image/png", readUrl: "https://example.com/2.png" },
    ];

    render(
      <LinkedInFeed
        draftText="Draft with attachments"
        selectedFiles={files}
        onRemoveFile={onRemoveFile}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove deck.pdf" }));
    expect(onRemoveFile).toHaveBeenLastCalledWith(0);

    fireEvent.click(screen.getByRole("button", { name: "Remove photo1.png" }));
    expect(onRemoveFile).toHaveBeenLastCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "Remove photo2.png" }));
    expect(onRemoveFile).toHaveBeenLastCalledWith(2);
  });

  test("parseSseChunkLines flushes a trailing final event lacking a newline at EOF", () => {
    const partial = 'data: {"type":"final","draft":"Saved at EOF","threadId":"t-eof"}';
    const mid = parseSseChunkLines("", partial, false);
    expect(mid.events).toHaveLength(0);
    expect(mid.remainingBuffer).toBe(partial);

    const flushed = parseSseChunkLines(mid.remainingBuffer, "", true);
    expect(flushed.events).toHaveLength(1);
    expect(flushed.events[0]).toMatchObject({
      type: "final",
      draft: "Saved at EOF",
      threadId: "t-eof",
    });
  });

  test("AssistantComposer displays real critiqueScore instead of hardcoded 8.5/10", () => {
    render(
      <AssistantComposer
        customTopic="Postgres indexing"
        context=""
        isGenerating={false}
        setCustomTopic={jest.fn()}
        setContext={jest.fn()}
        onGenerate={jest.fn()}
        hasDraft={true}
        reasoningSteps={[{ title: "Writing First Draft", output: "Done" }]}
        critiqueScore={9}
        critiqueVerdict="pass"
      />
    );

    expect(screen.getByText("Critic Score: 9/10")).toBeInTheDocument();
    expect(screen.queryByText(/8\.5\/10/)).not.toBeInTheDocument();
  });

  test("AssistantThread never renders fabricated fallback hooks when alternativeHooks is empty", () => {
    render(
      <AssistantThread
        draftText="Authentic draft text"
        streamingText={null}
        isGenerating={false}
        isPublishing={false}
        selectedFiles={[]}
        setSelectedFiles={jest.fn()}
        isUploading={false}
        onUploadFile={jest.fn()}
        onChange={jest.fn()}
        onPublish={jest.fn()}
        alternativeHooks={[]}
        onApplyHook={jest.fn()}
      />
    );

    expect(screen.queryByText(/Metric/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/3\.4x/i)).not.toBeInTheDocument();
  });

  test("SettingsDialog keeps custom model input mounted when modelName is cleared to custom", () => {
    function ControlledWrapper() {
      const [modelName, setModelName] = React.useState("my-custom-vllm-model");
      return (
        <SettingsDialog
          isOpen={true}
          onClose={jest.fn()}
          provider="openai"
          setProvider={jest.fn()}
          apiKey=""
          setApiKey={jest.fn()}
          modelName={modelName}
          setModelName={setModelName}
          ollamaBaseUrl="http://localhost:11434"
          setOllamaBaseUrl={jest.fn()}
          liToken=""
          setLiToken={jest.fn()}
          liUrn=""
          setLiUrn={jest.fn()}
          user={null}
        />
      );
    }

    render(<ControlledWrapper />);
    const input = screen.getByPlaceholderText(/Enter custom model name/i);
    expect(input).toBeInTheDocument();

    // Clearing the input (simulating selecting custom / clearing text) must NOT unmount the input
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByPlaceholderText(/Enter custom model name/i)).toBeInTheDocument();
  });
});

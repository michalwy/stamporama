// The fixture view (#3237): the smallest view that does everything a real one does, so the build and
// the protocol are proved on something. It is not served by the app — `tests/unit/mcp-view-build.test.ts`
// builds it and `tests/unit/agent-api-mcp-views.test.ts` serves it through the MCP wrapper.
//
// What it exercises: the shared base styles and its own, the host connection, the opening call's
// input and result, a tool call of its own, and the thumbnails every view draws.

import "../../../../mcp-views/shared/base.css";
import "./style.css";
import { connectView, type ToolAnswer } from "../../../../mcp-views/shared/host";
import { loadPictures, viewPictureKey, type ViewPictureRef } from "../../../../mcp-views/shared/pictures";

/** The tool this view is declared on, in the tests that serve it. */
const FIXTURE_TOOL = "show_fixture";

const status = document.querySelector<HTMLElement>("#status")!;
const lines = document.querySelector<HTMLUListElement>("#lines")!;
const again = document.querySelector<HTMLButtonElement>("#again")!;

function refsOf(answer: ToolAnswer): ViewPictureRef[] {
  const stamps = Array.isArray(answer.data.stamps) ? answer.data.stamps : [];
  return stamps.flatMap((stamp) =>
    typeof stamp === "object" && stamp !== null && typeof (stamp as { id?: unknown }).id === "string"
      ? [{ kind: "stamp" as const, id: (stamp as { id: string }).id }]
      : []
  );
}

async function main(): Promise<void> {
  let input: Readonly<Record<string, unknown>> = {};

  const draw = async (answer: ToolAnswer): Promise<void> => {
    const refs = refsOf(answer);
    lines.replaceChildren(
      ...refs.map((ref) => {
        const line = document.createElement("li");
        line.dataset.picture = viewPictureKey(ref);
        line.textContent = ref.id;
        return line;
      })
    );
    status.textContent = `${refs.length} ${refs.length === 1 ? "line" : "lines"}.`;
    try {
      await loadPictures(host.call, refs, {
        onBatch: (pictures) => {
          for (const [key, picture] of pictures) {
            const line = lines.querySelector<HTMLLIElement>(`li[data-picture="${CSS.escape(key)}"]`);
            if (!line) continue;
            const image = document.createElement("img");
            image.src = picture.src;
            image.alt = "";
            line.prepend(image);
          }
        },
      });
    } catch (error) {
      status.textContent = `The pictures did not load: ${error instanceof Error ? error.message : String(error)}`;
    }
  };

  const host = await connectView("fixture", {
    onInput: (sent) => {
      input = sent;
      status.textContent = "The tool is running.";
    },
    onResult: (answer) => void draw(answer),
    onCancelled: () => {
      status.textContent = "The call was stopped.";
    },
  });

  again.addEventListener("click", () => {
    again.disabled = true;
    host
      .call(FIXTURE_TOOL, input)
      .then(draw)
      .catch((error: unknown) => {
        status.textContent = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        again.disabled = false;
      });
  });
}

void main();

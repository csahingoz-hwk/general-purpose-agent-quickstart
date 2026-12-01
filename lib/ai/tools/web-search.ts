import { tool } from "ai";
import { z } from "zod";
import { WEB_SEARCH_TOOL_ID } from "../routing/catalog";

/**
 * Web search as a PROVIDER-EXECUTED tool. On the Vertex Gemini 4 lanes the
 * adapter turns it into Google Search grounding (Ultra credit), so the model
 * keeps writing inside the same call and there is no local execute function.
 * The Copilot fallback adapter drops it and uses the public search fallback.
 *
 * Only the Vertex lane registers it (see `webSearchLane` in routing/catalog).
 * Config values override whatever the model passes as arguments; result
 * content is not requested (snippets and summaries keep context small).
 */
export const WEB_SEARCH_CONFIG = { count: 5, needContent: false } as const;

const webSearchInput = z.object({ query: z.string() });
const webSearchOutput = z
  .object({
    results: z.array(
      z
        .object({
          title: z.string().nullish(),
          url: z.string().nullish(),
          snippet: z.string().nullish(),
        })
        .passthrough()
    ),
  })
  .passthrough();

export const webSearch = () =>
  tool({
    type: "provider",
    isProviderExecuted: true,
    id: WEB_SEARCH_TOOL_ID,
    args: { ...WEB_SEARCH_CONFIG },
    inputSchema: webSearchInput,
    outputSchema: webSearchOutput,
  });

import { HYDROGEN, NEON } from "./routing/catalog";

export type ActiveReasoningEffort = "low" | "medium" | "high" | "xhigh";

const HARD_OR_RESEARCH_PATTERN =
  /(?<![\p{L}\p{N}])(?:research|compare|comparison|versus|vs\.?|top\s+\d+|highest[- ]paid|top\s+earners?|annual\s+(?:pay|salary|compensation|earnings)|benchmark|analy[sz]e|analysis|in[- ]depth|deep[- ]?dive|comprehensive|breakdown|ranking|rank|prove|theorem|architect(?:ure)?|trade[- ]?offs?|root\s+cause|debug|reconcil\p{L}*|fact[- ]?check\p{L}*|investigat\p{L}*|macroeconomic|economic\s+(?:analysis|outlook|overview)|with\s+(?:sources|citations)|(?:cited|sourced)\s+(?:analysis|brief|summary|report|overview)|research\s+(?:report|brief|summary)|araştır\p{L}*|karşılaştır\p{L}*|kıyasla\p{L}*|en\s+çok\s+kazanan\p{L}*|en\s+yüksek\s+(?:maaş|kazanç|gelir|ücret)\p{L}*|analiz\p{L}*|kaynakl[ıi]\p{L}*|kaynak(?:çalı|larla|lar\s+ile|göstererek|belirterek)|detaylı\s+(?:analiz|incele|rapor)\p{L}*|inceleme\p{L}*|değerlendirme\p{L}*|araştırma\s+rapor\p{L}*|(?:ekonomi|enflasyon|piyasa|sektör|pazar|makro)\s+(?:analiz|rapor|görünüm|değerlendirme)\p{L}*|sıralama\p{L}*|yıllık\s+(?:maaş|kazanç|ücret|gelir)\p{L}*|derinlemesine|kapsamlı|mimari|nedenini\s+bul)(?![\p{L}\p{N}])/iu;

const SYNTHETIC_DEMO_GUARD_PATTERN =
  /\b(demo|mock|fictional|sample|synthetic|test inbox)\b|hayal[iî]|örnek|sahte/iu;

const VISUAL_CREATE_VERB_PATTERN =
  /(?<![\p{L}\p{N}])(?:draw|sketch|build|create|make|generate|design|render|produce|plot|write|çiz\p{L}*|oluştur\p{L}*|hazırla\p{L}*|yap\p{L}*|üret\p{L}*|tasarla\p{L}*)(?![\p{L}\p{N}])/iu;

const VISUAL_CREATION_NOUN_PATTERN =
  /(?<![\p{L}\p{N}])(?:dashboard\p{L}*|echarts|single[- ]file\s+html|html\s+(?:page|dashboard|report|briefing|card)\b|excalidraw|diagram\p{L}*|flowchart\p{L}*|flow\s+chart\p{L}*|sequence\s+diagram|architecture\s+diagram|system\s+diagram|er\s+diagram|org\s+chart|state\s+diagram|swimlane|infographic\p{L}*|info-graphic\p{L}*|diyagram\p{L}*|akış\s+şema\p{L}*|mimari\s+şema\p{L}*|organizasyon\s+şema\p{L}*|sistem\s+şema\p{L}*|gösterge\s+paneli|veri\s+paneli|infografik\p{L}*|bilgi\s+grafi[ğg]\p{L}*|tek\s+dosya(?:lık)?\s+html|html\s+(?:sayfa\p{L}*|panel\p{L}*|rapor\p{L}*))(?![\p{L}\p{N}])/iu;

export function isVisualCreationTurn(
  userText: string,
  requestedTools: readonly string[]
): boolean {
  if (
    requestedTools.includes("buildHtmlPageOrDashboard") ||
    requestedTools.includes("createExcalidrawDiagram") ||
    requestedTools.includes("generateInfographic")
  ) {
    return true;
  }
  if (SYNTHETIC_DEMO_GUARD_PATTERN.test(userText)) {
    return false;
  }
  if (/\b(?:excalidraw|echarts|single[- ]file\s+html)\b/iu.test(userText)) {
    return true;
  }
  return (
    VISUAL_CREATION_NOUN_PATTERN.test(userText) &&
    VISUAL_CREATE_VERB_PATTERN.test(userText)
  );
}

export function isResearchOrHardTurn(
  userText: string,
  requestedTools: readonly string[]
): { escalate: boolean; hardAnalytical: boolean; visualCreation?: boolean } {
  // Never escalate solely because webSearch is in requestedTools, or because a
  // chitchat/everyday prompt has two "?" marks or >240 characters. Escalate only
  // on heavy operator/CLI execution, visual creation (dashboards, diagrams,
  // infographics, single-file HTML pages), or genuine analytical/research intent.
  const hasHeavyOperatorTool =
    requestedTools.includes("delegateTask") ||
    requestedTools.includes("cloudExec") ||
    requestedTools.includes("macRunAgentCli");
  const visualCreation = isVisualCreationTurn(userText, requestedTools);
  const hardAnalytical = HARD_OR_RESEARCH_PATTERN.test(userText);
  return {
    escalate: hasHeavyOperatorTool || visualCreation || hardAnalytical,
    hardAnalytical,
    visualCreation,
  };
}

const DEEP_PROOF_PATTERN =
  /(?<![\p{L}\p{N}])(?:prove|theorem|formal\s+proof|root\s+cause|kanıtla|teorem|nedenini\s+bul)(?![\p{L}\p{N}])/iu;

/**
 * Owner Vertex + Ultra routing rule:
 * - Default everyday chat runs on `gemini-4-hydrogen` with `low` effort (~1s first token)
 *   via Vertex AI (Ultra credit).
 * - Hard, research, multi-search, comparison, and visual creation turns automatically
 *   escalate to `gemini-4-neon` (`global` endpoint, default `HIGH` thinking_level;
 *   `MEDIUM` for latency-sensitive interactive tool turns; never `MINIMAL` or `thinking_budget`),
 *   via the same zero-key Vertex AI route.
 * - Never selects or escalates to Luna or Gemini 3.8 Flash.
 */
export function resolveTurnModelAndEffort(input: {
  selectedModelId: string;
  availableModelIds: readonly string[];
  userText: string;
  requestedTools: readonly string[];
  baseEffort?: "low" | "medium" | "high" | "xhigh" | string;
  /**
   * Phase 3 (A3.9): the owner picked this model (not Auto). An explicit
   * choice is never overridden upward or downward — same model, and the
   * picked effort (or the model's default) on every turn.
   */
  explicitChoice?: boolean;
}): {
  modelId: string;
  reasoningEffort: ActiveReasoningEffort;
  escalated: boolean;
} {
  if (input.explicitChoice && input.selectedModelId !== "auto") {
    const picked = input.baseEffort;
    const effort: ActiveReasoningEffort =
      picked === "xhigh" ||
      picked === "high" ||
      picked === "medium" ||
      picked === "low"
        ? picked
        : input.selectedModelId === NEON
          ? "high"
          : "low";
    return {
      modelId: input.selectedModelId,
      reasoningEffort: effort,
      escalated: false,
    };
  }
  const effectiveSelectedId =
    input.selectedModelId === "auto" ? HYDROGEN : input.selectedModelId;
  const { escalate } = isResearchOrHardTurn(
    input.userText,
    input.requestedTools
  );

  const normalizedBase: ActiveReasoningEffort =
    input.baseEffort === "xhigh"
      ? "xhigh"
      : input.baseEffort === "high"
        ? "high"
        : input.baseEffort === "medium"
          ? "medium"
          : input.baseEffort === "low"
            ? "low"
            : effectiveSelectedId === NEON
              ? "high"
              : effectiveSelectedId === HYDROGEN
                ? "low"
                : "medium";

  if (!escalate) {
    // When Neon is explicitly selected, keep default HIGH on non-tool turns and
    // use MEDIUM on latency-sensitive multi-step tool turns.
    if (effectiveSelectedId === NEON) {
      const neonEffort: ActiveReasoningEffort =
        input.requestedTools.length > 0 && input.baseEffort !== "low"
          ? "medium"
          : normalizedBase;
      return {
        modelId: NEON,
        reasoningEffort: neonEffort,
        escalated: false,
      };
    }
    const everydayEffort: ActiveReasoningEffort =
      effectiveSelectedId === HYDROGEN && !input.baseEffort
        ? "low"
        : normalizedBase;
    return {
      modelId: effectiveSelectedId,
      reasoningEffort: everydayEffort,
      escalated: false,
    };
  }

  let targetModel = effectiveSelectedId;
  let escalated = false;

  if (targetModel === HYDROGEN && input.availableModelIds.includes(NEON)) {
    targetModel = NEON;
    escalated = true;
  }

  const isLatencySensitiveToolTurn = input.requestedTools.length > 0;
  const needsHighEffort =
    DEEP_PROOF_PATTERN.test(input.userText) &&
    !input.requestedTools.includes("webSearch");

  const targetEffort: ActiveReasoningEffort = needsHighEffort
    ? "high"
    : isLatencySensitiveToolTurn
      ? "medium"
      : targetModel === NEON
        ? "high"
        : input.baseEffort === "high"
          ? "high"
          : "medium";

  if (targetEffort !== normalizedBase) {
    escalated = true;
  }

  return {
    modelId: targetModel,
    reasoningEffort: targetEffort,
    escalated,
  };
}

import { GeminiClient, sha256Hex } from "../ai/geminiClient.ts";
import { priceE6, WEI_PER_HBAR } from "../amm.ts";
import type { PerpetuaServiceConfig } from "../config.ts";
import type { PerpetuaDatabase } from "../db/index.ts";
import type { PerpetuaHederaClient } from "../hedera/client.ts";
import { extractJsonObject } from "../jury/index.ts";
import type {
  AnnotatedSentence,
  ClaimView,
  GeneratedPageRecord,
  MarketView,
} from "../types.ts";

function confidenceBand(e6: number): "high" | "contested" | "low" {
  if (e6 >= 650_000) return "high";
  if (e6 <= 350_000) return "low";
  return "contested";
}

function buildMarketSnapshot(claim: ClaimView, market: MarketView) {
  const prices = priceE6(BigInt(market.yes_reserve), BigInt(market.no_reserve));
  return {
    claim_id: claim.id,
    text: claim.text,
    category: claim.category,
    evidence_uris: claim.evidence_uris,
    epoch: market.epoch,
    status: market.status,
    yes_price_e6: prices.yes,
    no_price_e6: prices.no,
    yes_reserve: market.yes_reserve,
    no_reserve: market.no_reserve,
    verdict: market.verdict,
  };
}

function buildPagePrompt(snapshot: ReturnType<typeof buildMarketSnapshot>): string {
  const yesPct = (snapshot.yes_price_e6 / 10_000).toFixed(1);
  return [
    "Write a concise, neutral encyclopedia entry for this Hedera prediction-market claim.",
    `Claim: ${snapshot.text}`,
    `Category: ${snapshot.category}`,
    `Evidence URIs: ${snapshot.evidence_uris.join(", ") || "none"}`,
    `Current Market Consensus: ${yesPct}% YES (Status: ${snapshot.status}, Verdict: ${snapshot.verdict ?? "pending"}).`,
    'Output strictly valid JSON: {"summary":"1-2 sentences","markdown":"full article markdown","sentences":[{"text":"sentence","confidenceE6":0-1000000,"citation":"optional url"}]}',
  ].join("\n");
}

function computeDeterministicPageHash(
  snapshotJson: string,
  prompt: string,
  model: string,
): string {
  return sha256Hex(`${snapshotJson}|${prompt}|${model}`);
}

function synthesizeTemplatePage(snapshot: ReturnType<typeof buildMarketSnapshot>): {
  summary: string;
  markdown: string;
  sentences: AnnotatedSentence[];
} {
  const yesPct = (snapshot.yes_price_e6 / 10_000).toFixed(1);
  const depth = Number(
    (BigInt(snapshot.yes_reserve) + BigInt(snapshot.no_reserve)) / WEI_PER_HBAR,
  ).toFixed(2);
  const primaryUri = snapshot.evidence_uris[0];

  const summary = `Market-implied YES probability stands at ${yesPct}% (${snapshot.status}) on Hedera.`;
  const s1: AnnotatedSentence = {
    text: `Perpetua's live Hedera binary market currently prices "${snapshot.text}" at ${yesPct}% YES in epoch ${snapshot.epoch}.`,
    confidenceE6: snapshot.yes_price_e6,
    band: confidenceBand(snapshot.yes_price_e6),
  };
  const s2: AnnotatedSentence = {
    text: primaryUri
      ? `Primary evidence cited for this claim references ${primaryUri}, continuously evaluated by autonomous AI trading agents and the Hedera jury.`
      : "No primary external URI was attached; market odds reflect trader and AI agent conviction.",
    confidenceE6: snapshot.yes_price_e6,
    band: confidenceBand(snapshot.yes_price_e6),
    citation: primaryUri,
  };
  const s3Conf =
    snapshot.verdict === "True" || snapshot.verdict === "False" ? 920_000 : 500_000;
  const s3: AnnotatedSentence = {
    text:
      snapshot.status === "Open"
        ? `Combined YES/NO CPMM liquidity totals approximately ${depth} HBAR; any participant or autonomous agent may escalate disputed odds with an HBAR bond.`
        : `Market status is ${snapshot.status} (verdict: ${snapshot.verdict ?? "pending"}).`,
    confidenceE6: s3Conf,
    band: confidenceBand(s3Conf),
  };

  const sentences = [s1, s2, s3];
  return {
    summary,
    markdown: sentences.map((s) => s.text).join("\n\n"),
    sentences,
  };
}

export class PageGeneratorService {
  private readonly config: PerpetuaServiceConfig;
  private readonly db: PerpetuaDatabase;
  private readonly hederaClient: PerpetuaHederaClient;
  private readonly geminiClient: GeminiClient;

  constructor(
    config: PerpetuaServiceConfig,
    db: PerpetuaDatabase,
    hederaClient: PerpetuaHederaClient,
    geminiClient: GeminiClient,
  ) {
    this.config = config;
    this.db = db;
    this.hederaClient = hederaClient;
    this.geminiClient = geminiClient;
  }

  async generateAndPublishPage(
    claim: ClaimView,
    market: MarketView,
    opts?: { submitOnChain?: boolean },
  ): Promise<GeneratedPageRecord> {
    const snapshot = buildMarketSnapshot(claim, market);
    const snapshotJson = JSON.stringify(snapshot);
    const prompt = buildPagePrompt(snapshot);
    const promptHash = sha256Hex(prompt);
    const plannedModel = this.geminiClient.hasApiKey()
      ? this.config.pageModel
      : "local-template-fallback";
    const plannedHash = computeDeterministicPageHash(snapshotJson, prompt, plannedModel);

    const canPublish = (mode: GeneratedPageRecord["mode"]): boolean => {
      if (opts?.submitOnChain === false) return false;
      if (!this.hederaClient.isConfigured() || !this.hederaClient.hasResolverSigner()) {
        return false;
      }
      if (this.config.networkId === "mainnet" && !this.config.allowUnverifiedFallback) {
        return mode === "gemini-ai";
      }
      return true;
    };

    const existing = this.db.getLatestGeneratedPage(claim.id);
    if (existing && existing.page_hash === plannedHash) {
      if (claim.page_hash !== plannedHash && canPublish(existing.mode)) {
        existing.submitted_tx_hash = await this.hederaClient.setPageHash(
          claim.id,
          plannedHash,
        );
      }
      return existing;
    }

    let summary = "";
    let markdown = "";
    let sentences: AnnotatedSentence[] = [];
    let mode: GeneratedPageRecord["mode"] = "local-template-fallback";
    let resolvedModel = "local-template-fallback";

    if (this.geminiClient.hasApiKey()) {
      try {
        const res = await this.geminiClient.generateContent({
          model: this.config.pageModel,
          systemPrompt:
            "You write neutral, rigorous encyclopedia articles whose epistemic hedging mirrors live prediction-market odds on Hedera. Output strictly valid JSON.",
          userPrompt: prompt,
          temperature: 0.2,
          maxOutputTokens: 2048,
          jsonMode: true,
        });
        const parsed = extractJsonObject<{
          summary?: string;
          markdown?: string;
          sentences?: Array<{
            text?: string;
            confidenceE6?: number;
            citation?: string;
          }>;
        }>(res.content);
        if (
          parsed?.markdown &&
          Array.isArray(parsed.sentences) &&
          parsed.sentences.length > 0
        ) {
          mode = "gemini-ai";
          resolvedModel = this.config.pageModel;
          summary =
            typeof parsed.summary === "string" && parsed.summary.trim()
              ? parsed.summary.trim()
              : `Market-implied YES probability ${(snapshot.yes_price_e6 / 10_000).toFixed(1)}% (${market.status}).`;
          markdown = parsed.markdown.trim();
          sentences = parsed.sentences
            .filter((s) => typeof s.text === "string" && s.text.trim().length > 0)
            .map((s) => {
              const conf = Math.max(
                0,
                Math.min(
                  1_000_000,
                  Math.round(Number(s.confidenceE6 ?? snapshot.yes_price_e6)),
                ),
              );
              return {
                text: s.text!.trim(),
                confidenceE6: conf,
                band: confidenceBand(conf),
                citation:
                  typeof s.citation === "string" ? s.citation.trim() : undefined,
              };
            });
        }
      } catch {
        // Fallback below
      }
    }

    if (sentences.length === 0) {
      const synth = synthesizeTemplatePage(snapshot);
      summary = synth.summary;
      markdown = synth.markdown;
      sentences = synth.sentences;
      mode = "local-template-fallback";
      resolvedModel = "local-template-fallback";
    }

    const pageHash =
      resolvedModel === plannedModel
        ? plannedHash
        : computeDeterministicPageHash(snapshotJson, prompt, resolvedModel);

    let submittedTxHash: string | null = null;
    if (claim.page_hash !== pageHash && canPublish(mode)) {
      submittedTxHash = await this.hederaClient.setPageHash(claim.id, pageHash);
    }

    const record: GeneratedPageRecord = {
      claim_id: claim.id,
      epoch: market.epoch,
      yes_price_e6: snapshot.yes_price_e6,
      no_price_e6: snapshot.no_price_e6,
      snapshot_json: snapshotJson,
      prompt,
      prompt_hash: promptHash,
      model: resolvedModel,
      summary,
      markdown,
      sentences,
      page_hash: pageHash,
      mode,
      submitted_tx_hash: submittedTxHash,
      created_at: Date.now(),
    };

    record.id = this.db.saveGeneratedPage(record);
    return record;
  }
}

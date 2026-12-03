import crypto from "node:crypto";

export interface GeminiMessage {
  role: "system" | "user";
  content: string;
}

export interface GeminiCompletionParams {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
}

export interface GeminiCompletionResult {
  model: string;
  content: string;
  rawRequest: string;
  rawResponse: string;
  requestHash: string;
  responseHash: string;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export class GeminiClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: {
    apiKey: string;
    baseUrl?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = opts.apiKey;
    this.baseUrl = (
      opts.baseUrl || "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  hasApiKey(): boolean {
    return this.apiKey.trim().length > 0;
  }

  async generateContent(
    params: GeminiCompletionParams,
  ): Promise<GeminiCompletionResult> {
    if (!this.hasApiKey()) {
      throw new Error("GOOGLE_API_KEY / GEMINI_API_KEY is not configured");
    }

    const payload: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: params.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: params.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: params.temperature ?? 0.2,
        maxOutputTokens: params.maxOutputTokens ?? 2048,
        ...(params.jsonMode !== false
          ? { responseMimeType: "application/json" }
          : {}),
      },
    };

    const rawRequest = JSON.stringify(payload);
    const requestHash = sha256Hex(rawRequest);
    const url = `${this.baseUrl}/models/${encodeURIComponent(params.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: rawRequest,
      signal: AbortSignal.timeout(35_000),
    });

    const rawRespBuffer = Buffer.from(await res.arrayBuffer());
    const rawResponse = rawRespBuffer.toString("utf8");
    const responseHash = sha256Hex(rawRespBuffer);

    if (!res.ok) {
      throw new Error(
        `Gemini API failed (${res.status}) for ${params.model}: ${rawResponse.slice(0, 300)}`,
      );
    }

    const parsed = JSON.parse(rawResponse) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const parts = parsed.candidates?.[0]?.content?.parts ?? [];
    // Filter out Gemini 2.5 thinking-trace parts so JSON parsing sees only the final answer
    const content = parts
      .filter((p) => typeof p.text === "string" && !p.thought)
      .map((p) => p.text!)
      .join("")
      .trim();

    return {
      model: params.model,
      content,
      rawRequest,
      rawResponse,
      requestHash,
      responseHash,
    };
  }
}

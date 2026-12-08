import { config } from "../config.js";

export type ChatMessage = { role: "user" | "assistant"; content: string };

// LLM router tiers: "fast" for live conversation (low latency, cheap),
// "smart" for grading where quality matters more than speed.
export type Tier = "fast" | "smart";

// One small interface for every LLM provider, so the rest of the app never
// depends on a specific vendor. "mock" lets the app run with no API key.
export interface LlmProvider {
  name: string;
  complete(system: string, messages: ChatMessage[], maxTokens?: number, tier?: Tier): Promise<string>;
}

class AnthropicProvider implements LlmProvider {
  name = "anthropic";
  async complete(system: string, messages: ChatMessage[], maxTokens = 600, tier: Tier = "fast") {
    const model = tier === "smart" ? config.anthropicSmartModel : config.anthropicFastModel;
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": config.anthropicKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
    });
    if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
    const data: any = await res.json();
    return (data.content ?? []).map((b: any) => b.text ?? "").join("").trim();
  }
}

class OpenAIProvider implements LlmProvider {
  name = "openai";
  async complete(system: string, messages: ChatMessage[], maxTokens = 600, tier: Tier = "fast") {
    const model = tier === "smart" ? config.openaiSmartModel : config.openaiFastModel;
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.openaiKey}` },
      body: JSON.stringify({
        model,
        max_completion_tokens: maxTokens,
        messages: [{ role: "system", content: system }, ...messages],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI API ${res.status}: ${await res.text()}`);
    const data: any = await res.json();
    return (data.choices?.[0]?.message?.content ?? "").trim();
  }
}

// Rule-based stand-in used when no API key is configured (and in tests).
export class MockProvider implements LlmProvider {
  name = "mock";
  async complete(system: string, messages: ChatMessage[]) {
    const last = messages[messages.length - 1]?.content.toLowerCase() ?? "";
    if (system.includes("RETURN_JSON")) return "{}"; // scorecard falls back to heuristics
    if (system.includes("TAILOR_HINT")) return "";   // hint falls back to the stored hint text
    if (/complexit|big o|o\(/.test(last)) return "Good question to think about. Walk me through the time and space complexity of your current approach, line by line.";
    if (/done|finished|submit/.test(last)) return "Nice. Before we wrap up: what edge cases did you test, and could you do better on time or memory?";
    if (/stuck|don't know|dont know|help/.test(last)) return "That's okay. Start from a brute-force idea and tell me its complexity. Then we can look for the bottleneck. You can also press Hint.";
    if (/input|constraint|range|negative|empty/.test(last)) return "Assume the input exactly matches the format in the statement and stays within the given limits. What edge cases does that leave you with?";
    return "Okay. Explain your approach in a few sentences before you code it. What is the main idea, and what is its complexity?";
  }
}

export function getProvider(): LlmProvider {
  if (config.aiProvider === "anthropic" && config.anthropicKey) return new AnthropicProvider();
  if (config.aiProvider === "openai" && config.openaiKey) return new OpenAIProvider();
  return new MockProvider();
}

// Pulls the first JSON object out of a model reply (models sometimes wrap JSON in text).
export function extractJson(text: string): any | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

// LLM adapter. Swap with LLM_PROVIDER. Every call returns schema-validated JSON.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { env } from "../config";
import { AppError } from "../errors";

export type Effort = "low" | "medium" | "high";

export type LlmRequest<T> = {
  task: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  effort: Effort;
  maxTokens?: number;
  /** deterministic result used by the mock adapter (offline dev / tests) */
  mock: () => T;
};

export interface LlmAdapter {
  id: string;
  generate<T>(req: LlmRequest<T>): Promise<T>;
}

class AnthropicLlm implements LlmAdapter {
  id = "anthropic";
  private client = new Anthropic({ maxRetries: 2, timeout: 180_000 });

  async generate<T>(req: LlmRequest<T>): Promise<T> {
    const started = Date.now();
    let res;
    try {
      res = await this.client.beta.messages.parse({
        model: env.llmModel,
        max_tokens: req.maxTokens ?? 16000,
        // Server-side refusal fallback: if the model declines for policy
        // reasons, the API retries on the default fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: req.prompt }],
        output_config: { format: betaZodOutputFormat(req.schema), effort: req.effort },
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
        throw new AppError("CONFIG", { detail: `anthropic auth: ${e.message}` });
      }
      if (e instanceof Anthropic.APIError) {
        throw new AppError("LLM_FAILED", { detail: `anthropic ${req.task} ${e.status}: ${e.message}` });
      }
      throw new AppError("LLM_FAILED", { detail: `anthropic ${req.task}: ${String(e)}` });
    }
    if (process.env.NODE_ENV !== "production") {
      console.log(`[llm] ${req.task} ${Date.now() - started}ms in=${res.usage.input_tokens} out=${res.usage.output_tokens} stop=${res.stop_reason}`);
    }
    if (res.stop_reason === "refusal") {
      throw new AppError("LLM_FAILED", { detail: `anthropic ${req.task}: refusal ${res.stop_details?.category ?? ""}` });
    }
    if (res.stop_reason === "max_tokens") {
      throw new AppError("LLM_FAILED", { detail: `anthropic ${req.task}: hit max_tokens` });
    }
    if (res.parsed_output == null) {
      throw new AppError("LLM_FAILED", { detail: `anthropic ${req.task}: no parsed output` });
    }
    return res.parsed_output as T;
  }
}

class MockLlm implements LlmAdapter {
  id = "mock";
  async generate<T>(req: LlmRequest<T>): Promise<T> {
    await new Promise((r) => setTimeout(r, 100));
    return req.schema.parse(req.mock());
  }
}

let llm: LlmAdapter | null = null;
export function llmAdapter(): LlmAdapter {
  if (!llm) llm = env.llmProvider === "anthropic" ? new AnthropicLlm() : new MockLlm();
  return llm;
}

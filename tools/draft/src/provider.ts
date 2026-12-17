import { POS_VALUES, type EntryPayload } from "@mool/schema";
import type {
  DraftProvider,
  DraftProviderRequest,
  DraftProviderResponse,
  JsonMode,
  OfficialHintRecord,
  ReasoningEffort,
} from "./types.js";

// --- COINAGE POLICY (Option A: allow established naturalized Devanagari loanwords when no attested Hindi term exists; replace this block to switch to Option B) ---
const COINAGE_POLICY_BLOCK = [
  "Coinage policy (Option A): Forbid invented calques (e.g., never coin 'सार्वजनिक यात्री वाहन', 'जाल अवलोकनकर्ता', 'छायाचित्र यंत्र', 'रेखीय संकेत', or 'आवेशक').",
  "Prefer attested standard Hindi terms whenever they exist in real usage (e.g., खाता, संतुलन, अधिकोष, विद्युत कोश, रोगी वाहन, अनुप्रयोग, आरक्षण, बीजक, विज्ञापन, प्रमाणपत्र).",
  "When no attested non-loan Hindi term exists in real usage for a modern tech/transport concept, use the established naturalized Devanagari loanword (e.g., बस, कैमरा, ब्राउज़र, बारकोड, ब्लूटूथ, चार्जर) as formal_hindi.devanagari and omit that word from also_heard.",
  "Few-shot examples:",
  '1) Attested formal noun ("account"): {"payload":{"schema_version":1,"headword":"account","senses":[{"sense_id":"s1","sense_order":1,"pos":"noun","english_gloss":"a financial record or bank account","formal_hindi":{"devanagari":"खाता","transliteration_simple":"khata","gender":"m"},"alt_formal_hindi":[{"devanagari":"लेखा","transliteration_simple":"lekha","gender":"m"}],"also_heard":[{"devanagari":"अकाउंट","roman":"account","kind":"english_loan","note":"Very common in urban banking."},{"devanagari":"हिसाब","roman":"hisaab","kind":"everyday","note":"Common for everyday expenses."}],"example":{"hindi_devanagari":"उसने अधिकोष में नया खाता खोला।","hindi_transliteration_simple":"usne adhikosh mein naya khata khola.","english":"He opened a new account at the bank."},"usage_note":"Standard term for a bank or ledger account."}]},"draftConfidence":"high","reviewerFlag":null}',
  '2) Modern loanword noun ("camera"): {"payload":{"schema_version":1,"headword":"camera","senses":[{"sense_id":"s1","sense_order":1,"pos":"noun","english_gloss":"a device for taking photographs or recording video","formal_hindi":{"devanagari":"कैमरा","transliteration_simple":"camera","gender":"m"},"alt_formal_hindi":[],"also_heard":[],"example":{"hindi_devanagari":"यह नया कैमरा बहुत हल्का है।","hindi_transliteration_simple":"yah naya camera bahut halka hai.","english":"This new camera is very light."},"usage_note":"Naturalized loanword; universally used in Hindi."}]},"draftConfidence":"high","reviewerFlag":null}',
].join("\n");
// --- END COINAGE POLICY ---

const SYSTEM_PROMPT = [
  "You are a bilingual English-to-Hindi lexicographer building Mool, an open CC BY-SA 4.0 everyday dictionary.",
  'Return strictly a JSON object with keys "payload", "draftConfidence" ("high" | "medium" | "low"), and "reviewerFlag" (string or null).',
  "Schema rules for payload: schema_version: 1, headword, senses (1-3 genuinely everyday senses only, sense_id s1..s3, sense_order 1..3, pos, english_gloss, formal_hindi {devanagari, transliteration_simple, gender: 'm'|'f'|'mf' for nouns else null}, alt_formal_hindi, also_heard [{devanagari, roman, kind: 'everyday'|'english_loan', note}], example {hindi_devanagari, hindi_transliteration_simple, english}, usage_note).",
  `Allowed pos values (strictly one of): ${POS_VALUES.join(", ")}. Map numerals and determiners (articles, demonstratives, quantifiers) to 'adjective' (or 'pronoun' when standalone) and modal/auxiliary verbs to 'verb'; never emit 'numeral', 'determiner', or 'modal'.`,
  "alt_formal_hindi shape: Array of {devanagari, transliteration_simple, gender} (same gender rule as formal_hindi: 'm'|'f'|'mf' for nouns, null for non-nouns) or [] — never null, never strings.",
  "also_heard uniqueness: also_heard[].devanagari must differ from formal_hindi.devanagari AND from every alt_formal_hindi[].devanagari; if the formal term is already the sole everyday word, return also_heard: [].",
  "English-only prose: Write english_gloss, usage_note, also_heard[].note, example.english, and reviewerFlag strictly in English (you may quote a Hindi word in Devanagari inside English prose, but never write full sentences or notes in Hindi).",
  "Plain-ASCII transliteration: Use plain ASCII only (zero IAST diacritics such as ā ī ū ṛ ṣ ṭ ḍ ṇ ś ṃ; only characters 0x20-0x7E) for transliteration_simple, hindi_transliteration_simple, and also_heard[].roman. Use lowercase and a consistent scheme ('aa' for आ only where helpful or plain 'a', 'sh' for श/ष, 'ch'/'chh', 'gya'/'jya' not 'jna', consistent 'v'/'w'), and end hindi_transliteration_simple with '.'.",
  "Sense discipline: Emit 1-3 genuinely everyday senses only; emit 1 sense when only 1 sense is everyday. Explicitly ignore rare, archaic, historical, military, legal, or niche technical glosses in Kaikki hints.",
  "Formal Hindi rules: standard Devanagari only (no Latin chars/digits/URLs/HTML), natural formal Hindi example sentence containing zero english_loan forms and zero Latin characters.",
  "Rule A (Primary guide): For each everyday sense's formal_hindi.devanagari, prefer an attested candidate from the CSTT / IITB Hindi WordNet list whenever one accurately fits that sense (Both > CSTT for formal/official/modern > IITB Hindi WordNet for general everyday).",
  "Rule B (No Hinglish when attested term exists): Put everyday spoken equivalents in also_heard[kind='everyday'] and loanwords in also_heard[kind='english_loan'].",
  "Rule C (No forced wrong-domain match): If reference candidates only contain a hyper-specialized technical/archaic term that does not fit the everyday sense, choose the accurate standard formal Hindi term instead.",
  "Rule D (Original prose only): Write original english_gloss, example sentences, and usage_note; never copy text from any reference glossary.",
  COINAGE_POLICY_BLOCK,
].join("\n");

export type FakeProviderHook = (
  req: DraftProviderRequest,
  base: DraftProviderResponse,
) => DraftProviderResponse;

export class FakeDraftProvider implements DraftProvider {
  readonly name = "fake";
  private readonly hook: FakeProviderHook | undefined;
  constructor(hook?: FakeProviderHook) {
    this.hook = hook;
  }

  async generate(req: DraftProviderRequest): Promise<DraftProviderResponse> {
    const payload: EntryPayload = {
      schema_version: 1,
      headword: req.headword,
      senses: [
        {
          sense_id: "s1",
          sense_order: 1,
          pos: "noun",
          english_gloss: `Common everyday meaning of ${req.headword}`,
          formal_hindi: { devanagari: "शब्द", transliteration_simple: "shabd", gender: "m" },
          alt_formal_hindi: [],
          also_heard: [],
          example: {
            hindi_devanagari: "यह शब्द बहुत उपयोगी है।",
            hindi_transliteration_simple: "yah shabd bahut upyogi hai.",
            english: `The word ${req.headword} is very useful.`,
          },
          usage_note: "Generated by fake provider.",
        },
      ],
    };
    const base: DraftProviderResponse = {
      payload,
      draftConfidence: "high",
      reviewerFlag: null,
      authorModel: "fake-provider@v1",
    };
    return this.hook ? this.hook(req, base) : base;
  }
}

export function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

export function formatOfficialCandidatesBlock(hint?: OfficialHintRecord): string {
  if (!hint?.candidates?.length) return "";
  const has = (s: OfficialHintRecord["candidates"][number], src: "cstt" | "iitb_hindi_wordnet") =>
    s.sources.includes(src);
  const both = hint.candidates.filter((c) => has(c, "cstt") && has(c, "iitb_hindi_wordnet"));
  const csttOnly = hint.candidates.filter((c) => has(c, "cstt") && !has(c, "iitb_hindi_wordnet"));
  const hwnOnly = hint.candidates
    .filter((c) => has(c, "iitb_hindi_wordnet") && !has(c, "cstt"))
    .slice(0, 12);
  const lines = ["OFFICIAL REFERENCE CANDIDATES:"];
  if (both.length)
    lines.push(`- Both CSTT & IITB Hindi WordNet: ${both.map((c) => c.devanagari).join(", ")}`);
  if (csttOnly.length) lines.push(`- CSTT only: ${csttOnly.map((c) => c.devanagari).join(", ")}`);
  if (hwnOnly.length)
    lines.push(`- IITB Hindi WordNet only: ${hwnOnly.map((c) => c.devanagari).join(", ")}`);
  return lines.join("\n");
}

function buildUserPrompt(req: DraftProviderRequest): string {
  const parts = [
    `Draft a Mool Entry JSON object with keys "payload" (EntryPayload, schema_version: 1, headword "${req.headword}"), "draftConfidence" ("high" | "medium" | "low"), and "reviewerFlag" (string or null).`,
  ];
  const officialBlock = formatOfficialCandidatesBlock(req.officialHint);
  if (officialBlock) parts.push(officialBlock);
  const kaikkiCands = req.kaikkiHint?.hindi_candidates ?? req.officialHint?.kaikki_candidates ?? [];
  if (kaikkiCands.length || req.kaikkiHint?.glosses?.length) {
    const kLines = ["Secondary Wiktionary/Kaikki hints:"];
    if (kaikkiCands.length) kLines.push(`- Hindi candidates: ${kaikkiCands.join(", ")}`);
    if (req.kaikkiHint?.glosses?.length)
      kLines.push(`- Glosses: ${req.kaikkiHint.glosses.slice(0, 4).join("; ")}`);
    parts.push(kLines.join("\n"));
  }
  if (req.attestationNote) parts.push(req.attestationNote);
  if (req.lintErrors.length) parts.push(`Fix lint errors:\n- ${req.lintErrors.join("\n- ")}`);
  return parts.join("\n\n");
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 60_000);
  const ts = Date.parse(header);
  return Number.isFinite(ts) ? Math.min(Math.max(0, ts - Date.now()), 60_000) : null;
}

export class QuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExceededError";
  }
}

export class ProviderResponseError extends Error {
  readonly ms: number;
  readonly usage?: Record<string, unknown>;
  constructor(message: string, ms: number, usage?: Record<string, unknown>) {
    super(message);
    this.name = "ProviderResponseError";
    this.ms = ms;
    if (usage) this.usage = usage;
  }
}

export interface HttpProviderConfig {
  apiUrl: string;
  model: string;
  apiKey?: string;
  jsonMode?: JsonMode;
  reasoningEffort?: ReasoningEffort;
  maxHttpRetries?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HttpChatDraftProvider implements DraftProvider {
  readonly name = "http";
  private readonly cfg: HttpProviderConfig;
  private disableResponseFormat = false;
  constructor(cfg: HttpProviderConfig) {
    this.cfg = cfg;
    this.disableResponseFormat = cfg.jsonMode === "prompt";
  }

  private async postWithBackoff(prompt: string): Promise<Response> {
    const fetchFn = this.cfg.fetchFn ?? fetch;
    const sleepFn = this.cfg.sleepFn ?? defaultSleep;
    const maxRetries = this.cfg.maxHttpRetries ?? 4;
    const jsonMode = this.cfg.jsonMode ?? "auto";
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.cfg.apiKey) headers["authorization"] = `Bearer ${this.cfg.apiKey}`;

    for (let attempt = 0; ; attempt++) {
      const sendFormat = !this.disableResponseFormat && jsonMode !== "prompt";
      const body: Record<string, unknown> = {
        model: this.cfg.model,
        temperature: 0.2,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
      };
      if (sendFormat) body["response_format"] = { type: "json_object" };
      if (this.cfg.reasoningEffort) body["reasoning_effort"] = this.cfg.reasoningEffort;

      const res = await fetchFn(this.cfg.apiUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      if (res.ok) return res;
      if (res.status === 400 && sendFormat && jsonMode === "auto") {
        const errText = await res.text().catch(() => "");
        if (!errText || /response_format|json_object|unsupported/i.test(errText)) {
          this.disableResponseFormat = true;
          continue;
        }
        throw new Error(`Provider HTTP 400`);
      }
      if (res.status === 429) {
        const errText = await res.text().catch(() => "");
        if (/quota|insufficient[_ ](?:quota|balance|credit)|budget|billing/i.test(errText)) {
          throw new QuotaExceededError(`Provider HTTP 429 (quota): ${errText.slice(0, 200)}`);
        }
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryMs =
          parseRetryAfterMs(res.headers.get("retry-after")) ??
          Math.min(1000 * 2 ** attempt, 30_000) + Math.floor(Math.random() * 250);
        await sleepFn(retryMs);
        continue;
      }
      throw new Error(`Provider HTTP ${res.status}`);
    }
  }

  async generate(req: DraftProviderRequest): Promise<DraftProviderResponse> {
    const t0 = Date.now();
    const res = await this.postWithBackoff(buildUserPrompt(req));
    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: Record<string, unknown>;
    };
    const ms = Date.now() - t0;
    const fail = (message: string) => new ProviderResponseError(message, ms, body.usage);
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw fail("Provider response missing message content");
    let parsed: Partial<DraftProviderResponse>;
    try {
      parsed = JSON.parse(stripJsonFences(content)) as Partial<DraftProviderResponse>;
    } catch (err) {
      throw fail(err instanceof Error ? err.message : String(err));
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.payload ||
      typeof parsed.payload !== "object"
    )
      throw fail("Provider response missing payload");
    return {
      payload: parsed.payload,
      draftConfidence: parsed.draftConfidence ?? "medium",
      reviewerFlag: parsed.reviewerFlag ?? null,
      authorModel: `${this.cfg.model}@draft-v3`,
      ms,
      ...(body.usage ? { usage: body.usage } : {}),
    };
  }
}

export function normalizeChatCompletionsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

export function isLoopbackUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function createProviderFromEnv(
  env: Record<string, string | undefined> = process.env,
  override?: string,
): DraftProvider {
  const mode = (override ?? env["MOOL_DRAFT_PROVIDER"] ?? "fake").trim().toLowerCase();
  if (mode === "fake") return new FakeDraftProvider();
  if (mode === "http") {
    const explicitUrl = env["MOOL_DRAFT_API_URL"]?.trim();
    const gatewayUrl = env["LITELLM_BASE_URL"]?.trim();
    const apiUrl = explicitUrl || (gatewayUrl ? normalizeChatCompletionsUrl(gatewayUrl) : "");
    const model = env["MOOL_DRAFT_MODEL"]?.trim();
    const apiKey = (explicitUrl ? env["MOOL_DRAFT_API_KEY"] : env["LITELLM_API_KEY"])?.trim() ?? "";
    if (!apiUrl || !model) {
      throw new Error(
        "MOOL_DRAFT_API_URL (or LITELLM_BASE_URL) and MOOL_DRAFT_MODEL are required for http provider",
      );
    }
    if (!apiKey && !isLoopbackUrl(apiUrl)) {
      throw new Error(
        explicitUrl
          ? "MOOL_DRAFT_API_KEY is required with non-loopback MOOL_DRAFT_API_URL"
          : "LITELLM_API_KEY is required with non-loopback LITELLM_BASE_URL",
      );
    }
    const rawJsonMode = (env["MOOL_DRAFT_JSON_MODE"] ?? "auto").trim().toLowerCase();
    if (rawJsonMode !== "auto" && rawJsonMode !== "json_object" && rawJsonMode !== "prompt") {
      throw new Error(`Invalid MOOL_DRAFT_JSON_MODE: ${rawJsonMode}`);
    }
    const rawEffort = env["MOOL_DRAFT_REASONING_EFFORT"]?.trim().toLowerCase();
    let reasoningEffort: ReasoningEffort | undefined;
    if (rawEffort) {
      if (
        rawEffort !== "none" &&
        rawEffort !== "low" &&
        rawEffort !== "medium" &&
        rawEffort !== "high"
      ) {
        throw new Error(`Invalid MOOL_DRAFT_REASONING_EFFORT: ${rawEffort}`);
      }
      reasoningEffort = rawEffort;
    }
    return new HttpChatDraftProvider({
      apiUrl,
      model,
      apiKey,
      jsonMode: rawJsonMode,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
  }
  throw new Error(`Unknown draft provider: ${mode}`);
}

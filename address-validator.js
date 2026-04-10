!/usr/bin/env node
/**
 * Address Validation Pipeline
 * LLM parsing → Postal API verification → LLM interpretation
 *
 * Dependencies: none (uses fetch)
 * Runtime: Node 18+ or any modern browser
 *
 * Replace the placeholder API keys with your own before running.
 */

require("dotenv").config();

// ── Config ──────────────────────────────────────────────────────────────────

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_MODEL = "claude-sonnet-4-6";

// SmartyStreets (https://www.smarty.com/docs/cloud/us-street-api)
const SMARTY_AUTH_ID = process.env.SMARTY_AUTH_ID;
const SMARTY_AUTH_TOKEN = process.env.SMARTY_AUTH_TOKEN;

// ── Validate environment ─────────────────────────────────────────────────────
const missing = ["ANTHROPIC_API_KEY", "SMARTY_AUTH_ID", "SMARTY_AUTH_TOKEN"].filter(
  (k) => !process.env[k]
);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  console.error("Copy .env.example to .env and fill in the values.");
  process.exit(1);
}

// ── Step 1: LLM Address Parser ──────────────────────────────────────────────
// Extracts structured address components from messy free-text input.

async function parseAddressWithLLM(rawInput) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 512,
      system: `You are an address parsing assistant. Extract structured US address 
components from the user's free-text input.

Return ONLY valid JSON — no markdown fences, no commentary. Schema:
{
  "street": "string",
  "unit": "string or null",
  "city": "string",
  "state": "string (2-letter abbreviation)",
  "zip": "string (5 or 9 digit) or null",
  "confidence": "high | medium | low",
  "notes": "string or null — any ambiguity you noticed"
}

If the input is clearly not an address, return: { "error": "Not a recognizable address" }`,
      messages: [{ role: "user", content: rawInput }],
    }),
  });

  const data = await res.json();
  const text = data.content?.map((b) => b.text || "").join("") || "";
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}

// ── Step 2: Postal API Validation ───────────────────────────────────────────
// Checks the parsed address against the USPS database via SmartyStreets.
// Falls back to a local mock if no API credentials are configured.

async function validateWithPostalAPI(parsed) {
  // ── Real SmartyStreets call ──
  if (SMARTY_AUTH_ID && SMARTY_AUTH_TOKEN) {
    const params = new URLSearchParams({
      "auth-id": SMARTY_AUTH_ID,
      "auth-token": SMARTY_AUTH_TOKEN,
      street: parsed.street,
      city: parsed.city,
      state: parsed.state,
      zipcode: parsed.zip || "",
    });

    const res = await fetch(
      `https://us-street.api.smarty.com/street-address?${params}`
    );
    const results = await res.json();

    if (!results.length) {
      return { valid: false, reason: "Address not found in USPS database" };
    }

    const match = results[0];
    return {
      valid: true,
      deliverable: match.analysis.dpv_match_code === "Y",
      standardized: {
        street: match.delivery_line_1,
        city: match.components.city_name,
        state: match.components.state_abbreviation,
        zip: `${match.components.zipcode}-${match.components.plus4_code}`,
      },
      metadata: {
        rdi: match.metadata.rdi, // "Residential" | "Commercial"
        lat: match.metadata.latitude,
        lon: match.metadata.longitude,
      },
    };
  }

  // ── Mock fallback (no API keys) ──
  console.log("  ⚠  No SmartyStreets credentials — using mock validation");
  await new Promise((r) => setTimeout(r, 300));

  const fake = ["123 fake st", "000 nowhere"];
  if (fake.some((f) => parsed.street?.toLowerCase().includes(f))) {
    return { valid: false, reason: "Address not found in USPS database" };
  }

  return {
    valid: true,
    deliverable: true,
    standardized: {
      street: parsed.street?.toUpperCase(),
      unit: parsed.unit || null,
      city: parsed.city?.toUpperCase(),
      state: parsed.state?.toUpperCase(),
      zip: parsed.zip || "00000",
    },
    metadata: { rdi: "Commercial", lat: 37.3382, lon: -121.8863 },
  };
}

// ── Step 3: LLM Result Interpreter ──────────────────────────────────────────
// Generates a human-friendly explanation of the validation outcome.

async function interpretResultWithLLM(rawInput, parsed, validation) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 512,
      system: `You explain address validation results to a business user.
Be concise (2-3 sentences). If the address failed, suggest what might be wrong.
If valid, confirm and note whether it is residential or commercial.`,
      messages: [
        {
          role: "user",
          content: `Original input: "${rawInput}"
Parsed: ${JSON.stringify(parsed)}
Validation: ${JSON.stringify(validation)}

Summarize for the user.`,
        },
      ],
    }),
  });

  const data = await res.json();
  return data.content?.map((b) => b.text || "").join("") || "";
}

// ── Pipeline Orchestrator ───────────────────────────────────────────────────

async function validateAddress(rawInput) {
  console.log(`\n${"─".repeat(60)}`);
  console.log(`Input: "${rawInput}"`);
  console.log("─".repeat(60));

  // Step 1
  console.log("\n① Parsing with LLM…");
  const parsed = await parseAddressWithLLM(rawInput);
  if (parsed.error) {
    console.log(`   ❌ ${parsed.error}`);
    return { success: false, error: parsed.error };
  }
  console.log("   Parsed:", JSON.stringify(parsed, null, 2));

  // Step 2
  console.log("\n② Validating with postal API…");
  const validation = await validateWithPostalAPI(parsed);
  console.log("   Result:", JSON.stringify(validation, null, 2));

  // Step 3
  console.log("\n③ Interpreting with LLM…");
  const interpretation = await interpretResultWithLLM(
    rawInput,
    parsed,
    validation
  );
  console.log(`   ${interpretation}`);

  return { success: true, parsed, validation, interpretation };
}

// ── CLI Entry Point ──────────────────────────────────────────────────────────

const args = process.argv.slice(2);
if (!args.length) {
  console.error("Usage: node address-validator.js <address>");
  console.error('Example: node address-validator.js "1600 Pennsylvania Ave NW, Washington DC 20500"');
  process.exit(1);
}

validateAddress(args.join(" ")).catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});

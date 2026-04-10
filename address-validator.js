#!/usr/bin/env node
/**
 * Address Validation Pipeline
 * LLM parsing → Postal API verification → LLM interpretation → Match comparison
 *
 * Usage: node address-validator.js "<reference address>" "<user input address>"
 */

require("dotenv").config();

// fetch is available globally in Node.js 18+ — no import required

// ── Environment validation ───────────────────────────────────────────────────

const missing = ["ANTHROPIC_API_KEY", "SMARTY_AUTH_ID", "SMARTY_AUTH_TOKEN"].filter(
  (k) => !process.env[k]
);
if (missing.length && require.main === module) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  console.error("Copy .env.example to .env and fill in the values.");
  process.exit(1);
}

// ── LLMClient ────────────────────────────────────────────────────────────────

class LLMClient {
  constructor(apiKey, model = "claude-sonnet-4-6") {
    this.apiKey = apiKey;
    this.model = model;
  }

  async complete(system, userContent) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 512,
        system,
        messages: [{ role: "user", content: userContent }],
      }),
    });
    const data = await res.json();
    return data.content?.map((b) => b.text || "").join("") || "";
  }
}

// ── SmartyClient ─────────────────────────────────────────────────────────────

class SmartyClient {
  constructor(authId, authToken) {
    this.authId = authId;
    this.authToken = authToken;
  }

  async lookup(parsed) {
    const params = new URLSearchParams({
      "auth-id": this.authId,
      "auth-token": this.authToken,
      street: parsed.street,
      city: parsed.city || "",
      state: parsed.state || "",
      zipcode: parsed.zip || "",
    });

    const res = await fetch(
      `https://us-street.api.smarty.com/street-address?${params}`
    );
    const results = await res.json();

    if (!Array.isArray(results) || !results.length) {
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
        rdi: match.metadata.rdi,
        lat: match.metadata.latitude,
        lon: match.metadata.longitude,
      },
    };
  }
}

// ── AddressValidator ─────────────────────────────────────────────────────────

class AddressValidator {
  constructor(llmClient, smartyClient) {
    this.llm = llmClient;
    this.smarty = smartyClient;
  }

  async parse(rawInput) {
    const system = `You are an address parsing assistant. Extract structured US address
components from the user's free-text input.

Return ONLY valid JSON — no markdown fences, no commentary. Schema:
{
  "street": "string",
  "unit": "string or null",
  "city": "string",
  "state": "string (2-letter abbreviation)",
  "zip": "string (5 or 9 digit) or null",
  "confidence": "high | medium | low",
  "notes": "string or null"
}

If the input is clearly not an address, return: { "error": "Not a recognizable address" }`;

    const text = await this.llm.complete(system, rawInput);
    return JSON.parse(text.replace(/```json|```/g, "").trim());
  }

  async validate(parsed) {
    return this.smarty.lookup(parsed);
  }

  async interpret(rawInput, parsed, validation) {
    const system = `You explain address validation results to a business user.
Be concise (2-3 sentences). If the address failed, suggest what might be wrong.
If valid, confirm and note whether it is residential or commercial.`;

    return this.llm.complete(
      system,
      `Original input: "${rawInput}"\nParsed: ${JSON.stringify(parsed)}\nValidation: ${JSON.stringify(validation)}\n\nSummarize for the user.`
    );
  }

  // Normalize a standardized address to a comparable string
  normalize(standardized) {
    return [
      standardized.street?.toUpperCase().trim(),
      standardized.city?.toUpperCase().trim(),
      standardized.state?.toUpperCase().trim(),
      standardized.zip?.split("-")[0].trim(), // compare 5-digit zip only
    ]
      .filter(Boolean)
      .join("|");
  }

  match(validationA, validationB) {
    if (!validationA.valid || !validationB.valid) {
      return {
        isMatch: false,
        reason: !validationA.valid
          ? "Reference address is invalid"
          : "Input address is invalid",
      };
    }

    const normA = this.normalize(validationA.standardized);
    const normB = this.normalize(validationB.standardized);

    return {
      isMatch: normA === normB,
      normalizedReference: normA,
      normalizedInput: normB,
    };
  }

  async run(referenceInput, userInput) {
    const separator = "─".repeat(60);

    console.log(`\n${separator}`);
    console.log(`Reference: "${referenceInput}"`);
    console.log(`Input:     "${userInput}"`);
    console.log(separator);

    // Parse both addresses
    console.log("\n① Parsing addresses with LLM…");
    const [parsedRef, parsedUser] = await Promise.all([
      this.parse(referenceInput),
      this.parse(userInput),
    ]);

    if (parsedRef.error) {
      console.log(`   Reference address error: ${parsedRef.error}`);
      return { success: false, error: parsedRef.error };
    }
    if (parsedUser.error) {
      console.log(`   Input address error: ${parsedUser.error}`);
      return { success: false, error: parsedUser.error };
    }

    console.log("   Reference parsed:", JSON.stringify(parsedRef));
    console.log("   Input parsed:    ", JSON.stringify(parsedUser));

    // Validate both against USPS
    console.log("\n② Validating with postal API…");
    const [validationRef, validationUser] = await Promise.all([
      this.validate(parsedRef),
      this.validate(parsedUser),
    ]);

    console.log("   Reference:", JSON.stringify(validationRef));
    console.log("   Input:    ", JSON.stringify(validationUser));

    // Compare
    console.log("\n③ Comparing addresses…");
    const matchResult = this.match(validationRef, validationUser);
    console.log(
      matchResult.isMatch
        ? "   ✓ Addresses MATCH"
        : `   ✗ Addresses DO NOT match`
    );
    if (!matchResult.isMatch && matchResult.reason) {
      console.log(`   Reason: ${matchResult.reason}`);
    }

    // Interpret
    console.log("\n④ Interpreting with LLM…");
    const interpretation = await this.interpret(userInput, parsedUser, {
      ...validationUser,
      matchResult,
    });
    console.log(`   ${interpretation}`);

    return {
      success: true,
      reference: { parsed: parsedRef, validation: validationRef },
      input: { parsed: parsedUser, validation: validationUser },
      matchResult,
      interpretation,
    };
  }
}

// ── CLI Entry Point ──────────────────────────────────────────────────────────

if (require.main === module) {
  const args = process.argv.slice(2);

  if (args.length < 2) {
    console.error("Usage: node address-validator.js <reference-address> <user-input-address>");
    console.error('Example: node address-validator.js "1600 Pennsylvania Ave NW, Washington DC 20500" "1600 Penn Ave NW Washington DC"');
    process.exit(1);
  }

  const [referenceInput, userInput] = args;

  const llm = new LLMClient(process.env.ANTHROPIC_API_KEY);
  const smarty = new SmartyClient(process.env.SMARTY_AUTH_ID, process.env.SMARTY_AUTH_TOKEN);
  const validator = new AddressValidator(llm, smarty);

  validator.run(referenceInput, userInput).catch((err) => {
    console.error("Error:", err.message);
    process.exit(1);
  });
}

module.exports = { AddressValidator, LLMClient, SmartyClient };

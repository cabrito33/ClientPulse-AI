import process from "node:process";
import { evaluateReport } from "../reporting-skill.mjs";
import { scenarios } from "../fixtures/scenarios.mjs";
import { providerIds, syntheticProvider } from "../fixtures/providers.mjs";

const [name = "valid-a", substitution, ...extra] = process.argv.slice(2);
if (!Object.hasOwn(scenarios, name) || extra.length || (substitution && !providerIds.includes(substitution))) {
  console.error("Choose a listed synthetic scenario and, optionally, provider-a or provider-b.");
  process.exitCode = 1;
} else {
  const { input, provider, defect, expected } = scenarios[name];
  try {
    const result = await evaluateReport(input, syntheticProvider(substitution ?? provider ?? "provider-a", defect));
    if (result.status !== expected) {
      console.error("Synthetic evaluation did not match the expected disposition.");
      process.exitCode = 1;
    } else {
      console.log(JSON.stringify({ scenario: name, ...result }, null, 2));
    }
  } catch {
    console.error("Synthetic evaluation could not run.");
    process.exitCode = 1;
  }
}

/**
 * The one operator switch for Microsoft Learn lookups.
 *
 * Every lab is built from live Microsoft Learn pages: the wizard has no control to turn that off, the portal route ignores a
 * request that tries to, and a saved draft or a lab's manifest never carries a "no". What remains is an operator's environment
 * variable, for tests, CI and an offline demo only:
 *
 *   LAB_BUILDER_LEARN=off      build every lab on the curated catalog links and steps, and never contact Microsoft Learn
 *
 * It is read here and nowhere else (the portal server and the command-line tools both call `learnLookupsEnabled`), it is never
 * shown in the interface, and it is never set in infra or in the deployed app. The library function `generateLab` also keeps its
 * own `useLearnMcp` option (default true), so a test can build an offline lab without touching the environment.
 */

export const LEARN_SWITCH_NAME = "LAB_BUILDER_LEARN";

/** True unless the operator set LAB_BUILDER_LEARN=off. Any other value, or none, keeps the lookups on. */
export function learnLookupsEnabled(env = process.env) {
  return String(env?.[LEARN_SWITCH_NAME] ?? "").trim().toLowerCase() !== "off";
}

/** The one plain line a server or tool prints when the switch is set, or null when lookups are on. */
export function learnSwitchNotice(env = process.env) {
  return learnLookupsEnabled(env)
    ? null
    : `${LEARN_SWITCH_NAME}=off: Microsoft Learn lookups are switched off for every build here. Labs use the curated catalog links and steps. This is for tests and offline demos, never for real labs.`;
}

import { z } from "zod";

export const teamSizes = ["solo", "2-9", "10-24", "25-49", "50-99", "100+"] as const;
export const industries = [
  "architecture",
  "construction",
  "consulting",
  "design",
  "education",
  "finance",
  "healthcare",
  "it",
  "legal",
  "marketing",
  "nonprofit",
  "software",
  "other"
] as const;
export const discoverySources = ["social", "colleague", "ai", "search", "other"] as const;
export const setupGoals = ["tracking", "invoicing", "projects", "importing"] as const;

// Optional, categorical answers inform future product and plan design; they
// don't grant team features, select a subscription or enforce a limit.
export const onboardingContext = z.strictObject({
  teamSize: z.enum(teamSizes).optional(),
  industry: z.enum(industries).optional(),
  discovery: z.enum(discoverySources).optional(),
  goal: z.enum(setupGoals).optional()
});
export type OnboardingContext = z.infer<typeof onboardingContext>;
export type SetupGoal = NonNullable<OnboardingContext["goal"]>;

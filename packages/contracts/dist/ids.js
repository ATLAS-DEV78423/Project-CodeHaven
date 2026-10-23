import { z } from "zod";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const uuidSchema = z.string().regex(UUID_PATTERN, "must be a lowercase canonical UUID");
export const userIdSchema = uuidSchema.brand();
export const deviceIdSchema = uuidSchema.brand();
export const workspaceIdSchema = uuidSchema.brand();
export const sessionIdSchema = uuidSchema.brand();
export const laneIdSchema = uuidSchema.brand();
export const planStepIdSchema = uuidSchema.brand();
export const eventIdSchema = uuidSchema.brand();
export const snapshotIdSchema = uuidSchema.brand();
// An agent is not a user: the memory fabric keeps the two apart so an agent
// can never be mistaken for the human who owns it.
export const agentIdSchema = uuidSchema.brand();
// A system actor speaks for the platform itself, not for any user or agent.
export const systemActorIdSchema = uuidSchema.brand();
const DRIVE_LETTER_PATTERN = /^[A-Za-z]:/;
/**
 * Whether a value carries a control character.
 *
 * Shared by every schema that accepts free text: a control character in a
 * path, a name, or a symbol is how a terminal escape or a NUL rides along.
 */
export const hasControlCharacter = (value) => [...value].some((character) => (character.codePointAt(0) ?? 0) < 0x20);
export const repoRelativePathSchema = z
    .string()
    .min(1)
    .max(1024)
    .refine((value) => !hasControlCharacter(value) &&
    !value.includes("\\") &&
    !value.startsWith("/") &&
    !DRIVE_LETTER_PATTERN.test(value) &&
    value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."), "must be a repository-relative path");
export const workspaceIdentitySchema = z.strictObject({
    workspaceId: workspaceIdSchema,
    repositoryRoot: z
        .string()
        .min(1)
        .max(4096)
        .refine((value) => value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value), "must be an absolute path"),
});
//# sourceMappingURL=ids.js.map
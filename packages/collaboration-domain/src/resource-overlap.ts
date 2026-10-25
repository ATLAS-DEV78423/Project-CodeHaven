import { type CoordinationResource, formatCanonicalResourceKey } from "@codehaven/contracts";

const isPathResource = (resource: CoordinationResource): boolean =>
  resource.kind === "file" || resource.kind === "directory";

const isDirectoryAncestor = (
  directory: CoordinationResource,
  child: CoordinationResource,
): boolean => directory.key === child.key || child.key.startsWith(`${directory.key}/`);

export const canonicalResourceKey = (resource: CoordinationResource): string =>
  formatCanonicalResourceKey(resource);

export const resourcesOverlap = (
  left: CoordinationResource,
  right: CoordinationResource,
): boolean => {
  // Memory resources overlap only if they have the same key (memoryId)
  if (left.kind === "memory" || right.kind === "memory") {
    return left.kind === right.kind && left.key === right.key;
  }

  // Path resources (file/directory) have special ancestor relationship
  if (isPathResource(left) || isPathResource(right)) {
    if (left.kind === "directory") return isDirectoryAncestor(left, right);
    if (right.kind === "directory") return isDirectoryAncestor(right, left);
    return left.key === right.key;
  }

  // Other resource kinds (check, process, port, dependency, config, git)
  // overlap only if they have the same kind and key
  return left.kind === right.kind && left.key === right.key;
};

export const operationsConflict = (
  left: CoordinationResource,
  right: CoordinationResource,
): boolean => {
  if (left.mode === "approval" || right.mode === "approval") return true;
  const bothSharedReads =
    left.operation === "read" &&
    right.operation === "read" &&
    left.mode === "shared" &&
    right.mode === "shared";
  return !bothSharedReads;
};

export const resourcesConflict = (
  left: CoordinationResource,
  right: CoordinationResource,
): boolean => resourcesOverlap(left, right) && operationsConflict(left, right);

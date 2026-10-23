import { type CoordinationResource } from "@codehaven/contracts";
export declare const canonicalResourceKey: (resource: CoordinationResource) => string;
export declare const resourcesOverlap: (left: CoordinationResource, right: CoordinationResource) => boolean;
export declare const operationsConflict: (left: CoordinationResource, right: CoordinationResource) => boolean;
export declare const resourcesConflict: (left: CoordinationResource, right: CoordinationResource) => boolean;
//# sourceMappingURL=resource-overlap.d.ts.map